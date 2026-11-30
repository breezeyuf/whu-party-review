import { useEffect, useRef, useState } from "react"
import CreatorTaskList from "../../components/common/CreatorTaskList"
import PageHeader from "../../components/layout/PageHeader"
import FilterBar from "../../components/common/FilterBar"
import ContentTabs from "../../components/common/ContentTabs"
import DataTable, { Pager } from "../../components/common/DataTable"
import { StatusBadge } from "../../components/common/Badges"
import { ErrorState, Loading } from "../../components/common/States"
import JobProgress from "../../components/common/JobProgress"
import { usePagination } from "../../hooks/usePagination"
import { useRequest } from "../../hooks/useRequest"
import { getJob, listJobs, listJobCreators } from "../../api/jobs"
import { fmtDateTime } from "../../utils/format"
import { positiveInteger } from "../../utils/materialWorkflow"
import { useToast } from "../../context/ToastContext"

const JOB_TYPE_NAME = {
  PARSE: "材料解析",
  AI_CHECK: "AI 校验",
  BATCH_AI_CHECK: "批量 AI 校验",
  BATCH_UPLOAD: "批量上传",
  EXPORT: "数据导出",
  NOTICE_BATCH: "批量补全通知",
}

const JOB_VIEWS = [["creators", "按发起人"], ["all", "全部任务"]]
const JOB_STATUS_NAME = { QUEUED: "排队中", RUNNING: "运行中", SUCCEEDED: "已完成", PARTIAL: "部分失败", FAILED: "失败" }

