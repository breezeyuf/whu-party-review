import { Link } from "react-router-dom"
import PageHeader from "../../components/layout/PageHeader"
import StageProgress from "../../components/archive/StageProgress"
import TimelineView from "../../components/archive/TimelineView"
import ReviewTrail from "../../components/review/ReviewTrail"
import { Loading, ErrorState } from "../../components/common/States"
import { useRequest } from "../../hooks/useRequest"
import { getHistory, getTimeline, myArchive } from "../../api/archives"

const REVIEW_STEPS = {
  BRANCH_REVIEW: "等待支部初审",
  CROSS_REVIEW: "等待交叉互查",
  COLLEGE_REVIEW: "等待学院复审",
  ORG_FILING: "等待组织部备案",
}

export default function MyProgressPage() {
  const archiveReq = useRequest(() => myArchive(), [])
  const archive = archiveReq.data
  const id = archive?.id
  const timelineReq = useRequest(() => (id ? getTimeline(id) : null), [id], { immediate: !!id })
  const historyReq = useRequest(() => (id ? getHistory(id) : []), [id], { immediate: !!id })

  if (archiveReq.loading && !archive) return <Loading />
  if (archiveReq.error) return <ErrorState error={archiveReq.error} onRetry={archiveReq.reload} />

  if (!id) return <div>
    <PageHeader title="我的发展进度" />
    <div className="surface-card p-4 text-sm">暂无发展档案，请联系所属支部为你建立档案。</div>
  </div>

  const sub = archive.current_submission
  const stages = timelineReq.data?.stages || []
  const previousStage = stages.find(stage => stage.code === archive.current_stage - 1 && stage.status === "FILED" && stage.submission_id)
  const pendingReview = REVIEW_STEPS[sub?.status]
  const filed = sub?.status === "FILED"
  const returned = sub?.status === "RETURNED"
  const selfCheckPath = sub?.id && `/my/self-check/${sub.id}`
  const progress = pendingReview ? {
    title: pendingReview,
    hint: "当前无需操作。如收到退回通知，请到整改中心处理。",
    to: selfCheckPath, label: "查看自查报告",
  } : filed ? {
    title: "已备案",
    hint: "可在发展历史查看备案记录。",
    to: selfCheckPath, label: "查看自查报告",
  } : returned ? {
    title: "待整改",
    hint: "处理退回的问题后，再重新提交审核。",
    to: "/my/rectification", label: "去整改",
  } : {
    title: previousStage ? "准备下一阶段材料" : "准备材料",
    hint: "请按当前阶段的材料清单上传，材料准备好后再进行自查。",
    to: "/my/materials", label: "去我的材料",
  }
  const visibleNodeCount = (timelineReq.data?.nodes || []).filter((node) => node.code !== "T01" && !/出生日期|出生年月/.test(node.name || "")).length
  return (
    <div>
      <PageHeader title="我的发展进度" />
      <div className="surface-card mb-5 overflow-hidden">
        <section aria-label="当前办理进度" className="flex flex-wrap items-center justify-between gap-3 border-b border-base-200 px-4 py-4 sm:px-5">
          <div>
            <p className="text-xs text-base-content/65">当前培养阶段 · {archive.stage_name || `阶段 ${archive.current_stage}`}</p>
            <h2 className="mt-1 text-base font-semibold">{progress.title}</h2>
            {previousStage && sub?.status === "DRAFT" && <p className="mt-1 text-sm">{previousStage.name}阶段已备案</p>}
            <p className="mt-1 text-sm text-base-content/70">{progress.hint}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {progress.to && <Link className={`btn btn-sm ${pendingReview || filed ? "btn-outline" : "btn-primary"}`} to={progress.to}>{progress.label}</Link>}
            {sub?.status === "DRAFT" && selfCheckPath && <Link className="btn btn-outline btn-sm" to={selfCheckPath}>AI 自查与提交</Link>}
          </div>
        </section>
        <div className="overflow-x-auto px-3 py-4 sm:px-5">
          <StageProgress current={archive.current_stage} stages={stages} submissionBase="/my/self-check" />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <section className="surface-card min-w-0 p-4 sm:col-span-3 sm:p-5">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2 border-b border-base-200 pb-3">
            <div>
              <h2 className="text-base font-semibold">时间节点</h2>
              <p className="mt-1 text-xs text-base-content/55">仅展示与党员发展流程相关的关键时间</p>
            </div>
            {visibleNodeCount > 0 && <span className="text-xs text-base-content/50">{visibleNodeCount} 个已识别节点</span>}
          </div>
          {timelineReq.loading && !timelineReq.data ? <Loading /> : timelineReq.error ? <ErrorState error={timelineReq.error} onRetry={() => timelineReq.reload().catch(() => {})} /> : <TimelineView timeline={timelineReq.data} hidePersonalInfo hideSources compact />}
        </section>
        <section className="surface-card min-w-0 p-4 sm:col-span-2 sm:p-5">
          <h2 className="mb-3 border-b border-base-200 pb-3 text-base font-semibold">发展历史</h2>
          {historyReq.loading ? <Loading /> : historyReq.error ? <ErrorState error={historyReq.error} onRetry={() => historyReq.reload().catch(() => {})} /> : <ReviewTrail records={Array.isArray(historyReq.data) ? historyReq.data : []} />}
        </section>
      </div>
    </div>
  )
}
