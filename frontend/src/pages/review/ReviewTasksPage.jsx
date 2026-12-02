import { reviewMessage } from "../../utils/reviewTerms"
import { Suspense, useEffect, useMemo, useRef, useState } from "react"
import { Link, useLocation } from "react-router-dom"
import PageHeader from "../../components/layout/PageHeader"
import FilterBar from "../../components/common/FilterBar"
import ContentTabs from "../../components/common/ContentTabs"
import DataTable, { Pager } from "../../components/common/DataTable"
import { usePagination } from "../../hooks/usePagination"
import { useRequest } from "../../hooks/useRequest"
import { listSubmissions, batchReview } from "../../api/submissions"
import { batchAiCheck, completionNotices } from "../../api/reports"
import { daysLeftText, fmtDate, issueCountsText, recoName, statusName } from "../../utils/format"
import { useToast } from "../../context/ToastContext"
import { useAuth } from "../../context/AuthContext"
import { useMeta } from "../../context/MetaContext"
import { batchReviewResult, loadReviewTasks, PASS_RULE_TEXT, reviewQueryErrorText } from "../../utils/review"
import { lazyWithRetry } from "../../utils/lazyLoad"
import { workflowDrafts } from "../../utils/workflowDrafts"

// 只在批量处理时用到：进入批量模式时预取，不进待办首屏
const ReviewJobStatus = lazyWithRetry(() => import("../../components/review/ReviewJobStatus"))
const ConfirmDialog = lazyWithRetry(() => import("../../components/common/Modal").then((m) => ({ default: m.ConfirmDialog })))

const LEVEL_OF = {
  BRANCH_REVIEWER: "BRANCH",
  CROSS_REVIEWER: "CROSS",
  COLLEGE_REVIEWER: "COLLEGE",
  ORG_ADMIN: "ORG",
}

const DEFAULT_QUERY = { todo: "true", sort: "-submitted_at" }
const URGENT_FILTER = { due_within_days: "0", sort: "days_left" }
const SCOPES = [["todo", "当前待办"], ["all", "全部可见"]]
// 这些条件有值时，空结果提示“没有符合筛选条件的提交包”并提供清除
const FILTER_KEYS = ["q", "status", "stage_code", "recommendation", "has_block", "due_within_days", "batch_id", "branch_id", "level", "min_issues"]
const BLOCK_OPTIONS = [{ code: "true", name: "仅看有关键问题" }, { code: "false", name: "仅看无关键问题" }]
const DUE_OPTIONS = [
  { code: "0", name: "今天到期或已逾期" },
  { code: "3", name: "3 天内" },
  { code: "7", name: "7 天内" },
  { code: "14", name: "14 天内" },
]

// 地址栏里的其他截止天数（如首页链接或手工输入）也要在下拉框中显示出来，便于看清和清除
function dueOptions(value) {
  if (value == null || value === "" || DUE_OPTIONS.some((option) => option.code === String(value))) return DUE_OPTIONS
  const text = String(value)
  return [...DUE_OPTIONS, { code: text, name: /^\d+$/.test(text) ? `${Number(text)} 天内` : `无效值：${text}` }]
}

const studentKey = ({ student_name, student_no }) => [student_name, student_no].filter(Boolean).join(" · ")
const selectionItem = ({ id, student_name, student_no }) => ({ id, student_name, student_no })
const emptyBatch = (filter, mode = false, cleared = false) => ({ filter, mode, cleared, selection: [], result: null })

export default function ReviewTasksPage() {
  const { activeRole, user } = useAuth()
  const identity = `${user?.id || ""}:${activeRole?.role}:${activeRole?.org_id}`
  return <ReviewQueue key={identity} activeRole={activeRole} draftScope={user?.id ? `${identity}:review-queue` : null} />
}