export default function JobsPage() {
  const toast = useToast()
  const { query, setQuery } = usePagination({ page_size: 10 })
  const grouped = query.view !== "all"
  const currentView = grouped ? "creators" : "all"
  const isFailureView = !grouped && query.status === "FAILED"
  const { view, job: jobParam, ...filters } = query
  const detailId = positiveInteger(jobParam)
  const queryKey = JSON.stringify([view, filters])
  const req = useRequest(() => grouped ? listJobCreators(filters) : listJobs(filters), [queryKey])
  const [refresh, setRefresh] = useState(0)
  // 明细请求单独管理加载与失败；快速切换任务时只采用最后一次请求的结果
  const [detail, setDetail] = useState({ id: null, data: null, loading: false, error: null })
  const sequence = useRef(0)
  const detailPanel = useRef(null)
  const detailTrigger = useRef(null)

  const closeDetail = () => {
    setQuery({ job: "" }, { resetPage: false })
    detailTrigger.current?.focus()
    detailTrigger.current = null
  }

  const changeList = (patch, options) => {
    detailTrigger.current = null
    setQuery({ ...patch, job: "" }, options)
  }

  const open = async (jobId, moveFocus = false) => {
    const request = ++sequence.current
    const trigger = detailTrigger.current
    if (moveFocus && trigger) {
      if (window.matchMedia?.("(max-width: 1023px)").matches) requestAnimationFrame(() => {
        if (request !== sequence.current || detailTrigger.current !== trigger) return
        detailPanel.current?.focus({ preventScroll: true })
        detailPanel.current?.scrollIntoView?.({ block: "start" })
      })
    }
    setDetail((current) => ({ id: jobId, data: current.id === jobId ? current.data : null, loading: true, error: null }))
    try {
      const data = await getJob(jobId)
      if (request === sequence.current) setDetail({ id: jobId, data, loading: false, error: null })
    } catch (error) {
      if (request === sequence.current) setDetail({ id: jobId, data: null, loading: false, error })
    }
  }

  useEffect(() => {
    if (detailId) open(detailId, true)
    else setDetail({ id: null, data: null, loading: false, error: null })
    return () => { sequence.current += 1 }
  }, [detailId])

  const selectJob = (id, trigger) => {
    detailTrigger.current = trigger
    if (detailId === id) open(id, true)
    else setQuery({ job: id }, { resetPage: false })
  }

  const changeView = (value) => {
    if (value !== currentView) changeList({ view: value === "all" ? "all" : "", page_size: value === "all" ? 20 : 10 })
  }
  const refreshTasks = () => {
    setRefresh(value => value + 1)
    req.reload().catch(() => {})
    if (detail.id) open(detail.id)
  }
  const columns = [
    { key: "type", title: "任务类型", render: (r) => <button type="button" className="btn btn-ghost btn-xs whitespace-nowrap" aria-current={detail.id === r.id ? "true" : undefined} title={`查看任务 #${r.id}`} onClick={event => selectJob(r.id, event.currentTarget)}>{JOB_TYPE_NAME[r.job_type] || r.job_type}</button> },
    { key: "status", title: "状态", render: (r) => <StatusBadge soft code={r.status} map={JOB_STATUS_NAME} /> },
    { key: "prog", title: "进度", render: (r) => <span className="text-xs">{r.done_count || 0}/{r.total || "—"}{r.failed_count ? ` 失败 ${r.failed_count}` : ""}</span> },
    { key: "who", title: "发起", render: (r) => <span className="text-xs">{r.created_by_name || "系统 / 历史账号"}<br/>{fmtDateTime(r.created_at)}</span> },
  ]
  const job = detail.data
  return (
    <div>
      <PageHeader title="后台任务进度" extra={(
        <>
          <button type="button" className={`btn btn-sm ${isFailureView ? "btn-primary" : "btn-outline"}`} aria-pressed={isFailureView} onClick={() => changeList({ view: "all", status: isFailureView ? "" : "FAILED", page_size: grouped ? 20 : query.page_size })}>仅看失败任务</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={req.loading || detail.loading} onClick={refreshTasks}>刷新任务</button>
        </>
      )} />
      <ContentTabs items={JOB_VIEWS} value={currentView} onChange={changeView} label="任务查看方式" idPrefix="job-view" />
      <section role="tabpanel" id={`job-view-panel-${currentView}`} aria-labelledby={`job-view-${currentView}`}>
        <FilterBar
          compactOnMobile
          values={query}
          onChange={changeList}
          onReset={() => changeList({ job_type: "", status: "", q: "" })}
          fields={[
            { key: "q", label: "发起人", placeholder: "姓名或账号" },
            { key: "job_type", label: "任务类型", type: "select", options: Object.entries(JOB_TYPE_NAME).map(([code, name]) => ({ code, name })) },
            { key: "status", label: "状态", type: "select", options: Object.entries(JOB_STATUS_NAME).map(([code, name]) => ({ code, name })) },
          ]}
        />
        <div className={`grid gap-4 ${detail.id ? "lg:grid-cols-5" : ""}`}>
          <div className={`surface-card p-2 ${detail.id ? "lg:col-span-3" : ""}`}>
            {grouped ? <>
              {req.loading && !req.data ? <Loading label="发起人列表" /> : req.error ? <ErrorState error={req.error} onRetry={req.reload} /> : <>
                {(req.data?.items || []).map((creator) => <CreatorTaskList key={`${queryKey}-${creator.created_by}`} creator={creator} filters={{ job_type: query.job_type, status: query.status }} columns={columns} refresh={refresh} />)}
                {!req.data?.items?.length && <p className="p-4 text-sm text-base-content/60">没有符合条件的发起人</p>}
              </>}
            </> : <DataTable scrollLabel="后台任务列表" loading={req.loading && !req.data} error={req.error} onRetry={req.reload} rows={req.data?.items || []} empty="没有符合条件的任务" columns={columns} />}
            {!req.error && <Pager page={req.data?.page ?? query.page} pageSize={req.data?.page_size ?? query.page_size} total={req.data?.total} unit={grouped ? "人" : "条"} pageSizes={grouped ? [10,20,50] : [20,50,100]} onPage={page => changeList({ page }, { resetPage: false })} onPageSize={page_size => changeList({ page_size })}/>}
          </div>
          <aside ref={detailPanel} tabIndex={-1} hidden={!detail.id} className="order-first scroll-mt-24 space-y-3 lg:order-none lg:col-span-2" aria-label="任务明细">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">任务明细{detail.id ? ` #${detail.id}` : ""}</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={closeDetail}>关闭明细</button>
            </div>
            {detail.loading && !job && <Loading label="任务明细" />}
            {detail.error && <ErrorState title="任务明细加载失败" error={detail.error} onRetry={() => open(detail.id)} />}
            {job && (
              <>
                <JobProgress job={job} onRetry={() => { toast.success("已重新排队"); setRefresh((v) => v+1); req.reload().catch(() => {}); open(job.id) }} />
                {(job.failed_children || []).length > 0 && (
                  <div className="surface-card p-3 text-xs">
                    <div className="mb-2 font-medium">失败子任务</div>
                    <ul className="space-y-1">
                      {job.failed_children.map((c) => (
                        <li key={c.id}>#{c.id} 目标 {c.target_id} · {c.error}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {job.result && (
                  <details className="surface-card p-3">
                    <summary className="cursor-pointer text-sm font-medium">查看返回结果</summary>
                    <pre className="mt-2 max-h-64 overflow-auto text-xs">{JSON.stringify(job.result, null, 2)}</pre>
                  </details>
                )}
              </>
            )}
          </aside>
        </div>
      </section>
    </div>
  )
}
