export default function WriteOutcome({ pending, message, checking, onCheck }) {
  if (!pending && !message) return null
  return <div className="surface-card mb-3 flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
    <p role="status">{pending || message}</p>
    {pending && <button type="button" className="btn btn-outline btn-sm" disabled={checking} onClick={onCheck}>
      {checking ? "正在核对…" : "核对最新状态"}
    </button>}
  </div>
}
