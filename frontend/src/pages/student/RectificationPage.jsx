import { uiLabel } from "../../utils/interfaceLabels"
import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import StudentFlowGuide from "../../components/student/StudentFlowGuide"
import PageHeader from "../../components/layout/PageHeader"
import IssueList from "../../components/review/IssueList"
import IssueResponseForm from "../../components/student/IssueResponseForm"
import RecheckSummary from "../../components/review/RecheckSummary"
import NoticePreview from "../../components/notice/NoticePreview"
import { Loading, ErrorState } from "../../components/common/States"
import WriteOutcome from "../../components/common/WriteOutcome"
import { useRequest } from "../../hooks/useRequest"
import { usePendingWorkflowWrite, writeNeedsVerification } from "../../hooks/usePendingWorkflowWrite"
import { myArchive } from "../../api/archives"
import { listIssues } from "../../api/issues"
import { getNotice, listNotices } from "../../api/notices"
import { getReport } from "../../api/reports"
import { getSubmission, submitSubmission } from "../../api/submissions"
import { useAuth } from "../../context/AuthContext"
import { workflowDrafts } from "../../utils/workflowDrafts"
import { studentIssueMaterialLink } from "../../utils/studentFlowGuide"
import { issueFilters, updateIssueFilters } from "../../utils/issueFilters"
import { useToast } from "../../context/ToastContext"
import StudentTaskProgress from "../../utils/student/StudentTaskProgress"
import { pendingStudentReplies, studentIssueGroups, isAiPending, issueMaterialId, refreshStudentRequests, studentSubmitReason } from "../../utils/studentWorkflow"
import { useStudentMaterials } from "../../utils/student/useStudentMaterials"

