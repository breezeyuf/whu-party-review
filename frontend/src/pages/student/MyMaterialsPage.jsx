import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import PageHeader from "../../components/layout/PageHeader"
import FileUploader from "../../components/common/FileUploader"
import { getMeta } from "../../api/meta"
import ChecklistPanel, { isMissingRequiredItem } from "../../components/material/ChecklistPanel"
import MaterialViewer from "../../components/material/MaterialViewer"
import ArchivePending from "../../components/student/ArchivePending"
import { Loading, ErrorState } from "../../components/common/States"
import { ConfirmDialog, Modal } from "../../components/common/Modal"
import { StatusBadge } from "../../components/common/Badges"
import { useRequest } from "../../hooks/useRequest"
import { myArchive } from "../../api/archives"
import { deleteMaterial, listMaterials, retryParse, uploadMaterial } from "../../api/materials"
import { useToast } from "../../context/ToastContext"
import { useAuth } from "../../context/AuthContext"
import { useMeta } from "../../context/MetaContext"
import { workflowDrafts } from "../../utils/workflowDrafts"
import StudentTaskProgress from "../../utils/student/StudentTaskProgress"
import { pendingParseCount, refreshStudentRequests, studentMaterials } from "../../utils/studentWorkflow"

export default function MyMaterialsPage() {
  const toast = useToast()
  const archiveReq = useRequest(() => myArchive(), [])
  const archive = archiveReq.data
  const sub = archive?.current_submission
  const meta = useMeta()
  const [params, setParams] = useSearchParams()
  const currentStage = Number(archive?.current_stage)
  const pastStages = (archive?.submissions || []).filter(entry => Number(entry.stage_code) < currentStage)
  const history = pastStages.find(entry => String(entry.stage_code) === params.get("stage"))
  const viewStage = history?.stage_code || archive?.current_stage
  const viewedStageName = history ? meta.stages?.find(stage => Number(stage.code) === Number(viewStage))?.name : archive?.stage_name
  const stageName = viewedStageName || `阶段 ${viewStage || "—"}`
  const { user } = useAuth()
  const uploadDrafts = useMemo(() => workflowDrafts(user?.id && archive?.id ? `${user.id}:material-upload:${archive.id}:${archive.current_stage}` : null), [user?.id, archive?.id, archive?.current_stage])
  const uploadDraft = key => ({ read: () => uploadDrafts.get(key), write: name => uploadDrafts.set(key, name), clear: () => uploadDrafts.delete(key) })
  const editable = !!archive?.id && !history && (!sub?.id || sub.status === "DRAFT" || sub.status === "RETURNED")
  const mats = useRequest(
    () => (archive?.id ? listMaterials(archive.id, { stage_code: viewStage }) : []),
    [archive?.id, viewStage],
    { immediate: !!archive?.id },
  )
  const types = useRequest(getMeta, [editable], { immediate: editable })
  const [extraType, setExtraType] = useState("")
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [preview, setPreview] = useState(null)
  const [pendingDelete, setPendingDelete] = useState(null)
  const [jobs, setJobs] = useState([])
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState("")
  const deleteLock = useRef(false)
  const retryLock = useRef(new Set())
  const [retrying, setRetrying] = useState([])
  const groups = (Array.isArray(mats.data) ? mats.data : []).filter(group => Number(group.stage_code) === Number(viewStage))
  const pending = pendingParseCount(groups)

  // Recover pending parsing when the user returns to this page without the
  // original upload response (and therefore without its job id).
  useEffect(() => {
    if (!pending || mats.loading) return undefined
    const timer = setTimeout(() => mats.reload().catch(() => {}), 2000)
    return () => clearTimeout(timer)
  }, [pending, mats.loading, mats.reload])

  const onUpload = async (file, item, setProgress) => {
    if (!editable) throw new Error("当前状态不可上传材料")
    const res = await uploadMaterial(archive.id, file, {
      material_type_id: item.material_type?.id,
      stage_code: archive.current_stage,
      title: file.name,
    }, setProgress)
    if (res?.parse_job_id) setJobs((previous) => [...new Set([...previous, res.parse_job_id])])
    toast.success("已上传，正在解析")
    refreshStudentRequests(mats, archiveReq)
  }

  const retryMaterial = async (id) => {
    if (!editable || retryLock.current.has(id)) return
    retryLock.current.add(id)
    setRetrying([...retryLock.current])
    try {
      const result = await retryParse(id)
      if (result?.parse_job_id) setJobs(previous => [...new Set([...previous, result.parse_job_id])])
      await mats.reload()
    } catch (error) { toast.error(error.message || "重试解析失败") }
    finally { retryLock.current.delete(id); setRetrying([...retryLock.current]) }
  }

  const remove = async (id) => {
    if (deleteLock.current || !editable) return
    deleteLock.current = true
    setDeleting(true)
    setError("")
    try {
      await deleteMaterial(id)
      toast.success("已删除")
      setPreview(null)
      refreshStudentRequests(mats, archiveReq)
      return true
    } catch (e) { setError(e.message || "删除失败"); return false }
    finally { setDeleting(false); deleteLock.current = false }
  }

  if (archiveReq.loading && !archive) return <Loading />
  if (archiveReq.error) return <ErrorState error={archiveReq.error} onRetry={archiveReq.reload} />

  if (!archive?.id) return <div>
    <PageHeader title="我的材料" />
    <ArchivePending onRefresh={() => archiveReq.reload().catch(() => {})} refreshing={archiveReq.loading} />
  </div>

  const failedParses = studentMaterials(groups).filter(material => material.current_version?.parse_status === "FAILED").length
  const missingItems = groups.reduce((count, group) => count + (group.checklist || []).filter(isMissingRequiredItem).length, 0)
  const currentPreview = studentMaterials(groups).find((material) => material.id === preview?.id) || preview
  const returned = !history && sub?.status === "RETURNED"
  const selfCheckUrl = !history && sub?.id ? `/my/self-check/${sub.id}` : null
  const instruction = history ? "历史阶段可查看原件。补交材料请返回当前阶段。" : sub?.status === "FILED" ? "本阶段已备案，材料可查看。"
    : returned ? "按审核意见补充材料，再到整改中心回复并重新提交。"
      : !editable ? "材料已提交审核，退回后可上传新版本。"
        : pending > 0 ? `${pending} 份材料正在解析，结果会自动刷新。`
          : missingItems > 0 ? "先补齐清单中的材料，再完成自查。" : "材料准备完成后，发起自查并核对结果。"

  return (
    <div>
      <PageHeader title="我的材料" extra={pastStages.length > 0 && <label className="text-sm">查看阶段
        <select aria-label="查看阶段材料" className="select select-bordered select-sm ml-2" value={String(viewStage)} onChange={event => {
          const next = new URLSearchParams(params)
          if (event.target.value === String(currentStage)) next.delete("stage")
          else next.set("stage", event.target.value)
          setPreview(null); setPendingDelete(null); setOnlyMissing(false); setError("")
          setParams(next)
        }}>
          <option value={String(currentStage)}>{archive.stage_name || `阶段 ${currentStage}`}（当前）</option>
          {pastStages.map(entry => <option key={entry.stage_code} value={entry.stage_code}>{meta.stages?.find(stage => Number(stage.code) === Number(entry.stage_code))?.name || `阶段 ${entry.stage_code}`}（历史）</option>)}
        </select>
      </label>}>{stageName}</PageHeader>
      <section className="surface-card mb-4 flex flex-wrap items-center justify-between gap-3 p-4" aria-label="材料办理状态">
        <div className="min-w-0" role="status">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
            {history ? <span>历史阶段 · {stageName}</span> : sub?.status ? <StatusBadge code={sub.status} soft /> : <span>准备材料</span>}
            {!history && !mats.loading && !mats.error && missingItems > 0 && <span className="text-error">还有 {missingItems} 项材料待补</span>}
          </div>
          <p className="mt-1 text-sm text-base-content/65">{instruction}</p>
          {editable && failedParses > 0 && <p className="mt-1 text-sm text-error">{failedParses} 份材料已上传但解析失败，可在对应文件下重试。</p>}
          {editable && <p className="mt-1 text-sm font-medium">上传至「{stageName}」</p>}
          {editable && !returned && <p className="mt-1 text-xs text-base-content/65">上传后还需完成自查并点击提交审核。</p>}
          {returned && pending > 0 && <p className="mt-1 text-xs text-base-content/65">{pending} 份材料正在解析。</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {history && <Link className="btn btn-primary btn-sm" to="/my/materials" onClick={() => { setOnlyMissing(false); setPreview(null) }}>去当前阶段上传</Link>}
          {returned && <Link className="btn btn-primary btn-sm" to="/my/rectification">去整改</Link>}
          {selfCheckUrl && <Link className={`btn ${editable && !returned && !missingItems && !pending ? "btn-primary" : "btn-outline"} btn-sm`} to={selfCheckUrl}>{editable ? "AI 自查与提交" : "自查报告"}</Link>}
        </div>
      </section>
      {error && <div className="alert alert-error mb-3 text-sm">{error}</div>}
      {!history && jobs.map((jobId) => <div key={jobId} className="mb-3"><StudentTaskProgress jobId={jobId} onDone={() => refreshStudentRequests(mats, archiveReq)} /></div>)}
      {mats.loading && !groups.length ? <Loading /> : mats.error ? <ErrorState error={mats.error} onRetry={() => mats.reload().catch(() => {})} /> : (
        <section aria-labelledby="student-material-checklist">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="student-material-checklist" className="text-base font-semibold">{history ? "历史阶段材料" : "本阶段材料清单"}</h2>
              {editable && <p className="mt-1 text-xs text-base-content/60">PDF / JPG / PNG / DOCX，单文件不超过 20 MB</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {!history && (missingItems > 0 || onlyMissing) && <button type="button" className={`btn btn-sm ${onlyMissing ? "btn-primary" : "btn-outline"}`} aria-pressed={onlyMissing} onClick={() => setOnlyMissing(value => !value)}>仅看待补</button>}
              {editable && <a href="#supplementary-materials" className="btn btn-ghost btn-sm">补充材料</a>}
            </div>
          </div>
          <ChecklistPanel groups={groups} filter={onlyMissing ? "missing" : "all"} canUpload={editable} onUpload={onUpload} uploadDraft={uploadDraft} onRetryParse={retryMaterial} retrying={retrying} onPreview={setPreview} onDelete={setPendingDelete} uploadDisabled={deleting} />
        </section>
      )}
      {editable && <section id="supplementary-materials" tabIndex={-1} className="surface-card mt-4 scroll-mt-24 space-y-3 p-4" aria-label="补充材料上传">
        <h2 className="text-sm font-semibold">上传补充材料</h2>
        <p className="text-xs text-base-content/65">此处可上传清单之外的材料。必交材料请在上方对应条目上传。</p>
        {types.error && <ErrorState error={types.error} onRetry={types.reload} />}
        <label className="form-control max-w-sm text-xs">材料类型<select aria-label="补充材料类型" className="select select-bordered select-sm mt-1" value={extraType} disabled={deleting} onChange={e => setExtraType(e.target.value)}>
          <option value="">自动识别类型</option>
          {(types.data?.material_types || []).filter(t => !t.stage_codes?.length || t.stage_codes.map(Number).includes(Number(archive.current_stage))).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>
        <FileUploader compact buttonClassName="btn-outline" accept=".pdf,.jpg,.jpeg,.png,.docx" label="上传补充材料" hint={false} disabled={deleting} uploadDraft={uploadDraft("extra")} onFile={(file, progress) => onUpload(file, { material_type: { id: extraType ? Number(extraType) : undefined } }, progress)} />
      </section>}
      <Modal open={!!preview} title={preview?.title || "预览"} onClose={() => setPreview(null)} wide footer={
        preview && (
          <>
            <Link className="btn btn-ghost btn-sm" to={`/materials/${preview.id}`}>打开详情</Link>
            {editable && <button type="button" className="btn btn-error btn-sm" disabled={deleting} onClick={() => setPendingDelete(preview)}>{deleting ? "删除中…" : "删除"}</button>}
          </>
        )
      }>
        {error && <div className="alert alert-error mb-3 text-sm">{error}</div>}
        {currentPreview && <MaterialViewer key={`${currentPreview.id}-${currentPreview.current_version?.id}-${currentPreview.current_version?.parse_status}`} materialId={currentPreview.id} versionId={currentPreview.current_version?.id} />}
      </Modal>
      <ConfirmDialog
        open={!!pendingDelete}
        title="删除这份材料？"
        message={`将删除“${pendingDelete?.title || `材料 #${pendingDelete?.id}`}”。删除后它会从当前阶段清单中移除，确定继续吗？`}
        confirmText="确认删除"
        danger
        busy={deleting}
        onClose={() => { if (!deleting) setPendingDelete(null) }}
        onConfirm={async () => {
          if (!pendingDelete) return
          if (await remove(pendingDelete.id)) setPendingDelete(null)
        }}
      />
    </div>
  )
}
