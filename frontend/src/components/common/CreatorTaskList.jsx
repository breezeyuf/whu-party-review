import { useEffect, useRef, useState } from "react"
import { ChevronDown } from "lucide-react"
import DataTable, { Pager } from "./DataTable"
import { useRequest } from "../../hooks/useRequest"
import { listJobs } from "../../api/jobs"
import { fmtDateTime } from "../../utils/format"

function Tasks({ creator, filters, columns, refresh }) {
  const [page, setPage] = useState(1), [size, setSize] = useState(20)
  const req = useRequest(() => listJobs({ ...filters, created_by: creator.created_by, page, page_size: size }), [JSON.stringify(filters), creator.created_by, page, size])
  const previousRefresh = useRef(refresh)
  useEffect(() => {
    if (previousRefresh.current === refresh) return
    previousRefresh.current = refresh
    req.reload().catch(() => {})
  }, [refresh, req.reload])
  return <div className="border-t border-base-300 p-3">
    <DataTable scrollLabel={`${creator.name}的任务`} loading={req.loading && !req.data} error={req.error} onRetry={req.reload} rows={req.data?.items || []} columns={columns} empty="该发起人暂无符合条件的任务"/>
    {!req.error && <Pager page={req.data?.page ?? page} pageSize={req.data?.page_size ?? size} total={req.data?.total} pageSizes={[20,50,100]} onPage={setPage} onPageSize={(v) => { setSize(v); setPage(1) }}/>}</div>
}

export default function CreatorTaskList({ creator, filters, columns, refresh }) {
  const [expanded, setExpanded] = useState(false)
  return <section className="mb-2 overflow-hidden rounded-lg border border-base-300 bg-base-100">
    <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-base-200/50" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
      <span className="min-w-0 break-words"><strong className="text-sm">{creator.name}</strong><span className="ml-2 text-xs text-base-content/60">{creator.username || "历史 / 系统账号"} · #{creator.created_by}</span><span className="mt-1 block text-xs text-base-content/55">最近发起 {fmtDateTime(creator.latest_at)}</span></span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-base-content/65">
        <span className="whitespace-nowrap">{creator.total} 项任务</span>
        {creator.running > 0 && <span className="whitespace-nowrap">运行中 {creator.running}</span>}
        {creator.failed > 0 && <span className="badge badge-error badge-soft badge-sm whitespace-nowrap">失败或部分失败 {creator.failed}</span>}
        <ChevronDown size={16} className={expanded ? "rotate-180" : ""} aria-hidden="true" />
      </span>
    </button>
    {expanded && <Tasks creator={creator} filters={filters} columns={columns} refresh={refresh} />}
  </section>
}
