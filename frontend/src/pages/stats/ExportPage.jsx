import { useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import PageHeader from "../../components/layout/PageHeader"
import StatsFilters, { statsDateError, statsFiltersFromSearch, statsSearchFromFilters } from "../../components/charts/StatsFilters"
import JobProgress from "../../components/common/JobProgress"
import { useJobPolling } from "../../hooks/useJobPolling"
import { retryJob } from "../../api/jobs"
import { downloadExport, exportStats } from "../../api/stats"
import { saveBlob } from "../../api/client"

export default function ExportPage() {
  const [params, setParams] = useSearchParams()
  const filters = statsFiltersFromSearch(params)
  const search = statsSearchFromFilters(filters).toString()
  const [type, setType] = useState("STATS_REPORT")
  const [jobId, setJobId] = useState(null)
  const [jobCriteria, setJobCriteria] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [pollRestart, setPollRestart] = useState(0)
  const { job, error: jobError, pending: jobPending } = useJobPolling(jobId, { restartKey: pollRestart })
  const lock = useRef(false)
  const dateError = statsDateError(filters)
  const criteria = `${type}?${search}`
  const matchesJob = !!jobId && criteria === jobCriteria
  const currentJob = matchesJob ? job : null
  const retryable = ["FAILED", "PARTIAL"].includes(currentJob?.status)
  const ready = currentJob?.status === "SUCCEEDED" && currentJob.result?.export_id

  const runExclusive = async action => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError("")
    try { await action() }
    finally { lock.current = false; setBusy(false) }
  }
  const start = () => {
    if (jobPending || dateError || retryable) return
    return runExclusive(async () => {
      const result = await exportStats({ export_type: type, filters })
      const nextJobId = Number(result?.job_id)
      if (!Number.isSafeInteger(nextJobId) || nextJobId < 1) throw new Error("服务未返回报表任务编号，请稍后重试")
      setJobCriteria(criteria)
      setJobId(nextJobId)
    }).catch(e => setError(e.message || "导出失败"))
  }
  const download = () => {
    if (!ready) return
    return runExclusive(async () => saveBlob(await downloadExport(currentJob.result.export_id)))
      .catch(e => setError(e.message || "下载失败"))
  }
  const retry = id => runExclusive(async () => {
    await retryJob(id)
    setPollRestart(value => value + 1)
  })

  return <div>
    <PageHeader title="报表导出" extra={<Link className="btn btn-outline btn-sm" to={{ pathname: "/stats/overview", search }}>查看当前筛选的统计</Link>}>
      按有权访问的组织和筛选条件生成报表，下载操作留有审计记录。
    </PageHeader>
    <StatsFilters value={filters} onChange={next => setParams(statsSearchFromFilters(next), { replace: true })} dateError={dateError} />
    <div className="surface-card space-y-3 p-4">
      <label className="form-control text-xs">类型<select aria-label="导出类型" className="select select-bordered select-sm mt-1 max-w-sm" value={type} onChange={e => setType(e.target.value)}><option value="STATS_REPORT">统计报表</option><option value="DESENSITIZED_DATA">去隐私审核数据</option><option value="AI_QUALITY">AI 效能</option></select></label>
      {!retryable && <button type="button" className="btn btn-primary btn-sm" disabled={busy || jobPending || !!dateError} onClick={start}>{busy ? "处理中…" : ready ? "重新生成 Excel" : "生成 Excel"}</button>}
      {jobId && !matchesJob && <p className="text-sm text-base-content/65" role="status">
        {jobPending ? "上一份报表正在处理，完成后可按当前筛选生成。" : "筛选条件或报表类型已更改，请按当前设置生成报表。"}
      </p>}
    </div>
    {matchesJob && <div className="mt-4">
      {!currentJob && <p className="text-sm text-base-content/65" role="status">正在读取报表的任务进度…</p>}
      <JobProgress key={jobId} job={currentJob} onRetryRequest={retry} retryDisabled={busy} />
      {ready && <div className="mt-2 flex flex-wrap items-center gap-2">
        {Number.isInteger(currentJob.result.row_count) && <p className="text-sm text-base-content/65" role="status">已导出 {currentJob.result.row_count} 条明细{currentJob.result.row_count === 0 ? "，所选范围内没有记录。" : "。"}</p>}
        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={download}>下载 {currentJob.result.file_name || "报表"}</button>
      </div>}
    </div>}
    {(error || jobError) && <p role="alert" className="mt-2 text-sm text-error">{error || `任务进度暂不可用，正在自动重试：${jobError.message}`}</p>}
  </div>
}
