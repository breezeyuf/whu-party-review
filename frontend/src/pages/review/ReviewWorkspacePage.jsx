import { Suspense, useEffect, useMemo, useRef, useState } from "react"
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom"
import ContentTabs from "../../components/common/ContentTabs"
import ActionPopover from "../../components/common/ActionPopover"
import PageHeader from "../../components/layout/PageHeader"
import MaterialViewer from "../../components/material/MaterialViewer"
import IssueList from "../../components/review/IssueList"
import IssueActions from "../../components/review/IssueActions"
import ReportSummary from "../../components/review/ReportSummary"
import CompletenessTable from "../../components/review/CompletenessTable"
import ReviewDecisionPanel from "../../components/review/ReviewDecisionPanel"
import ReviewTrail from "../../components/review/ReviewTrail"
import TimelineView from "../../components/archive/TimelineView"
import RecheckSummary from "../../components/review/RecheckSummary"
import { Loading, ErrorState } from "../../components/common/States"
import WriteOutcome from "../../components/common/WriteOutcome"
import { useRequest } from "../../hooks/useRequest"
import { usePendingWorkflowWrite, writeNeedsVerification } from "../../hooks/usePendingWorkflowWrite"
import { getSubmission, reviewRecords, reviewSubmission, fileSubmission } from "../../api/submissions"
import { addIssue, listIssues } from "../../api/issues"
import { aiCheck, completeness, getReport, postHandover } from "../../api/reports"
import { correctNode, getTimeline } from "../../api/archives"
import { listVersions } from "../../api/materials"
import { useToast } from "../../context/ToastContext"
import { useAuth } from "../../context/AuthContext"
import { daysLeftText, fmtDateTime, levelName, statusName } from "../../utils/format"
import { useMeta } from "../../context/MetaContext"
import { issueHighlights, issueLocation, loadAllReviewIssues, reportBlockReason, passBlockReason, sameId } from "../../utils/review"
import { ModalLoading } from "../../components/common/Modal"
import { lazyWithRetry, whenIdle } from "../../utils/lazyLoad"
import { reportMaterials, reportTimeline } from "../../utils/reportSnapshot"
import { issueFilters, updateIssueFilters } from "../../utils/issueFilters"

// 只在打开时才用到的弹窗不进页面首屏；有权使用时在页面空闲时提前下载，打开时不再等待
const AddIssueModal = lazyWithRetry(() => import("../../components/review/AddIssueModal"))
const NodeCorrectionModal = lazyWithRetry(() => import("../../components/archive/NodeCorrectionModal"))
// AI 检查进行中或失败时才显示任务进度
const ReviewJobStatus = lazyWithRetry(() => import("../../components/review/ReviewJobStatus"))

const TABS = [
  ["issues", "问题清单"],
  ["complete", "材料完整性"],
  ["timeline", "时间节点"],
  ["report", "自查报告"],
  ["trail", "审核记录"],
]

