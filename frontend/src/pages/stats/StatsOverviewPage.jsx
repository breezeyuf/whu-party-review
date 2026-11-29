import { CATEGORY_COLORS, SEVERITY_COLORS, COLORS } from "../../components/charts/chartTheme"
import { useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import PageHeader from "../../components/layout/PageHeader"
import { BarChart, LineChart, PieChart } from "../../components/charts/LazyCharts"
import { Loading, ErrorState, EmptyState } from "../../components/common/States"
import { useRequest } from "../../hooks/useRequest"
import { overview, topIssues } from "../../api/stats"
import { categoryName, severityName, stageShort } from "../../utils/format"
import { useMeta } from "../../context/MetaContext"
import { useAuth } from "../../context/AuthContext"
import { can } from "../../utils/permissions"
import StatsFilters, { statsDateError, statsFiltersFromSearch, statsSearchFromFilters } from "../../components/charts/StatsFilters"

function Card({ title, value, hint }) {
  return (
    <div className="stat">
      <div className="stat-title text-xs">{title}</div>
      <div className="stat-value text-2xl">{value ?? "—"}</div>
      {hint && <div className="stat-desc">{hint}</div>}
    </div>
  )
}

export default function StatsOverviewPage() {
  const meta = useMeta()
  const { activeRole } = useAuth()
  const [params, setParams] = useSearchParams()
  const filters = statsFiltersFromSearch(params)
  const search = statsSearchFromFilters(filters).toString()
  const dateError = statsDateError(filters)
  const [groupBy, setGroupBy] = useState("rule")
  const dataReq = useRequest(async () => ({ search, result: await overview(filters) }), [search], { immediate: !dateError })
  const topReq = useRequest(() => topIssues({ ...filters, limit: 10, group_by: groupBy }), [search, groupBy], { immediate: !dateError })
  const d = dataReq.data?.search === search ? dataReq.data.result : null
  const result = d || {}

  const pie = Object.entries(result.issues_by_category || {}).map(([k, v]) => ({ code: k, name: categoryName(meta, k), value: v, color: CATEGORY_COLORS[k] }))
  const sev = ["BLOCK", "WARN", "INFO"].filter(k => k in (result.issues_by_severity || {})).map(k => ({ code: k, name: severityName(meta, k), value: result.issues_by_severity[k], color: SEVERITY_COLORS[k] }))
  const byBranch = (result.by_branch || []).map((b) => ({ name: b.branch_name, value: b.submissions }))
  const byStage = (result.by_stage || []).map((s) => ({ name: stageShort(meta, s.stage_code), value: s.submissions }))

  return (
    <div>
      <PageHeader title="审核统计" extra={can(activeRole, "export") && !dateError && <Link className="btn btn-outline btn-sm" to={{ pathname: "/stats/export", search }}>导出当前统计</Link>} />
      <StatsFilters value={filters} onChange={next => setParams(statsSearchFromFilters(next), { replace: true })} dateError={dateError} />
      {dateError ? null : dataReq.error ? <ErrorState error={dataReq.error} onRetry={dataReq.reload} /> : !d ? <Loading /> : (
        <>
          <section aria-label="审核统计概览" className="surface-card stat-grid mb-4">
            <Card title="档案" value={d.archives} />
            <Card title="提交包" value={d.submissions} />
            <Card title="材料" value={d.materials} />
            <Card title="问题" value={d.issues_total} />
            <Card title="退回率" value={d.return_rate != null ? `${Math.round(d.return_rate * 100)}%` : "—"} />
            <Card title="平均整改轮次" value={d.avg_rectification_rounds != null ? Number(d.avg_rectification_rounds).toFixed(1) : "—"} />
          </section>
          <div className="stats-chart-grid grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="surface-card p-4">
              <h2 className="mb-2 text-sm font-medium">问题类别</h2>
              <PieChart data={pie} />
            </section>
            <section className="surface-card p-4">
              <h2 className="mb-2 text-sm font-medium">问题级别</h2>
              <BarChart data={sev} />
            </section>
            <section className="surface-card p-4">
              <h2 className="mb-2 text-sm font-medium">各支部提交量</h2>
              <div className="max-h-96 overflow-y-auto"><BarChart data={byBranch} horizontal maxTickLength={16} height={Math.max(240, byBranch.length * 36)} color={COLORS[1]} /></div>
            </section>
            <section className="surface-card p-4">
              <h2 className="mb-2 text-sm font-medium">各阶段提交量</h2>
              <BarChart data={byStage} color={COLORS[0]} />
            </section>
            <section className="surface-card p-4 lg:col-span-2">
              <h2 className="mb-2 text-sm font-medium">流转趋势</h2>
              {(d.trend || []).length
                ? <LineChart data={d.trend} lines={[{ key: "submitted", name: "提交" }, { key: "passed", name: "通过" }, { key: "returned", name: "退回" }]} />
                : <p className="py-16 text-center text-xs text-base-content/45">所选范围内暂无流转记录（演示数据未生成审核流水）</p>}
            </section>
          </div>
          <section className="surface-card mt-4 p-4">
            <h2 className="mb-2 text-sm font-medium">高频问题</h2>
            <label className="text-xs">分组方式<select aria-label="高频问题分组" className="select select-bordered select-sm m-2" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}><option value="rule">按规则</option><option value="category">按类别</option><option value="material_type">按材料类型</option></select></label>
            {topReq.loading && !topReq.data ? <Loading label="高频问题" /> : topReq.error ? <ErrorState error={topReq.error} onRetry={topReq.reload} /> : !(topReq.data || []).length ? <EmptyState title="所选范围内没有问题记录" /> : (
              <table className="table table-sm">
                <thead><tr><th>{{ rule: "规则", category: "类别", material_type: "材料类型" }[groupBy]}</th><th>次数</th><th>占比</th><th>已确认</th></tr></thead>
                <tbody>
                  {(topReq.data || []).map((r) => (
                    <tr key={r.key}><td className="text-xs" title={r.key}>{r.name}</td><td className="mono">{r.count}</td><td className="mono">{r.ratio != null ? `${Math.round(r.ratio * 100)}%` : "—"}</td><td className="mono">{r.confirmed_count ?? "—"}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  )
}