export default function RectificationPage() {
  const toast = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const issueView = searchParams.get("issue_view") || "pending"
  const setIssueView = (view, clearIssue = false) => {
    const next = new URLSearchParams(searchParams)
    if (view === "pending") next.delete("issue_view")
    else next.set("issue_view", view)
    if (clearIssue) next.delete("issue_id")
    setSearchParams(next, { replace: true })
  }
  const archiveReq = useRequest(() => myArchive(), [])
  const archive = archiveReq.data
  const subId = archive?.current_submission?.id
  const subReq = useRequest(() => (subId ? getSubmission(subId) : null), [subId], { immediate: !!subId })
  const issueReq = useRequest(() => (subId ? listIssues(subId) : { items: [] }), [subId], { immediate: !!subId })
  const noticeReq = useRequest(() => listNotices({ submission_id: subId, notice_type: "RECTIFICATION", page_size: 20 }), [subId], { immediate: !!subId })
  const requestedNotice = searchParams.get("notice")
  const noticeId = requestedNotice && /^[1-9]\d*$/.test(requestedNotice) && Number.isSafeInteger(Number(requestedNotice))
    ? Number(requestedNotice) : null
  const noticeDetail = useRequest(() => getNotice(noticeId), [noticeId], { immediate: !!noticeId })
  const noticeRegion = useRef(null)
  const focusedNotice = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [startedTask, setStartedTask] = useState(null)
  const [finishedJobId, setFinishedJobId] = useState(null)
  const [replyWork, setReplyWork] = useState({})
  const { user } = useAuth()
  const replyDrafts = useMemo(() => workflowDrafts(user?.id ? `${user.id}:student` : null), [user?.id])
  const writeScope = user?.id && subId ? `${user.id}:student-submit:${subId}` : null
  const submitWrite = usePendingWorkflowWrite(writeScope)
  const [checkingSubmit, setCheckingSubmit] = useState(false)
  const [submitFeedback, setSubmitFeedback] = useState(null)
  const requestLock = useRef(false)
  const sub = subReq.data
  const reportId = sub?.latest_report?.id
  const reportReq = useRequest(() => (reportId ? getReport(reportId) : null), [reportId], { immediate: !!reportId })
  const jobId = (isAiPending(sub) ? sub.ai_job_id : null) || (startedTask && startedTask.submissionId === subId ? startedTask.id : null)
  const taskPending = !!jobId && String(jobId) !== String(finishedJobId)
  const replyBusy = Object.values(replyWork).some(Boolean)
  const materialsReq = useStudentMaterials(archive?.id, sub?.stage_code, () => refreshStudentRequests(subReq, issueReq, ...(reportId ? [reportReq] : [])))
  const refresh = () => refreshStudentRequests(subReq, issueReq, noticeReq, ...(reportId ? [reportReq] : []))
  const materialBusy = materialsReq.loading || !materialsReq.data || !!materialsReq.error || materialsReq.pending > 0
  const submitReason = materialBusy ? (materialsReq.pending ? "材料正在解析，请完成后再重新提交。" : "正在核对材料状态，请稍候；加载失败时请重试。") : studentSubmitReason(sub, issueReq.data?.items || [], { ready: !!issueReq.data && !issueReq.loading && !issueReq.error && !subReq.loading, taskPending: taskPending || replyBusy })

  const selectNotice = (id, startCurrent = false) => {
    const next = startCurrent ? new URLSearchParams() : new URLSearchParams(searchParams)
    if (id) next.set("notice", String(id))
    else next.delete("notice")
    setSearchParams(next, { replace: true })
  }

  const notice = Number(noticeDetail.data?.id) === noticeId ? noticeDetail.data : null
  const returned = sub?.status === "RETURNED"
  const belongsToCurrentRound = record => !!sub && Number(record.submission_id) === Number(sub.id)
    && Number(record.round_no) === Number(sub.round_no)
  const historicNotice = notice?.notice_type === "RECTIFICATION" && (!returned || !belongsToCurrentRound(notice))
  const currentNotice = returned && noticeReq.data?.items?.find(belongsToCurrentRound)
  useEffect(() => {
    if (focusedNotice.current !== noticeId && !notice) focusedNotice.current = null
    if (!notice || !noticeRegion.current || focusedNotice.current === noticeId) return
    // The first submission load can briefly replace the entire page with its loading state.
    if (subId && !sub && !subReq.error) return
    focusedNotice.current = noticeId
    noticeRegion.current.focus({ preventScroll: true })
    noticeRegion.current.scrollIntoView?.({ block: "start" })
  }, [notice, noticeId, archive?.id, archiveReq.error, subId, sub?.id, subReq.error])
  const noticePreview = requestedNotice && <section ref={noticeRegion} className="mb-4 scroll-mt-24" tabIndex={-1} aria-label="通知详情">
    <div className="mb-2 flex items-center justify-between">
      <h2 className="text-sm font-medium">通知详情</h2>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => selectNotice(null, historicNotice)}>关闭通知</button>
    </div>
    {!noticeId ? <p role="alert" className="text-sm text-error">通知编号无效，请从消息中心重新打开。</p>
      : noticeDetail.error ? <ErrorState title="通知加载失败" error={noticeDetail.error} onRetry={() => noticeDetail.reload().catch(() => {})} />
      : notice ? <>
        {historicNotice && <div className="surface-card mb-3 flex flex-wrap items-center justify-between gap-3 p-3 text-sm" role="status">
          <p>历史整改通知 · 第 {notice.round_no || "—"} 轮。{returned ? `当前请办理第 ${sub.round_no} 轮的待办。` : "当前没有待办整改。"}</p>
          {returned && <button type="button" className="btn btn-outline btn-sm" onClick={() => selectNotice(currentNotice?.id, true)}>转到第 {sub.round_no} 轮待办</button>}
        </div>}
        <NoticePreview key={notice.id} notice={notice} />
      </> : <Loading label="通知" />}
  </section>

  const checkSubmit = async (attempt) => {
    if (!attempt) return
    setCheckingSubmit(true)
    try {
      const latest = await getSubmission(subId)
      if (!submitWrite.isCurrent()) return
      subReq.setData(latest)
      submitWrite.remember(null)
      setSubmitFeedback({
        scope: writeScope,
        message: latest.round_no > attempt.round
          ? "已核对：材料已重新提交。请在「我的发展进度」查看最新环节。"
          : latest.status === "RETURNED" && latest.can?.submit
            ? "已核对：当前仍待重新提交。整改说明已保留，可以核对后重试。"
            : "已核对：当前状态已更新，请以办理进度为准。",
      })
    } catch { /* Keep the pending write until the server can be reached. */ }
    finally { setCheckingSubmit(false) }
  }
  const submitOutcome = <WriteOutcome
    pending={submitWrite.pending && !busy ? "尚未确认重新提交结果。请先核对最新状态，避免重复提交。" : null}
    message={submitFeedback?.scope === writeScope ? submitFeedback?.message : null}
    checking={checkingSubmit}
    onCheck={() => checkSubmit(submitWrite.pending)}
  />

  const resubmit = async () => {
    if (requestLock.current || submitWrite.pending || submitReason || sub?.status !== "RETURNED") return
    requestLock.current = true
    setBusy(true)
    setError("")
    setSubmitFeedback(null)
    const attempt = { round: sub.round_no }
    submitWrite.remember(attempt)
    try {
      const res = await submitSubmission(subId, {})
      submitWrite.remember(null)
      if (res?.submission) subReq.setData(res.submission)
      if (res?.recheck_job_id) {
        setFinishedJobId(null)
        setStartedTask({ submissionId: subId, id: res.recheck_job_id })
      }
      toast.success("已重新提交，系统正在自动复核")
      refresh()
    } catch (e) {
      if (writeNeedsVerification(e)) await checkSubmit(attempt)
      else {
        submitWrite.remember(null)
        setError(e.message || "还不能重新提交")
        refresh()
      }
    } finally {
      setBusy(false)
      requestLock.current = false
    }
  }

  if (archiveReq.loading && !archive) return <Loading />
  if (archiveReq.error) return <div>{noticePreview}<ErrorState error={archiveReq.error} onRetry={() => archiveReq.reload().catch(() => {})} /></div>
  if (!subId) return <div><PageHeader title="整改中心" />{noticePreview}<p className="text-sm text-base-content/60">当前没有待整改的提交。</p></div>
  if (subReq.loading && !sub) return <Loading />
  if (subReq.error) return <div>{noticePreview}<ErrorState error={subReq.error} onRetry={() => subReq.reload().catch(() => {})} /></div>
  if (requestedNotice && (!notice || historicNotice)) return <div>
    <PageHeader title="整改中心" />
    {submitOutcome}
    {noticePreview}
  </div>
  const allIssues = issueReq.data?.items || []
  const requiredReplies = pendingStudentReplies(sub, allIssues)
  const focusIssue = searchParams.get("issue_id")
  const onlyPending = returned && issueView === "pending" && !focusIssue
  const { current, previous } = studentIssueGroups(sub, allIssues)
  const viewingPrevious = previous.length > 0 && issueView === "previous"
  const shownIssues = viewingPrevious ? previous : onlyPending ? requiredReplies : current
  const canReply = !!sub?.can?.submit && ["DRAFT", "RETURNED"].includes(sub?.status) && !taskPending && !isAiPending(sub)

  return (
    <div>
      <PageHeader title="整改中心" extra={returned && <button type="button" className="btn btn-primary btn-sm" disabled={busy || !!submitWrite.pending || !!submitReason} onClick={resubmit}>{busy ? "重新提交中…" : "重新提交"}</button>}>
        {returned ? `第 ${sub.round_no} 轮待处理。逐条回复已确认的问题后重新提交，系统会自动复核。` : "查看整改回复与复核记录；当前办理状态以页面提示为准。"}
      </PageHeader>
      {noticePreview}
      {submitOutcome}
      <StudentFlowGuide submission={sub} issues={allIssues} groups={materialsReq.data || []} ready={!!issueReq.data && !!materialsReq.data && !issueReq.error && !materialsReq.error && !subReq.loading} taskPending={taskPending || replyBusy} source="rectification" blockedReason={returned ? (replyBusy ? "正在保存整改或解析新版本，请等待完成。" : submitReason) : ""}/>
      {error && <div className="alert alert-error mb-3 text-sm">{error}</div>}
      {materialsReq.error && <ErrorState error={materialsReq.error} onRetry={() => materialsReq.reload().catch(() => {})} />}
      {sub?.status === "DRAFT" && <div className="text-sm mb-3">{sub?.status === "DRAFT" ? <>当前为草稿，请完成自查后从<Link className="link" to={`/my/self-check/${subId}`}>自查页提交审核</Link>。</> : "材料已进入审核，当前可查看整改回复与复核结果。"}</div>}
      {jobId && <div className="mb-4"><StudentTaskProgress jobId={jobId} onDone={(job) => { setFinishedJobId(job.id); refresh() }} onRestart={() => { setFinishedJobId(null); refresh() }} /></div>}
      {reportReq.error && <ErrorState error={reportReq.error} onRetry={() => reportReq.reload().catch(() => {})} />}
      {reportReq.loading && !reportReq.data && <Loading label="复核报告" />}
      {reportReq.data?.recheck_summary && <div className="mb-4"><RecheckSummary summary={reportReq.data.recheck_summary} /></div>}
      <div className="grid gap-4 lg:grid-cols-5">
        <section className="lg:col-span-3">
          {previous.length > 0 && <div className="surface-card mb-3 space-y-2 p-3 text-sm" role="status">
            <p>材料已变更，上次报告的 {previous.length} 条自动检查问题已移出当前清单，尚不代表已解决。{returned ? "回复已确认的退回问题后，重新提交会自动复核。" : "请重新自查，以最新报告为准。"}</p>
            <button type="button" className="btn btn-outline btn-sm" aria-pressed={viewingPrevious} onClick={() => setIssueView(viewingPrevious ? "pending" : "previous")}>{viewingPrevious ? "返回当前问题" : "查看上次问题"}</button>
          </div>}
          {returned && <div className="mb-3 flex flex-wrap items-center gap-2" aria-label="整改问题范围">
            <button type="button" className={`btn btn-sm ${onlyPending ? "btn-primary" : "btn-ghost"}`} disabled={replyBusy} onClick={() => setIssueView("pending", true)}>待我回复（{requiredReplies.length}）</button>
            <button type="button" className={`btn btn-sm ${!onlyPending ? "btn-primary" : "btn-ghost"}`} disabled={replyBusy} onClick={() => setIssueView("all")}>全部问题（{allIssues.length}）</button>
          </div>}
          {onlyPending && !requiredReplies.length && !issueReq.loading && !issueReq.error && <p className="surface-card mb-3 p-3 text-sm">待回复问题已处理。可查看全部问题与已保存回复，再重新提交。</p>}
          {issueReq.loading && !issueReq.data ? <Loading /> : issueReq.error ? <ErrorState error={issueReq.error} onRetry={() => issueReq.reload().catch(() => {})} /> : <IssueList
            key={subId} filtersDisabled={replyBusy} issues={shownIssues} activeId={focusIssue} focusRequested
            filters={issueFilters(searchParams)} onFiltersChange={patch => setSearchParams(updateIssueFilters(searchParams, patch), { replace: true })}
            renderActions={(issue) => issueMaterialId(issue) && <Link className="btn btn-ghost btn-xs" to={studentIssueMaterialLink(issueMaterialId(issue), issue.id, "rectification", searchParams)}>查看问题材料</Link>}
            readonlyNote={viewingPrevious ? "上次报告的问题仅供回看，不能在此回复或视为本次检查结论。" : undefined}
            renderFooter={(issue) => !viewingPrevious && canReply && issue.is_active !== false && issue.review_status !== "REJECTED" ? <IssueResponseForm key={`${subId}:${sub?.round_no}:${issue.id}`} compact issue={issue} drafts={replyDrafts} draftKey={`${subId}:${sub?.round_no ?? 0}:${issue.id}`} onDone={() => { refresh(); materialsReq.reload().catch(() => {}) }} onBusyChange={(value) => setReplyWork((previous) => previous[issue.id] === value ? previous : { ...previous, [issue.id]: value })} /> : null}
          />}
        </section>
        <aside className="lg:col-span-2 space-y-3">
          <h2 className="text-sm font-medium">整改通知</h2>
          {noticeReq.loading && !noticeReq.data ? <Loading /> : noticeReq.error ? <ErrorState error={noticeReq.error} onRetry={() => noticeReq.reload().catch(() => {})} /> : <>
            {!(noticeReq.data?.items || []).length && <p className="text-sm text-base-content/60">暂无整改通知。</p>}
            <ul className="space-y-2">{(noticeReq.data?.items || []).map((n) => <li key={n.id}><button type="button" className="btn btn-ghost btn-sm h-auto w-full justify-start py-2 text-left" aria-pressed={Number(n.id) === noticeId} onClick={() => selectNotice(n.id)}><span><span className="block">{n.title}</span><span className="text-xs text-base-content/50">{n.item_count} 条 · {uiLabel(n.status)}</span></span></button></li>)}</ul>
          </>}
        </aside>
      </div>
    </div>
  )
}
