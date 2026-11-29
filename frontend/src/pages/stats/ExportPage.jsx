import { useRef, useState } from "react"
import PageHeader from "../../components/layout/PageHeader"
import StatsFilters, { statsDateError } from "../../components/charts/StatsFilters"
import JobProgress from "../../components/common/JobProgress"
import { useJobPolling } from "../../hooks/useJobPolling"
import { downloadExport, exportStats } from "../../api/stats"
import { saveBlob } from "../../api/client"

export default function ExportPage() {
  const [filters, setFilters] = useState({})
  const [type, setType] = useState("STATS_REPORT")
  const [jobId, setJobId] = useState(null)
  const [jobCriteria, setJobCriteria] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [pollRestart, setPollRestart] = useState(0)
  const { job, error: jobError, pending: jobPending } = useJobPolling(jobId, { restartKey: pollRestart })
  const lock = useRef(false)
  const dateError = statsDateError(filters)
  const exportFilters = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== "").sort())
  const criteria = JSON.stringify([type, exportFilters])
  const start = async () => {
    if (lock.current || jobPending || dateError) return
    lock.current = true
    setBusy(true)
    setError("")
    try {
      const result = await exportStats({ export_type: type, filters: exportFilters })
      const nextJobId = Number(result?.job_id)
      if (!Number.isSafeInteger(nextJobId) || nextJobId < 1) throw new Error("服务未返回报表任务编号，请稍后重试")
      setJobCriteria(criteria)
      setJobId(nextJobId)
    } catch (e) { setError(e.message || "导出失败") }
    finally { lock.current = false; setBusy(false) }
  }
  const download = async () => {
    if (lock.current || !job?.result?.export_id) return
    lock.current = true
    setError("")
    setBusy(true)
    try { saveBlob(await downloadExport(job.result.export_id)) }
    catch (e) { setError(e.message || "下载失败") }
    finally { lock.current = false; setBusy(false) }
  }
  return <div>
    <PageHeader title="报表导出">按有权访问的组织和筛选条件生成报表，下载操作留有审计记录。</PageHeader>
    <StatsFilters value={filters} onChange={setFilters} exportMode dateError={dateError} />
    <div className="surface-card space-y-3 p-4"><label className="form-control text-xs">类型<select aria-label="导出类型" className="select select-bordered select-sm mt-1 max-w-sm" value={type} onChange={(e) => setType(e.target.value)}><option value="STATS_REPORT">统计报表</option><option value="DESENSITIZED_DATA">去隐私审核数据</option><option value="AI_QUALITY">AI 效能</option></select></label><button type="button" className="btn btn-primary btn-sm" disabled={busy || jobPending || !!dateError} onClick={start}>{busy ? "处理中…" : "生成 Excel"}</button></div>
    {jobId && <div className="mt-4">
      {criteria !== jobCriteria && <p className="mb-2 text-sm text-base-content/65" role="status">筛选条件或报表类型已更改，下方是按上次设置生成的报表。</p>}
      {!job && <p className="text-sm text-base-content/65" role="status">正在读取新报表的任务进度…</p>}<JobProgress job={job} onRetry={() => setPollRestart(value => value + 1)} />{job?.status === "SUCCEEDED" && job.result?.export_id && <button type="button" className="btn btn-outline btn-sm mt-2" disabled={busy} onClick={download}>下载 {job.result.file_name || "报表"}</button>}</div>}
    {(error || jobError) && <p role="alert" className="mt-2 text-sm text-error">{error || `任务进度暂不可用，正在自动重试：${jobError.message}`}</p>}
  </div>
}