function ReviewQueue({ activeRole, draftScope }) {
  const toast = useToast()
  const { search } = useLocation()
  const meta = useMeta()
  const { query, setQuery, setPage } = usePagination(DEFAULT_QUERY)
  const queryKey = JSON.stringify(query)
  const req = useRequest(() => loadReviewTasks(listSubmissions, query), [queryKey])
  const filterKey = JSON.stringify(Object.entries(query)
    .filter(([key]) => !["page", "page_size", "sort"].includes(key)).sort(([a], [b]) => a.localeCompare(b)))
  const drafts = useMemo(() => workflowDrafts(draftScope), [draftScope])
  const [savedBatch, setBatch] = useState(() => {
    try {
      const saved = JSON.parse(drafts.get("batch") || "null")
      if (saved?.filter === filterKey && Array.isArray(saved.selection)) return saved
    } catch { /* An unreadable draft can be safely discarded. */ }
    return emptyBatch(filterKey)
  })
  const batch = savedBatch.filter === filterKey ? savedBatch : emptyBatch(filterKey, savedBatch.mode, !!savedBatch.selection.length)
  const { mode: batchMode, result, selection } = batch
  const selected = selection.map(item => item.id)
  const [busy, setBusy] = useState(false)
  const actionLock = useRef(false)
  const [jobId, setJobId] = useState(null)
  const [confirmBatchPass, setConfirmBatchPass] = useState(false)

  useEffect(() => {
    if (savedBatch.filter !== filterKey) {
      setBatch(emptyBatch(filterKey, savedBatch.mode, !!savedBatch.selection.length))
      setConfirmBatchPass(false)
    } else drafts.set("batch", JSON.stringify(savedBatch))
  }, [savedBatch, filterKey, drafts])

  const updateBatch = (patch) => setBatch(current => ({ ...current, ...(typeof patch === "function" ? patch(current) : patch) }))
  useEffect(() => {
    if (!batchMode) return
    ConfirmDialog.preload().catch(() => {})
    ReviewJobStatus.preload().catch(() => {})
  }, [batchMode])

  const rows = req.data?.items || []
  const stageLabel = (row) => row.stage_name || meta.stages?.find(stage => stage.code === row.stage_code)?.name
  const selectedIds = new Set(selected)
  const selectedOnPage = rows.filter(row => selectedIds.has(row.id)).length
  const toggleRows = (changedRows, checked) => updateBatch(current => {
    const next = new Map(current.selection.map(item => [item.id, item]))
    for (const row of changedRows) {
      if (checked) next.set(row.id, selectionItem(row))
      else next.delete(row.id)
    }
    return { selection: [...next.values()], cleared: false }
  })

  const level = LEVEL_OF[activeRole?.role] || "BRANCH"
  const scope = query.todo === "false" ? "all" : "todo"
  const urgent = query.due_within_days === URGENT_FILTER.due_within_days && query.sort === URGENT_FILTER.sort
  const toggleUrgent = () => setQuery(urgent ? { due_within_days: "", sort: DEFAULT_QUERY.sort } : URGENT_FILTER)
  const changeFilters = (patch) => {
    const expected = { BRANCH: "BRANCH_REVIEW", CROSS: "CROSS_REVIEW", COLLEGE: "COLLEGE_REVIEW", ORG: "ORG_FILING" }[level]
    if (patch.status && patch.status !== expected) patch = { ...patch, todo: "false" }
    if (patch.todo === "true" && query.status && query.status !== expected) patch = { ...patch, status: "" }
    setQuery(patch)
  }
  const filtered = FILTER_KEYS.some((key) => query[key] != null && query[key] !== "")
  // 重置同时清除筛选栏未显示、但可能来自链接的条件（如 batch_id）
  const reset = () => setQuery({ ...Object.fromEntries(FILTER_KEYS.map((key) => [key, ""])), todo: "true", sort: "-submitted_at" })
  const loadError = req.error ? { ...req.error, message: reviewQueryErrorText(req.error) } : null
  const empty = filtered
    ? { title: "没有符合筛选条件的提交包", hint: "可以放宽或清除筛选条件后再查看。", action: <button type="button" className="btn btn-outline btn-sm" onClick={reset}>清除筛选条件</button> }
    : query.todo === "false"
      ? { title: "当前没有可见的提交包" }
      : { title: "当前层级没有待办", hint: "学生完成自查并点击“提交审核”后，或材料流转到本层级时，才会出现在这里。仅上传文件仍属于草稿，可到发展档案查看。" }

  const run = async (action) => {
    if (actionLock.current || !selected.length) return
    actionLock.current = true
    setBusy(true)
    const ids = selected
    const selectedById = new Map(selection.map(item => [String(item.id), item]))
    const addIdentity = (items) => items.map(item => ({ ...item, student: selectedById.get(String(item.submission_id)) }))
    try {
      if (action === "pass") {
        const summary = batchReviewResult(ids, await batchReview({ level, submission_ids: ids }))
        const remainingIds = new Set(summary.remaining)
        updateBatch({ selection: selection.filter(item => remainingIds.has(item.id)),
          result: { message: `通过 ${summary.passed} 份，未通过 ${summary.failures.length} 份`, items: addIdentity(summary.failures) } })
        if (summary.failures.length) toast.info("部分提交包未通过，未通过的已保留勾选，请查看原因")
        else toast.success(`已通过 ${summary.passed} 份`)
      } else if (action === "completion") {
        const res = await completionNotices({ submission_ids: ids, send: true, background: true })
        if (res.job_id) {
          setJobId(res.job_id)
          updateBatch({ selection: [], result: { message: `已排队 ${res.total ?? ids.length} 份补全提示`, items: [] } })
          toast.info("补全提示已交由后台处理，可在任务列表查看结果")
          return true
        }
        updateBatch({ selection: [], result: { message: `已发送 ${res.created?.length || 0} 条补全提示，跳过 ${res.skipped?.length || 0} 份`, items: addIdentity(res.skipped || []) } })
        toast.success(`已发送 ${res.created?.length || 0} 条补全提示`)
      } else {
        const res = await batchAiCheck({ submission_ids: ids })
        setJobId(res.job_id)
        const queued = res.total ?? ids.length
        updateBatch({ selection: queued === ids.length ? [] : selection,
          result: { message: `已排队 ${queued} 份 AI 审核${queued < ids.length ? "；部分选中项当前不可检查，保留勾选以便核实" : ""}`, items: [] } })
        toast.info(`已排队 ${queued} 份 AI 审核`)
      }
      await req.reload().catch(() => {})
      return true
    } catch (e) {
      toast.error(e.message || "操作失败")
      return false
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }

  return (
    <div className="review-queue">
      <PageHeader title={level === "ORG" ? "备案待办" : "审核待办"} extra={(
        <button type="button" className={`btn btn-sm ${urgent ? "btn-primary" : "btn-outline"}`} aria-pressed={urgent} disabled={busy} onClick={toggleUrgent}>今天到期或逾期</button>
      )} />
      <fieldset disabled={busy} className="review-queue-scope min-w-0">
        <ContentTabs items={SCOPES} value={scope} onChange={value => changeFilters({ todo: value === "todo" ? "true" : "false" })} label="任务范围" idPrefix="review-scope" />
      </fieldset>
      <section role="tabpanel" id={`review-scope-panel-${scope}`} aria-labelledby={`review-scope-${scope}`}>
        <fieldset disabled={busy} className="min-w-0"><FilterBar
          compactOnMobile
          keepAdvancedCollapsed={urgent && !query.status && !query.recommendation && !query.has_block}
          values={query}
          onChange={changeFilters}
          onReset={reset}
          fields={[
            { key: "q", label: "姓名 / 学号", placeholder: "搜索" },
            { key: "stage_code", label: "阶段", type: "select", metaKey: "stages" },
          ]}
          advancedFields={[
            { key: "status", label: "状态", type: "select", metaKey: "submission_statuses" },
            { key: "recommendation", label: "AI 结论", type: "select", metaKey: "recommendations" },
            { key: "has_block", label: "关键问题", type: "select", options: BLOCK_OPTIONS },
            { key: "due_within_days", label: "截止", type: "select", options: dueOptions(query.due_within_days) },
          ]}
        /></fieldset>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold" aria-live="polite">{req.data && !req.error ? `共 ${req.data.total} 份提交材料` : "提交材料"}</h2>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-outline btn-sm" aria-pressed={batchMode} disabled={busy} onClick={() => updateBatch({ mode: !batchMode, selection: [], cleared: false })}>{batchMode ? "退出批量处理" : "批量处理"}</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy || req.loading} onClick={() => req.reload().catch(() => {})}>刷新</button>
          </div>
        </div>
        {batchMode && <div className="service-batch-toolbar" role="region" aria-label="批量操作">
          <span className="mr-auto text-sm" role="status">已选 {selected.length} 份{selected.length > selectedOnPage && ` · 其中 ${selected.length - selectedOnPage} 份在其他页`}</span>
          {activeRole?.role !== "CROSS_REVIEWER" && <><button type="button" className="btn btn-outline btn-sm" disabled={busy || req.loading || !!req.error || !selected.length} onClick={() => run("ai")}>批量 AI 审核</button><button type="button" className="btn btn-outline btn-sm" disabled={busy || req.loading || !!req.error || !selected.length} onClick={() => run("completion")}>发送补全提示</button></>}
          {level !== "ORG" && <button type="button" className="btn btn-primary btn-sm" disabled={busy || req.loading || !!req.error || !selected.length} onClick={() => setConfirmBatchPass(true)}>批量通过</button>}
          {selected.length > 0 && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => updateBatch({ selection: [], cleared: false })}>清空选择</button>}
          {batch.cleared && <p className="w-full text-xs text-base-content/65" role="status">筛选条件已变更，已清除之前的勾选。</p>}
          <p className="w-full text-xs text-base-content/65">批量通过逐份执行与单份通过相同的校验：AI 报告须有效，必要的人工接管须已完成。{PASS_RULE_TEXT}</p>
        </div>}
        {jobId && <div className="mb-3"><Suspense fallback={<p className="text-xs text-base-content/60" role="status">正在加载任务状态…</p>}><ReviewJobStatus jobId={jobId} onDone={() => req.reload().catch(() => {})} onRetry={() => req.reload().catch(() => {})} /></Suspense></div>}
        {result && <section className="surface-card mb-3 p-3" aria-labelledby="review-batch-result">
          <h3 id="review-batch-result" className="text-sm font-semibold">批量处理结果</h3>
          <p className="mt-1 text-xs text-base-content/70" role="status">{result.message}</p>
          {result.items.length > 0 && <ul className="mt-2 divide-y divide-base-300 border-t border-base-300">
            {result.items.map(item => {
              const identity = item.student && studentKey(item.student)
              const name = identity || `提交包 #${item.submission_id}`
              return <li key={item.submission_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <div className="min-w-0 break-words">
                  <p className="font-medium">{name}</p>
                  <p className="mt-0.5 text-base-content/70">{reviewMessage(item.reason)}</p>
                </div>
                <Link className="btn btn-outline btn-xs" aria-label={`核对 ${name}`} to={`/review/submissions/${item.submission_id}`} state={{ reviewQueue: search }}>核对材料</Link>
              </li>
            })}
          </ul>}
        </section>}
        <div className="surface-card review-queue-results">
          <fieldset disabled={busy} className="min-w-0">
          <DataTable
            scrollLabel="审核任务列表"
            scrollHintClassName={batchMode ? "" : "min-[390px]:hidden"}
            loading={req.loading}
            loadingLabel="正在加载待办…"
            error={loadError}
            onRetry={req.reload}
            rows={rows}
            selected={batchMode ? selected : undefined}
            onToggle={batchMode ? (id, checked) => toggleRows(rows.filter(row => row.id === id), checked) : undefined}
            onToggleAll={batchMode ? checked => toggleRows(rows, checked) : undefined}
            selectionLabel={row => `选择 ${studentKey(row) || `提交包 #${row.id}`}`}
            selectAllLabel="全选本页"
            empty={empty.title}
            emptyHint={empty.hint}
            emptyAction={empty.action}
            sort={query.sort}
            onSort={(key) => setQuery({ sort: query.sort === key ? `-${key}` : key })}
            columns={[
              { key: "student", title: "学生", className: "min-w-28 sm:min-w-40", render: (r) => (
                <div className="space-y-1">
                  <Link className="review-queue-student font-semibold text-info [overflow-wrap:anywhere]" to={`/review/submissions/${r.id}`} state={{ reviewQueue: search }}
                    aria-label={`打开材料，${studentKey(r) || `提交包 #${r.id}`}`}>{r.student_name || r.student_no || `提交包 #${r.id}`}</Link>{" "}
                  <div className="text-xs leading-snug text-base-content/70">
                    <span className="mono whitespace-nowrap">{r.student_no}</span>{r.branch_name && <span> · {r.branch_name}</span>}
                  </div>
                  <div className="text-xs text-base-content/75 sm:hidden">{[stageLabel(r), statusName(meta, r.status)].filter(Boolean).join(" · ")}</div>
                  {r.days_left != null && r.days_left <= 0 && <p className="text-xs font-semibold text-error min-[390px]:hidden">{daysLeftText(r.days_left)}</p>}
                </div>
              ) },
              { key: "stage", title: "阶段", className: "hidden min-w-24 sm:table-cell", render: stageLabel },
              { key: "status", title: "状态", className: "hidden whitespace-nowrap sm:table-cell", render: (r) => <span className="text-xs text-base-content/75">{statusName(meta, r.status)}</span> },
              { key: "ai", title: "需要关注", className: "min-w-28 sm:min-w-32", sortKey: "issue_count", render: (r) => (
                <div className="space-y-1 text-xs leading-snug">
                  {["QUEUED", "RUNNING", "FAILED"].includes(r.ai_status) && <p className={r.ai_status === "FAILED" ? "font-semibold text-error" : "text-base-content/75"}>{({ QUEUED: "检查排队中", RUNNING: "检查运行中", FAILED: "检查失败" })[r.ai_status]}</p>}
                  {r.handover_status === "REQUIRED" && <p className="font-medium">待人工审核</p>}
                  {(r.effective_recommendation || r.recommendation) && <p className="text-base-content/75">{recoName(meta, r.effective_recommendation || r.recommendation)}</p>}
                  {r.pending_count > 0 && <p className="text-base-content">待确认 {r.pending_count} 条</p>}
                  <p className="text-base-content/70">{issueCountsText(r.issue_counts)}</p>
                </div>
              ) },
              { key: "days", title: "截止", className: "whitespace-nowrap", sortKey: "days_left", render: (r) => (
                <div className="review-queue-deadline">
                  <span className={r.days_left != null && r.days_left <= 0 ? "font-semibold text-error" : undefined}>{daysLeftText(r.days_left)}</span>
                  {r.deadline && <time className="hidden text-base-content/70 sm:block" dateTime={r.deadline}>{fmtDate(r.deadline)}</time>}
                </div>
              ) },
            ]}
          />
          </fieldset>
          {!req.error && <div className="px-2 pb-2"><Pager page={req.data?.page} pageSize={req.data?.page_size ?? query.page_size} total={req.data?.total} onPage={setPage} onPageSize={(page_size) => setQuery({ page_size })} /></div>}
        </div>
      </section>
      {confirmBatchPass && <Suspense fallback={null}><ConfirmDialog
        open={confirmBatchPass}
        title="确认批量通过？"
        message={<>
          <p>将逐份处理已选择的 {selected.length} 份提交包，每份都按单份通过的同一套规则检查审核状态、AI 报告、关键问题和人工接管。{PASS_RULE_TEXT}未通过的提交包会保留勾选并显示原因。</p>
          <details className="service-inline-details mt-2">
            <summary>查看本次选择（{selected.length} 份）</summary>
            <ul className="max-h-36 space-y-1 overflow-y-auto py-2 text-xs">
              {selection.map(item => <li key={item.id}>{studentKey(item) || `提交包 #${item.id}`}</li>)}
            </ul>
          </details>
        </>}
        confirmText="确认批量通过"
        busy={busy}
        onClose={() => { if (!busy) setConfirmBatchPass(false) }}
        onConfirm={async () => {
          const ok = await run("pass")
          if (ok) setConfirmBatchPass(false)
        }}
      /></Suspense>}
    </div>
  )
}
