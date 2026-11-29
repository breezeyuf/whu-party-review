export default function RecheckSummary({ summary }) {
  if (!summary) return null
  return (
    <dl className="surface-card grid grid-cols-3 divide-x divide-base-300 text-center" aria-label="自动复核结果">
      <div className="px-2 py-2.5">
        <dt className="text-xs text-base-content/65">已解决</dt>
        <dd className="mt-0.5 text-lg font-semibold text-success tabular-nums">{summary.resolved ?? 0}</dd>
      </div>
      <div className="px-2 py-2.5">
        <dt className="text-xs text-base-content/65">未解决</dt>
        <dd className="mt-0.5 text-lg font-semibold text-error tabular-nums">{summary.unresolved ?? 0}</dd>
      </div>
      <div className="px-2 py-2.5">
        <dt className="text-xs text-base-content/65">新增</dt>
        <dd className="mt-0.5 text-lg font-semibold tabular-nums">{summary.new ?? 0}</dd>
      </div>
    </dl>
  )
}
