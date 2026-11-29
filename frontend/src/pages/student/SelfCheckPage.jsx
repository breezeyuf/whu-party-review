import { useMemo, useRef, useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import StudentFlowGuide from "../../components/student/StudentFlowGuide"
import PageHeader from "../../components/layout/PageHeader"
import ReportSummary from "../../components/review/ReportSummary"
import CompletenessTable from "../../components/review/CompletenessTable"
import IssueList from "../../components/review/IssueList"
import IssueResponseForm from "../../components/student/IssueResponseForm"
import { Loading, ErrorState } from "../../components/common/States"
import { useRequest } from "../../hooks/useRequest"
import { aiCheck, completeness, getReport } from "../../api/reports"
import { getSubmission, submitSubmission } from "../../api/submissions"
import { listIssues } from "../../api/issues"
import { useAuth } from "../../context/AuthContext"
import { workflowDrafts } from "../../utils/workflowDrafts"
import { studentIssueMaterialLink } from "../../utils/studentFlowGuide"
import { issueFilters, updateIssueFilters } from "../../utils/issueFilters"
import { useToast } from "../../context/ToastContext"
import StudentTaskProgress from "../../utils/student/StudentTaskProgress"
import { isAiPending, studentIssueGroups, issueMaterialId, refreshStudentRequests, studentSubmitReason } from "../../utils/studentWorkflow"
import { useStudentMaterials } from "../../utils/student/useStudentMaterials"

export default function SelfCheckPage() {
  const { submissionId } = useParams()
  const toast = useToast()
  const subReq = useRequest(() => getSubmission(submissionId), [submissionId])
  const compReq = useRequest(() => completeness(submissionId, { live: true }), [submissionId])
  const issueReq = useRequest(() => listIssues(submissionId, { active: true }), [submissionId])
  const latestId = subReq.data?.latest_report?.id
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedReportId = /^[1-9]\d*$/.test(searchParams.get("report") || "") ? Number(searchParams.get("report")) : null
  const reportId = requestedReportId || latestId
  // 档案历史里的报告事件：按编号只读查看，提交与整改仍按当前状态判断
  const viewingHistoryReport = !!requestedReportId && requestedReportId !== latestId
  const backToLatestReport = () => {
    const next = new URLSearchParams(searchParams)
    next.delete("report")
    setSearchParams(next, { replace: true })
  }
  const reportReq = useRequest(() => (reportId ? getReport(reportId) : null), [reportId], { immediate: !!reportId })
  const [startedTask, setStartedTask] = useState(null)
  const [finishedJobId, setFinishedJobId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState("")
  const [replyWork, setReplyWork] = useState({})
  const { user } = useAuth()
  const replyDrafts = useMemo(() => workflowDrafts(user?.id ? `${user.id}:student` : null), [user?.id])
  const actionLock = useRef(false)
  const sub = subReq.data
  const jobId = (isAiPending(sub) ? sub.ai_job_id : null) || (startedTask && startedTask.submissionId === submissionId ? startedTask.id : null)
  const taskPending = !!jobId && String(jobId) !== String(finishedJobId)
  const issues = issueReq.data?.items || []
  // 历史报告只读：问题与完整性取报告快照，并校验报告属于当前提交包
  const historyReport = viewingHistoryReport && String(reportReq.data?.id) === String(reportId) ? reportReq.data : null
  const historyIssues = Object.values(historyReport?.issues_by_category || {}).flat()
  const snapshotMode = viewingHistoryReport
  const issueGroups = studentIssueGroups(sub, issues)
  const shownIssues = snapshotMode ? historyIssues : issueGroups.current
  const shownCompleteness = snapshotMode ? historyReport?.completeness : compReq.data
  const reportMismatch = !!historyReport && String(historyReport.submission_id) !== String(submissionId)
  const materialsReq = useStudentMaterials(sub?.archive?.id, sub?.stage_code, () => refreshStudentRequests(subReq, issueReq, compReq, ...(latestId ? [reportReq] : [])))
  const replyBusy = Object.values(replyWork).some(Boolean)
  const materialBusy = materialsReq.loading || !materialsReq.data || !!materialsReq.error || materialsReq.pending > 0
  const submitReason = materialBusy ? (materialsReq.pending ? "材料正在解析，请完成后再提交。" : "正在核对材料状态，请稍候；加载失败时请重试。") : studentSubmitReason(sub, issues, { ready: !!issueReq.data && !issueReq.loading && !issueReq.error && !subReq.loading, taskPending: taskPending || replyBusy })
  const canCheck = !!sub?.can?.self_check && !taskPending && !replyBusy && !materialBusy && !isAiPending(sub)
  const refresh = () => refreshStudentRequests(subReq, issueReq, compReq, ...(latestId ? [reportReq] : []))

  const start = async () => {
    if (actionLock.current || !canCheck) return
    actionLock.current = true
    setError("")
    setStarting(true)
    try {
      const res = await aiCheck(submissionId, {})
      if (!res?.job_id) throw new Error("服务未返回检查任务编号，请刷新后重试")
      setFinishedJobId(null)
      setStartedTask({ submissionId, id: res.job_id })
      toast.info("已发起自查")
      refresh()
    } catch (e) {
      setError(e.message || "发起自查失败")
    } finally {
      setStarting(false)
      actionLock.current = false
    }
  }

  const submit = async () => {
    if (actionLock.current || submitReason) return
    actionLock.current = true
    setBusy(true)
    setError("")
    try {
      const res = await submitSubmission(submissionId, {})
      if (res?.submission) subReq.setData(res.submission)
      if (res?.recheck_job_id) {
        setFinishedJobId(null)
        setStartedTask({ submissionId, id: res.recheck_job_id })
      }
      toast.success(res?.recheck_job_id ? "已重新提交，系统正在复核" : "已提交审核")
      refresh()
    } catch (e) {
      setError(e.message || "无法提交")
      refresh()
    } finally {
      setBusy(false)
      actionLock.current = false
    }
  }

  if (subReq.loading && !sub) return <Loading />
  if (subReq.error) return <ErrorState error={subReq.error} onRetry={() => subReq.reload().catch(() => {})} />
  if (snapshotMode && !historyReport) return <div><button type="button" className="btn btn-ghost" onClick={backToLatestReport}>返回最新报告</button>{reportReq.error ? <ErrorState error={reportReq.error} onRetry={() => reportReq.reload().catch(() => {})} /> : <Loading label="历史报告" />}</div>
  if (reportMismatch) return (
    <div>
      <PageHeader title="自查与提交" crumbs={[{ label: "我的材料", to: "/my/materials" }, { label: "自查与提交" }]} />
      <div className="surface-card p-4 text-sm" role="alert">
        报告 #{historyReport.id} 属于另一次提交 #{historyReport.submission_id}，不是当前提交。为避免混淆，已停止展示。
        <button type="button" className="btn btn-outline btn-sm mt-3" onClick={backToLatestReport}>返回最新报告</button>
      </div>
    </div>
  )

  const canEdit = ["DRAFT", "RETURNED"].includes(sub?.status)
  const pageTitle = snapshotMode || !canEdit ? "自查报告" : "自查与提交"
  const preferCheck = sub?.status === "DRAFT" && (!latestId || sub.latest_report?.is_stale || sub.ai_status === "FAILED")
  return (
    <div>
      <PageHeader title={pageTitle} crumbs={[{ label: "我的材料", to: "/my/materials" }, { label: pageTitle }]}
        extra={canEdit && !snapshotMode ? <>
          {sub?.status !== "RETURNED" && <button type="button" className={`btn ${preferCheck ? "btn-primary" : "btn-outline"} btn-sm`} disabled={starting || busy || !canCheck || snapshotMode} onClick={start}>{starting ? "发起中…" : taskPending || isAiPending(sub) ? "自查进行中…" : "发起自查"}</button>}
          <button type="button" className={`btn ${preferCheck ? "btn-outline" : "btn-primary"} btn-sm`} disabled={busy || starting || !!submitReason || snapshotMode} onClick={submit}>{busy ? "提交中…" : sub?.status === "RETURNED" ? "重新提交" : "提交审核"}</button>
        </> : null}>
        {sub?.stage_name} · {canEdit && !snapshotMode ? "AI 结论作为参考，提交前请处理待回复问题。" : "查看本次自查结果；审核进度以发展进度和消息为准。"}
      </PageHeader>
      {!snapshotMode && sub?.status === "RETURNED" && <p className="mb-3 text-sm text-base-content/65" role="status">请先回复审核员已确认的问题；重新提交后系统会自动复核，保留本次整改依据。</p>}
      {!snapshotMode && <StudentFlowGuide submission={sub} issues={issues} groups={materialsReq.data || []} ready={!!issueReq.data && !!materialsReq.data && !issueReq.error && !materialsReq.error && !subReq.loading} taskPending={taskPending || replyBusy} source="self-check" blockedReason={canEdit ? submitReason : ""}/>}
      {viewingHistoryReport && <div className="surface-card mb-3 flex flex-wrap items-center gap-3 p-3 text-sm" role="status">
        <span className="badge badge-warning badge-sm">历史报告</span>
        <span>正在查看报告 #{reportId} 的当时快照，仅供复核；提交状态与待回复问题仍以最新情况为准。</span>
        <button type="button" className="btn btn-ghost btn-xs" onClick={backToLatestReport}>返回最新报告</button>
      </div>}
      {!snapshotMode && jobId && <div className="mb-4"><StudentTaskProgress jobId={jobId} onDone={(job) => { setFinishedJobId(job.id); refresh() }} onRestart={() => { setFinishedJobId(null); refresh() }} /></div>}
      {error && <div className="alert alert-error mb-3 text-sm">{error}</div>}
      {materialsReq.error && <ErrorState error={materialsReq.error} onRetry={() => materialsReq.reload().catch(() => {})} />}
      <section aria-label="自查报告与材料清单" className="mb-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="surface-card p-4">
          <h2 className="mb-3 text-sm font-medium">材料完整性</h2>
          {compReq.loading && !compReq.data && !snapshotMode ? <Loading /> : compReq.error && !snapshotMode ? <ErrorState error={compReq.error} onRetry={() => compReq.reload().catch(() => {})} /> : <CompletenessTable data={shownCompleteness} />}
        </section>
        <section className="surface-card p-4">
          <h2 className="mb-3 text-sm font-medium">报告摘要</h2>
          {reportReq.loading && !reportReq.data ? <Loading /> : reportReq.error ? <ErrorState error={reportReq.error} onRetry={() => reportReq.reload().catch(() => {})} /> : <ReportSummary report={viewingHistoryReport ? reportReq.data : (reportReq.data ? { ...reportReq.data, is_stale: sub?.latest_report?.is_stale || reportReq.data.is_stale } : sub?.latest_report)} />}
        </section>
      </div>
      </section>
      <section className="mt-4">
        <h2 className="mb-2 text-sm font-medium">问题与修改建议</h2>
        {!snapshotMode && issueGroups.previous.length > 0 && <p role="status" className="surface-card mb-3 p-3 text-sm">上次报告的 {issueGroups.previous.length} 条自动检查问题已过期，未作为当前问题展示。请重新自查；旧记录可在整改中心回看。</p>}
        {issueReq.loading && !issueReq.data && !snapshotMode ? <Loading /> : issueReq.error && !snapshotMode ? <ErrorState error={issueReq.error} onRetry={() => issueReq.reload().catch(() => {})} /> : <IssueList filtersDisabled={replyBusy} issues={shownIssues} activeId={searchParams.get("issue_id")} focusRequested
          filters={issueFilters(searchParams)} onFiltersChange={patch => setSearchParams(updateIssueFilters(searchParams, patch), { replace: true })}
          readonlyNote={snapshotMode ? "这是报告生成当时的问题清单，只读；如需整改请返回最新报告。" : "逐条整改或填写情况说明；材料解析失败不代表检查通过。"}
          renderActions={(issue) => issueMaterialId(issue) && <Link className="btn btn-ghost btn-xs" to={studentIssueMaterialLink(issueMaterialId(issue), issue.id, "self-check", searchParams,
            snapshotMode ? reportId : null,
            snapshotMode ? issue.material_version_id || issue.location?.version_id || historyReport.material_versions?.find(v => String(v.material_id) === String(issueMaterialId(issue)))?.version_id : null)}>查看问题材料</Link>}
          renderFooter={(issue) => !snapshotMode && issue.is_active !== false && issue.review_status !== "REJECTED" && sub?.can?.submit && !taskPending && !isAiPending(sub) && <IssueResponseForm compact issue={issue} drafts={replyDrafts} draftKey={`${submissionId}:${sub?.round_no ?? 0}:${issue.id}`} onDone={() => { refresh(); materialsReq.reload().catch(() => {}) }} onBusyChange={(value) => setReplyWork((previous) => previous[issue.id] === value ? previous : { ...previous, [issue.id]: value })} />}
        />}
      </section>
    </div>
  )
}
