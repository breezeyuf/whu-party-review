import { useState } from "react"
import PageHeader from "../../components/layout/PageHeader"
import { BarChart } from "../../components/charts/LazyCharts"
import { Loading, ErrorState, EmptyState } from "../../components/common/States"
import { useRequest } from "../../hooks/useRequest"
import { aiQuality } from "../../api/stats"
import { categoryName } from "../../utils/format"
import { useMeta } from "../../context/MetaContext"
import StatsFilters, { statsDateError } from "../../components/charts/StatsFilters"

function pct(n) {
  if (n == null) return "—"
  return `${Math.round(Number(n) * 1000) / 10}%`
}

export default function AiQualityPage() {
  const meta = useMeta()
  const [filters, setFilters] = useState({})
  const dateError = statsDateError(filters)
  const req = useRequest(() => aiQuality(filters), [JSON.stringify(filters)], { immediate: !dateError })
  const d = req.data || {}
  const hasReviewed = Number(d.reviewed) > 0
  const byCat = Object.entries(d.by_category || {}).map(([code, n]) => ({ name: categoryName(meta, code), value: n }))

  return (
    <div>
      <PageHeader title="AI审核成效">
        人工确认率、误报率与人工新增问题，用来衡量减负效果。数字来自审核员对 AI 问题的处置，不是预设目标。
      </PageHeader>
      <StatsFilters value={filters} onChange={setFilters} dateError={dateError} />
      {dateError ? null : req.loading && !req.data ? <Loading /> : req.error ? <ErrorState error={req.error} onRetry={req.reload} /> : (
        <>
          {!hasReviewed && <div className="surface-card mb-4 p-4 text-sm" role="status">暂无人工核验样本，确认率与误报率暂不能评价。请先在审核工作区确认、修改或驳回问题。</div>}
          <section aria-label="审核成效概览" className="surface-card stat-grid mb-4">
            <div className="stat"><div className="stat-title text-xs">已核对问题</div><div className="stat-value text-2xl">{d.reviewed ?? 0}</div></div>


            <div className="stat"><div className="stat-title text-xs">确认率</div><div className="stat-value text-2xl">{hasReviewed ? pct(d.confirm_rate) : "—"}</div></div>
            <div className="stat"><div className="stat-title text-xs">误报率</div><div className="stat-value text-2xl">{hasReviewed ? pct(d.false_positive_rate) : "—"}</div></div>
            <div className="stat"><div className="stat-title text-xs">人工新增</div><div className="stat-value text-2xl">{d.manual_added ?? "—"}</div><div className="stat-desc">漏报线索</div></div>

          </section>
          <div className="stats-chart-grid grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="surface-card p-4">
              <h2 className="mb-2 text-sm font-medium">按类别</h2>
              {byCat.length ? <BarChart data={byCat} /> : <p className="text-sm text-base-content/60">所选范围暂无问题类别数据。</p>}
            </section>
            <section className="surface-card p-4 text-sm">
              <h2 className="mb-2 font-medium">运行模式</h2>
              <p>仅规则命中 <span className="mono">{d.mode_ratio?.RULE_ONLY ?? 0}</span> 份</p>
              <p>规则 + 大模型 <span className="mono">{d.mode_ratio?.RULE_LLM ?? 0}</span> 份</p>
              <p className="mt-2 text-xs text-base-content/55">平均耗时 {d.avg_duration_ms != null ? `${Math.round(d.avg_duration_ms)} ms` : "—"}</p>
              <p className="text-xs text-base-content/55">已处置 {d.reviewed ?? "—"} · 确认 {d.confirmed ?? "—"} · 驳回 {d.rejected ?? "—"} · 修改 {d.modified ?? "—"}</p>
            </section>
          </div>
          <details className="service-details mt-4"><summary>详细分类与规则分析</summary><div className="details-content">
            <dl className="grid gap-3 text-sm sm:grid-cols-4">{[["报告", d.reports], ["核验材料", d.materials_checked], ["AI 问题", d.ai_issues], ["一次通过率", d.first_pass_rate == null ? "—" : pct(d.first_pass_rate)]].map(([label, value]) => <div key={label}><dt className="text-xs text-base-content/55">{label}</dt><dd>{value ?? "—"}</dd></div>)}</dl>
          <section className="surface-card mt-4 overflow-x-auto p-2"><h2 className="p-2 text-sm font-medium">按材料类型分析</h2><table className="table table-sm"><thead><tr><th>材料类型</th><th>问题总数</th><th>确认</th><th>驳回</th><th>修改</th><th>准确度</th></tr></thead><tbody>{(d.by_material_type || []).map((r) => <tr key={r.material_type_code}><td>{r.name || r.material_type_code}</td><td>{r.total}</td><td>{r.confirmed}</td><td>{r.rejected}</td><td>{r.modified}</td><td>{pct(r.precision)}</td></tr>)}</tbody></table>{!d.by_material_type?.length && <p className="p-2 text-xs">暂无已核对材料类型数据</p>}</section>
          <section className="surface-card mt-4 overflow-x-auto p-2">
            {!(d.by_rule || []).length ? <EmptyState title="所选范围内没有 AI 问题记录" /> : <table className="table table-sm">
              <thead><tr><th>规则</th><th>总数</th><th>确认</th><th>驳回</th><th>修改</th><th>准确度</th></tr></thead>
              <tbody>
                {(d.by_rule || []).map((r) => (
                  <tr key={r.rule_code}>
                    <td className="text-xs" title={r.rule_code}>{r.name}</td>
                    <td className="mono">{r.total}</td>
                    <td className="mono">{r.confirmed}</td>
                    <td className="mono">{r.rejected}</td>
                    <td className="mono">{r.modified}</td>
                    <td className="mono">{pct(r.precision)}</td>
                  </tr>
                ))}
              </tbody>
            </table>}
          </section>
          </div></details>
        </>
      )}
    </div>
  )
}