export default function ReviewWorkspacePage() {
  const { id } = useParams()
  const toast = useToast()
  const meta = useMeta()
  const { activeRole, user } = useAuth()
  const { state, search, hash } = useLocation()
  const queueSearch = typeof state?.reviewQueue === "string" && state.reviewQueue.startsWith("?") ? state.reviewQueue : ""
  const roleKey = `${activeRole?.role}:${activeRole?.org_id}`
  const [searchParams, setSearchParams] = useSearchParams()
  const [aiBusy, setAiBusy] = useState(false)
  const subReq = useRequest(() => getSubmission(id), [id, roleKey])
  const sub = subReq.data
  const issueReq = useRequest(() => loadAllReviewIssues((params) => listIssues(id, params)), [id, roleKey])
  const latestReportId = sub?.latest_report?.id
  const requestedReportId = /^[1-9]\d*$/.test(searchParams.get("report") || "") ? Number(searchParams.get("report")) : null
  const reportId = requestedReportId || latestReportId
  // 历史事件里的报告编号：只读查看当时快照，审核决定仍然针对最新报告
  const viewingHistoryReport = !!requestedReportId && requestedReportId !== latestReportId
  const backToLatestReport = () => {
    const next = new URLSearchParams(searchParams)
    next.delete("report")
    setSearchParams(next, { replace: true, state })
  }
  const reportReq = useRequest(() => (reportId ? getReport(reportId) : null), [id, reportId, roleKey], { immediate: !!reportId })
  const archiveId = sub?.archive?.id
  const requestedView = searchParams.get("review_view")
  const tab = TABS.some(([key]) => key === requestedView) ? requestedView : "issues"
  const requestedIssue = searchParams.get("issue_id")
  const [reference, setReference] = useState(null)
  const referenceKey = `${roleKey}:${id}:${reportId || ""}`
  const visited = reference?.key === referenceKey ? reference.tabs : []
  const selectTab = next => {
    const params = new URLSearchParams(searchParams)
    if (next === "issues") params.delete("review_view")
    else params.set("review_view", next)
    setSearchParams(params, { replace: true, state })
    if (next !== "issues" && next !== "report" && !visited.includes(next)) {
      setReference({ key: referenceKey, tabs: [...visited, next] })
    }
  }
  const loadCompleteness = !viewingHistoryReport && (tab === "complete" || visited.includes("complete"))
  const loadTimeline = !viewingHistoryReport && !!archiveId && (tab === "timeline" || visited.includes("timeline"))
  const showPreviousOpinion = !viewingHistoryReport && sameId(sub?.id, id) && (sub?.can?.review || sub?.can?.file)
    && ["CROSS_REVIEW", "COLLEGE_REVIEW", "ORG_FILING"].includes(sub.status)
  const loadTrail = showPreviousOpinion || tab === "trail" || visited.includes("trail")
  const compReq = useRequest(() => completeness(id, { live: true }), [id, roleKey], { immediate: loadCompleteness })
  const trailReq = useRequest(() => reviewRecords(id), [id, roleKey], { immediate: loadTrail })
  const previousDecision = showPreviousOpinion && trailReq.data?.findLast(record => (
    (record.action === "PASS" && record.to_status === sub.status && record.round_no === sub.round_no)
    || (record.action === "RETURN" && record.from_status === sub.status && record.round_no === sub.round_no - 1)
  ))
  const timeReq = useRequest(() => getTimeline(archiveId), [id, archiveId, roleKey], { immediate: loadTimeline })
  const [previewOpen, setPreviewOpen] = useState(false)
  const previewToggle = useRef(null)
  const previewSection = useRef(null)
  const previewOrigin = useRef(null)
  const reviewIssues = useRef(null)
  const pendingIssueJump = useRef(false)
  const decisionSection = useRef(null)
  const focusReviewTarget = (target, block = "start") => {
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block })
  }
  const focusProblemList = () => {
    const region = reviewIssues.current
    focusReviewTarget(region?.querySelector("[data-pending-issue]") || region?.querySelector("button.issue-title") || region, "center")
  }
  useEffect(() => {
    if (tab !== "issues" || !pendingIssueJump.current) return
    pendingIssueJump.current = false
    focusProblemList()
  }, [tab])
  const jumpToProblemList = (event) => {
    event.preventDefault()
    if (tab === "issues") focusProblemList()
    else {
      pendingIssueJump.current = true
      selectTab("issues")
    }
  }
  useEffect(() => {
    if (hash === "#review-decision") decisionSection.current?.scrollIntoView?.({ block: "start" })
  }, [hash, sub?.id])
  const showLocatedPreview = (trigger, keyboard = false) => {
    if (!keyboard && !previewToggle.current?.getClientRects().length) return
    previewOrigin.current = trigger
    setPreviewOpen(true)
    if (keyboard) focusReviewTarget(previewSection.current)
    else {
      previewToggle.current.focus({ preventScroll: true })
      previewSection.current?.scrollIntoView?.({ block: "start" })
    }
  }
  const returnToReview = () => {
    setPreviewOpen(false)
    requestAnimationFrame(() => {
      const trigger = previewOrigin.current
      const target = trigger?.isConnected && trigger.getClientRects().length ? trigger : reviewIssues.current
      previewOrigin.current = null
      focusReviewTarget(target, "center")
    })
  }
  const [activeIssueId, setActiveIssueId] = useState(null)
  const [materialSelection, setMaterialSelection] = useState(null)
  const [locationNote, setLocationNote] = useState("")
  const [timelineHighlight, setTimelineHighlight] = useState(null)
  const locateSequence = useRef(0)
  const [page, setPage] = useState(1)
  const [adding, setAdding] = useState(false)
  const [newIssueLocation, setNewIssueLocation] = useState(null)
  const [correcting, setCorrecting] = useState(null)
  const [jobId, setJobId] = useState(null)
  const [noticeId, setNoticeId] = useState(null)
  const [decisionConflict, setDecisionConflict] = useState(null)
  const conflictScope = `${user?.id}:${roleKey}:${id}`
  const passWrite = usePendingWorkflowWrite(user?.id ? `${user.id}:review-pass:${roleKey}:${id}` : null)
  const [checkingPass, setCheckingPass] = useState(false)
  const [passFeedback, setPassFeedback] = useState(null)
  const staleDecision = decisionConflict?.scope === conflictScope ? decisionConflict : null
  const conflictRef = useRef(null)
  const unsentOpinion = useRef(null)
  useEffect(() => {
    if (staleDecision) conflictRef.current?.focus()
  }, [staleDecision])

  useEffect(() => {
    locateSequence.current += 1
    previewOrigin.current = null
    setActiveIssueId(null); setMaterialSelection(null); setPage(1)
    setJobId(null); setNoticeId(null); setLocationNote(""); setTimelineHighlight(null)
    setAdding(false); setNewIssueLocation(null); setCorrecting(null); setPreviewOpen(false)
    return () => { locateSequence.current += 1 }
  }, [id, roleKey, reportId])

  const canAddIssue = !!sub?.can?.add_issue
  const canEditTimeline = !!sub?.can?.edit_timeline
  useEffect(() => (canAddIssue ? whenIdle(() => AddIssueModal.preload().catch(() => {}), 0) : undefined), [canAddIssue])
  useEffect(() => (canEditTimeline ? whenIdle(() => NodeCorrectionModal.preload().catch(() => {}), 0) : undefined), [canEditTimeline])

  const issues = issueReq.data?.items || []
  // 历史报告模式用报告自带快照：问题、完整性、材料版本都按当时那一刻展示，不混入当前状态
  const historyReport = viewingHistoryReport && sameId(reportReq.data?.id, reportId) ? reportReq.data : null
  const historyIssues = Object.values(historyReport?.issues_by_category || {}).flat()
  const snapshotMode = viewingHistoryReport
  const materials = snapshotMode ? reportMaterials(historyReport, sub?.materials) : sub?.materials || []
  const shownTimeline = snapshotMode ? reportTimeline(historyReport) : timeReq.data
  const shownIssues = snapshotMode ? historyIssues : issues
  const shownCompleteness = snapshotMode ? historyReport?.completeness : compReq.data
  // 报告必须属于当前提交包，否则会把别的问题挂在这条提交包下
  const reportMismatch = !!historyReport && !sameId(historyReport.submission_id, id)
  const activeIssue = shownIssues.find((issue) => sameId(issue.id, activeIssueId))
  const currentMat = materialSelection ? materials.find((m) => sameId(m.id, materialSelection.materialId)) : materials[0]
  const currentVersion = materialSelection?.versionId || currentMat?.current_version_id
  const highlights = useMemo(() => [
    ...issueHighlights(shownIssues, currentMat, currentVersion),
    ...(timelineHighlight && sameId(timelineHighlight.materialId, currentMat?.id) && sameId(timelineHighlight.versionId, currentVersion) ? [timelineHighlight] : []),
  ], [shownIssues, currentMat, currentVersion, timelineHighlight])
  const trackedJobId = jobId || (["QUEUED", "RUNNING", "FAILED"].includes(sub?.ai_status) ? sub?.ai_job_id : null)

  const selectIssue = (issue, trigger, keyboard) => {
    locateSequence.current += 1
    setActiveIssueId(issue.id)
    if (trigger && !sameId(requestedIssue, issue.id)) {
      const params = new URLSearchParams(searchParams)
      params.set("issue_id", issue.id)
      setSearchParams(params, { replace: true, state })
    }
    setTimelineHighlight(null)
    const target = issueLocation(issue)
    const material = materials.find((m) => sameId(m.id, target.materialId))
    const resolved = issueLocation(issue, material)
    setMaterialSelection(resolved.materialId ? resolved : null)
    setPage(resolved.page)
    if (material && trigger) showLocatedPreview(trigger, keyboard)
    setLocationNote(!resolved.materialId ? "此问题未关联具体材料，可结合问题说明与时间轴核实。" : !material ? "问题所关联的材料已不在当前提交包中，请查看问题说明。" : !issue.location?.page_no ? "此问题未提供精确页码，已打开对应材料版本。" : "")
  }

  const requestedFinding = shownIssues.find(issue => sameId(issue.id, requestedIssue))
  const restoredIssue = useRef(null)
  useEffect(() => {
    if (!requestedIssue) { restoredIssue.current = null; return }
    const restoreKey = `${referenceKey}:${requestedIssue}`
    if (restoredIssue.current === restoreKey || !requestedFinding || !sub) return
    if (issueLocation(requestedFinding).materialId && snapshotMode && !historyReport) return
    restoredIssue.current = restoreKey
    if (!sameId(activeIssueId, requestedIssue)) selectIssue(requestedFinding)
  }, [referenceKey, requestedIssue, requestedFinding, activeIssueId, sub, snapshotMode, historyReport])

  const clearIssueFocus = () => {
    if (!requestedIssue) return
    const params = new URLSearchParams(searchParams)
    params.delete("issue_id")
    setSearchParams(params, { replace: true, state })
  }

  const refreshAll = () => Promise.allSettled([
    subReq.reload(), issueReq.reload(),
    ...(reportId ? [reportReq.reload()] : []),
    ...(loadTrail ? [trailReq.reload()] : []),
    ...(loadCompleteness ? [compReq.reload()] : []),
    ...(loadTimeline ? [timeReq.reload()] : []),
  ])

  const saveDecision = async (send, body, successMessage) => {
    let result
    try { result = await send(id, { ...body, comment: body.comment.trim() }) }
    catch (error) {
      if (![403, 409].includes(error.status)) throw error
      const latest = await getSubmission(id).catch(() => null)
      if (!latest || (latest.status === sub.status && latest.round_no === sub.round_no &&
        latest.latest_report?.id === latestReportId && (latest.can?.review || latest.can?.file))) throw error
      setDecisionConflict({ scope: conflictScope, status: latest.status, comment: body.comment })
      subReq.setData(latest)
      return false
    }
    toast.success(successMessage)
    await refreshAll()
    return result
  }

  const checkPass = async (attempt) => {
    if (!attempt) return
    setCheckingPass(true)
    try {
      const latest = await getSubmission(id)
      if (!passWrite.isCurrent()) return
      const sameStep = latest.status === attempt.status && latest.round_no === attempt.round &&
        latest.latest_report?.id === attempt.report && latest.can?.review
      subReq.setData(latest)
      passWrite.remember(null)
      setPassFeedback({ scope: conflictScope, message: sameStep
        ? "已核对：提交包仍在当前审核环节。审核意见已保留，可以核对后重试。"
        : `已核对审核状态：当前环节为「${statusName(meta, latest.status)}」。请在审核记录中核对最终意见。` })
      if (sameStep) issueReq.reload().catch(() => {})
      if (tab === "trail") trailReq.reload().catch(() => {})
    } catch { /* Keep the pending write until the server can be reached. */ }
    finally { setCheckingPass(false) }
  }

  const passSubmission = async (body) => {
    if (passWrite.pending) return false
    const attempt = { status: sub.status, round: sub.round_no, report: latestReportId }
    setPassFeedback(null)
    passWrite.remember(attempt)
    try {
      const result = await saveDecision(reviewSubmission, body, "已通过并流转至下一层级")
      passWrite.remember(null)
      return result
    } catch (error) {
      if (writeNeedsVerification(error)) {
        await checkPass(attempt)
        return false
      }
      passWrite.remember(null)
      throw error
    }
  }

  const needsAiCheck = !!sub?.can?.ai_check && !!reportBlockReason(sub) && !["QUEUED", "RUNNING"].includes(sub?.ai_status)
  const startAiCheck = async () => {
    if (aiBusy || ["QUEUED", "RUNNING"].includes(sub?.ai_status)) return
    setAiBusy(true)
    try {
      const result = await aiCheck(id, {})
      if (!result?.job_id) throw new Error("服务未返回检查任务编号，请刷新后重试")
      subReq.setData((current) => ({ ...current, ai_status: "QUEUED", ai_job_id: result.job_id }))
      setJobId(result.job_id)
      toast.info("已发起 AI 审核")
    } catch (error) { toast.error(error.message || "发起 AI 审核失败") }
    finally { setAiBusy(false) }
  }

  const locateTimeline = async (source, trigger) => {
    const sequence = ++locateSequence.current
    try {
      const material = materials.find((m) => sameId(m.id, source.material_id))
      if (!material) throw new Error("时间轴来源材料已不在当前提交包中")
      let versionId = source.material_version_id || source.version_id || material.current_version_id
      if (!source.material_version_id && !source.version_id && source.version_no != null && !sameId(source.version_no, material.version_no)) {
        const versions = await listVersions(material.id)
        if (sequence !== locateSequence.current) return
        const version = versions.find((v) => sameId(v.version_no, source.version_no))
        if (!version) throw new Error("未找到时间轴来源版本，请刷新后重试")
        versionId = version.id
      }
      setActiveIssueId(null)
      clearIssueFocus()
      setMaterialSelection({ materialId: material.id, versionId })
      setTimelineHighlight({ id: "timeline-source", materialId: material.id, versionId, page_no: source.page_no, bbox: source.bbox, title: source.raw_text || "时间轴来源" })
      setLocationNote(source.page_no ? "" : "该时间轴来源没有页码，已打开对应材料版本。")
      setPage(source.page_no || 1)
      showLocatedPreview(trigger)
    } catch (error) { if (sequence === locateSequence.current) toast.error(error.message || "定位失败") }
  }

  if (subReq.loading && !sub) return <Loading />
  if (subReq.error) return <ErrorState error={subReq.error} onRetry={() => subReq.reload().catch(() => {})} />
  if (!sub) return null
  if (snapshotMode && !historyReport) return <div><button type="button" className="btn btn-ghost" onClick={backToLatestReport}>返回最新报告</button>{reportReq.error ? <ErrorState error={reportReq.error} onRetry={() => reportReq.reload().catch(() => {})} /> : <Loading label="历史报告" />}</div>
  if (reportMismatch) return (
    <div className="review-workspace">
      <PageHeader title="报告与提交包不匹配" extra={<Link className="btn btn-outline btn-sm" to={`/review/submissions/${historyReport.submission_id}?report=${historyReport.id}`}>打开所属提交包</Link>} />
      <div className="surface-card p-4 text-sm" role="alert">
        报告 #{historyReport.id} 属于提交包 #{historyReport.submission_id}，不是当前 #{id}。
      </div>
    </div>
  )

  const canWriteDecision = !snapshotMode && (sub.can?.review || sub.can?.file)
  const reportReason = !snapshotMode && reportBlockReason(sub)
  const decisionReason = canWriteDecision && passBlockReason(sub, issueReq.data?.items || [], !!issueReq.data && !issueReq.loading && !issueReq.error && !subReq.loading)
  const decisionLink = { to: { search, hash: "#review-decision" }, state, replace: true, preventScrollReset: true, onClick: () => focusReviewTarget(decisionSection.current) }
  return (
    <div className="review-workspace">
      <a className="skip-link" href="#review-issues" onClick={jumpToProblemList}>跳到问题清单</a>
      <PageHeader
        title={`${sub.archive?.real_name || ""} · ${sub.stage_name || ""}`}
        extra={(
          <>
            <Link className="btn btn-ghost btn-sm" to={{ pathname: "/review/tasks", search: queueSearch }}>{activeRole?.role === "ORG_ADMIN" ? "返回备案待办" : "返回审核待办"}</Link>
            <ActionPopover>
            {!snapshotMode && sub.can?.ai_check && !needsAiCheck && (
              <button type="button" className="btn btn-outline btn-sm" disabled={aiBusy || ["QUEUED", "RUNNING"].includes(sub.ai_status)} onClick={startAiCheck}>{aiBusy ? "发起中…" : ["QUEUED", "RUNNING"].includes(sub.ai_status) ? "AI 检查中…" : sub.ai_status === "FAILED" ? "重新 AI 审核" : "AI 审核"}</button>
            )}
            {!snapshotMode && sub.can?.add_issue && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setNewIssueLocation(null); setAdding(true) }}>新增问题</button>}
            <Link className="btn btn-ghost btn-sm" to={`/archives/${sub.archive?.id}`}>查看档案</Link>
            <button type="button" className="btn btn-ghost btn-sm" disabled={subReq.loading} onClick={refreshAll}>刷新</button>
            </ActionPopover>
          </>
        )}
      >
        <span className="review-workspace-meta">
          {[sub.archive?.student_no, sub.archive?.branch_name, `第 ${sub.round_no} 轮`].filter(Boolean).join(" · ")}
          <span className="review-workspace-stage">{statusName(meta, sub.status)}</span>
          {sub.days_left != null && <span className={sub.days_left <= 0 ? "font-semibold text-error" : undefined}>{daysLeftText(sub.days_left)}</span>}
        </span>
      </PageHeader>
      {(canWriteDecision || reportReason) && <div className="surface-card workbench-status mb-4" data-attention={!!(decisionReason || reportReason)}>
        <p role="status">{decisionReason || reportReason || "请核对原文并填写结论。"}</p>
        <div className="workbench-status-actions">
          {needsAiCheck && <button type="button" className="btn btn-outline btn-sm" disabled={aiBusy} onClick={startAiCheck}>{aiBusy ? "发起中…" : "开始自动核对"}</button>}
          {canWriteDecision && <Link className={`btn ${decisionReason ? "btn-outline" : "btn-primary"} btn-sm`} {...decisionLink}>{activeRole?.role === "ORG_ADMIN" ? "填写备案结论" : "填写审核结论"}</Link>}
        </div>
      </div>}
      {showPreviousOpinion && <section aria-label="上一环节意见" className="surface-card mb-3 p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h2 className="font-semibold">{previousDecision?.action === "RETURN" ? "上轮退回意见" : "上一环节意见"}</h2>
          {tab !== "trail" && <button type="button" className="btn btn-ghost btn-xs" onClick={() => selectTab("trail")}>查看审核记录</button>}
        </div>
        {trailReq.error ? <div className="flex flex-wrap items-center gap-2" role="status">
          <p>审核意见加载失败。</p>
          <button type="button" className="btn btn-outline btn-xs" onClick={() => trailReq.reload().catch(() => {})}>重试加载</button>
        </div> : !trailReq.data ? <p className="text-base-content/60" role="status">正在加载审核意见…</p> : previousDecision ? <>
          <p className="mt-1 text-xs text-base-content/65">{[levelName(meta, previousDecision.level), previousDecision.reviewer_name, previousDecision.created_at && fmtDateTime(previousDecision.created_at)].filter(Boolean).join(" · ")}</p>
          <p className="mt-1 whitespace-pre-wrap break-words">{previousDecision.comment?.trim() || "上一位审核人未填写意见。"}</p>
        </> : <p className="mt-1 text-base-content/60">没有找到本次交接对应的审核意见，可查看审核记录。</p>}
      </section>}
      {trackedJobId && <div className="mb-3"><Suspense fallback={<p className="text-xs text-base-content/60" role="status">正在加载任务状态…</p>}><ReviewJobStatus readonly={snapshotMode || !sub.can?.ai_check} jobId={trackedJobId} onDone={refreshAll} onRetry={refreshAll} /></Suspense></div>}
      {viewingHistoryReport && <div className="surface-card mb-3 flex flex-wrap items-center gap-3 p-3 text-sm" role="status">
        <span className="badge badge-warning badge-sm">历史报告</span>
        <span>报告 #{reportId} 快照：问题、完整性与结论取自该次报告；审核决定仍以最新报告为准。</span>
        <button type="button" className="btn btn-ghost btn-xs" onClick={backToLatestReport}>返回最新报告</button>
      </div>}
      {noticeId && <div className="surface-card mb-3 p-3 text-sm">已生成并发送整改通知。<Link className="link ml-2" to={`/notices?notice=${noticeId}`}>查看整改通知</Link></div>}
      <div className="review-grid">
        <section ref={previewSection} id="review-materials" tabIndex={-1} aria-labelledby="review-materials-heading" className="surface-card review-preview">
          <div className="review-preview-heading">
            <h2 id="review-materials-heading" className="text-base font-semibold">材料原文</h2>
            <div className="flex flex-wrap items-center gap-1">
              {previewOpen && <button type="button" className="btn btn-ghost btn-xs" onClick={returnToReview}>{activeIssue ? "返回当前问题" : "返回核对区"}</button>}
              <button ref={previewToggle} type="button" className="review-preview-toggle btn btn-outline btn-xs"
                aria-expanded={previewOpen} aria-controls="review-preview-content" onClick={() => {
                  if (previewOpen && previewOrigin.current) returnToReview()
                  else setPreviewOpen(!previewOpen)
                }}>
                {previewOpen ? "收起原文" : "展开原文"}
              </button>
            </div>
          </div>
          {locationNote && <p className="mt-2 text-xs text-warning" role="status">{locationNote}</p>}
          <div id="review-preview-content" className={`review-preview-content ${previewOpen ? "" : "is-collapsed"}`}>
          {materials.length > 0 && <select aria-label="选择预览材料" className="select select-bordered select-sm review-material-select" value={currentMat?.id || ""} onChange={(event) => { const material = materials.find((item) => sameId(item.id, event.target.value)); if (!material) return; locateSequence.current += 1; setMaterialSelection({ materialId: material.id, versionId: material.current_version_id }); setActiveIssueId(null); clearIssueFocus(); setTimelineHighlight(null); setLocationNote(""); setPage(1) }}>
            {materials.map((material) => <option key={material.id} value={material.id}>{material.title || material.type_name}{material.open_issue_count ? ` · ${material.open_issue_count} 个问题` : ""}</option>)}
          </select>}
          {currentMat && <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-base-content/60">
            <span>{snapshotMode ? `报告原文版本 #${currentVersion}` : sameId(currentVersion, currentMat.current_version_id) ? `当前版本 v${currentMat.version_no || "—"}` : `问题原文版本 #${currentVersion}（历史版本）`}</span>
            {!sameId(currentVersion, currentMat.current_version_id) && <button type="button" className="btn btn-ghost btn-xs" onClick={() => { setMaterialSelection({ materialId: currentMat.id, versionId: currentMat.current_version_id }); setActiveIssueId(null); clearIssueFocus(); setTimelineHighlight(null); setPage(1) }}>查看当前版本</button>}
            <Link className="btn btn-ghost btn-xs" state={{ reviewSearch: search, reviewQueue: queueSearch }} to={`/materials/${currentMat.id}?from=review&version_id=${currentVersion || ""}&page=${page}${activeIssue ? `&issue_id=${activeIssue.id}` : ""}`}>材料详情</Link>
          </div>}
          <div className="preview-scroll">
          {currentMat ? (
            <MaterialViewer
              key={`${currentMat.id}:${currentVersion}`}
              materialId={currentMat.id}
              versionId={currentVersion}
              page={page}
              onPage={setPage}
              highlights={highlights}
              activeId={activeIssue?.id || timelineHighlight?.id}
              onSelectRegion={!snapshotMode && sub.can?.add_issue && sameId(currentVersion, currentMat.current_version_id) ? (location) => { setNewIssueLocation(location); setAdding(true) } : undefined}
            />
          ) : <p className="text-sm text-base-content/50">{materials.length ? "请选择当前提交包中的材料。" : "该提交包还没有材料。"}</p>}
          </div>
          </div>
        </section>
        <div>
        <section ref={reviewIssues} id="review-issues" tabIndex={-1} aria-label="问题核对区" className="review-inspection surface-card">
          <ContentTabs items={TABS} value={tab} onChange={selectTab} label="工作区内容" idPrefix="review-tabs" />
          <div className="review-issues-pane">
          <div role="tabpanel" id="review-tabs-panel-issues" aria-labelledby="review-tabs-issues" hidden={tab !== "issues"}>
          {issueReq.error && !snapshotMode && <ErrorState error={issueReq.error} onRetry={() => issueReq.reload().catch(() => {})} />}
          {issueReq.loading && !issueReq.data && !snapshotMode && <Loading label="完整问题清单" />}
          {(snapshotMode || issueReq.data) && (
            <IssueList
              issues={shownIssues}
              activeId={activeIssue?.id}
              focusRequested={tab === "issues" && !!state?.returnToIssue}
              filters={issueFilters(searchParams)} onFiltersChange={patch => setSearchParams(updateIssueFilters(searchParams, patch), { replace: true, state })}
              onSelect={selectIssue}
              activeIssueLink={canWriteDecision ? <Link className="btn btn-ghost btn-xs shrink-0" {...decisionLink}>转到结论区</Link> : null}
              renderActions={(issue) => !snapshotMode && sub.can?.add_issue ? <IssueActions issue={issue} disabled={issueReq.loading || subReq.loading} onChanged={refreshAll} /> : null}
            />
          )}
          </div>
          <div role="tabpanel" id="review-tabs-panel-timeline" aria-labelledby="review-tabs-timeline" hidden={tab !== "timeline"}>
          {!snapshotMode && timeReq.error && <ErrorState error={timeReq.error} onRetry={() => timeReq.reload().catch(() => {})} />}
          {!snapshotMode && timeReq.loading && <Loading label="时间轴" />}
          {(snapshotMode || (!timeReq.loading && !timeReq.error)) && (
            <TimelineView
              allowLockedCorrection={activeRole?.role === "ORG_ADMIN"}
              timeline={shownTimeline}
              onCorrect={!snapshotMode && sub.can?.edit_timeline ? setCorrecting : undefined}
              onLocate={locateTimeline}
            />
          )}
          </div>
          <div role="tabpanel" id="review-tabs-panel-complete" aria-labelledby="review-tabs-complete" hidden={tab !== "complete"}>
          {(snapshotMode
            ? <div className="surface-card p-3"><CompletenessTable data={shownCompleteness} /></div>
            : compReq.error ? <ErrorState error={compReq.error} onRetry={() => compReq.reload().catch(() => {})} /> : compReq.loading ? <Loading label="材料完整性" /> : <div className="surface-card p-3"><CompletenessTable data={compReq.data} /></div>)}
          </div>
          <div role="tabpanel" id="review-tabs-panel-report" aria-labelledby="review-tabs-report" hidden={tab !== "report"}>
          {(
            <div className="space-y-3">
              {reportReq.error ? <ErrorState error={reportReq.error} onRetry={() => reportReq.reload().catch(() => {})} /> : reportReq.loading ? <Loading label="审核报告" /> : <div className="surface-card p-3"><ReportSummary report={reportReq.data} /></div>}
              <RecheckSummary summary={reportReq.data?.recheck_summary} />
            </div>
          )}
          </div>
          <div role="tabpanel" id="review-tabs-panel-trail" aria-labelledby="review-tabs-trail" hidden={tab !== "trail"}>
          {(trailReq.error ? <ErrorState error={trailReq.error} onRetry={() => trailReq.reload().catch(() => {})} /> : trailReq.loading ? <Loading label="审核记录" /> : <ReviewTrail records={trailReq.data || []} />)}
          </div>
        </div></section>
      <section ref={decisionSection} id="review-decision" tabIndex={-1} aria-label="审核结论" className="review-decision">
        {!snapshotMode && <WriteOutcome
          pending={passWrite.pending ? "尚未确认审核结果。请先核对最新状态，避免重复审核。" : null}
          message={passFeedback?.scope === conflictScope ? passFeedback.message : null}
          checking={checkingPass}
          onCheck={() => checkPass(passWrite.pending)}
        />}
        {snapshotMode ? <div className="surface-card p-4 text-sm" role="status">
          <p className="mb-2 font-medium">历史报告模式：审核决定只针对最新报告。</p>
          <button type="button" className="btn btn-outline btn-sm mt-3" onClick={backToLatestReport}>返回最新报告</button>
        </div> : (
        staleDecision ? <section ref={conflictRef} tabIndex={-1} aria-label="审核状态已变化" className="surface-card space-y-3 p-4 text-sm">
          <h2 className="text-base font-semibold">当前办理环节或审核报告已更新</h2>
          <p>本次意见未提交。当前环节为「{statusName(meta, staleDecision.status)}」。</p>
          {staleDecision.comment && <textarea ref={unsentOpinion} aria-label="未提交的审核意见" className="textarea textarea-bordered w-full text-sm" rows={3} readOnly value={staleDecision.comment} />}
          <div className="flex flex-wrap gap-2">
            {staleDecision.comment && <button type="button" className="btn btn-outline btn-sm" onClick={async () => {
              try { await navigator.clipboard.writeText(staleDecision.comment); toast.success("已复制意见") }
              catch { unsentOpinion.current?.focus(); unsentOpinion.current?.select(); toast.info("已选中意见，请手动复制") }
            }}>复制意见</button>}
            {(sub.can?.review || sub.can?.file) && <button type="button" className="btn btn-outline btn-sm" onClick={async () => {
              await refreshAll()
              setDecisionConflict(null)
            }}>重新核对</button>}
          </div>
        </section> : <ReviewDecisionPanel
          key={`${user?.id || ""}:${id}:${reportId}:${sub.round_no || 0}:${sub.status}:${roleKey}`}
          submission={sub}
          draftScope={user?.id ? `${user.id}:review:${roleKey}:${id}:${sub.round_no || 0}:${reportId || 0}:${sub.status}` : null}
          issues={issueReq.data?.items || []}
          issuesReady={!!issueReq.data && !issueReq.loading && !issueReq.error && !subReq.loading && !subReq.error}
          awaitingPass={!!passWrite.pending}
          onPass={passSubmission}
          onReturn={async (body) => {
            const result = await saveDecision(reviewSubmission, body, "已退回并发送整改通知")
            if (result === false) return false
            setNoticeId(result.notice_id)
          }}
          onFile={(body) => saveDecision(fileSubmission, body, "已备案，档案阶段已更新")}
          onHandover={async (body) => { await postHandover(latestReportId, body); toast.success("已提交人工结论，请继续完成审核决定"); await refreshAll() }}
        />
        )}
      </section>
      </div></div>
      {adding && <Suspense fallback={<ModalLoading />}><AddIssueModal
        open={adding}
        materials={materials}
        initialLocation={newIssueLocation}
        onClose={() => { setAdding(false); setNewIssueLocation(null) }}
        onCreate={async (body) => { await addIssue(id, body); toast.success("已新增人工问题并确认"); await refreshAll() }}
      /></Suspense>}
      {correcting && archiveId && (
        <Suspense fallback={<ModalLoading />}><NodeCorrectionModal
          node={correcting}
          onClose={() => setCorrecting(null)}
          onSave={async (body) => { await correctNode(archiveId, correcting.code, body); await refreshAll(); toast.success("节点已校正，请重新运行 AI 审核更新报告") }}
        /></Suspense>
      )}
    </div>
  )
}
