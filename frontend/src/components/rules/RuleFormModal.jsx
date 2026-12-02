import { useRef, useState } from "react"
import { Modal } from "../common/Modal"

export default function RuleFormModal({ open, ...props }) {
  if (!open) return null
  return <RuleForm key={props.initial?.id ?? "new"} {...props} />
}

function RuleForm({ title, fields, initial, onClose, onSubmit }) {
  const [form, setForm] = useState(initial || {})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const lock = useRef(false)

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))

  const save = async () => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError("")
    try {
      await onSubmit(form)
      onClose()
    } catch (e) {
      setError(e.message || "保存失败")
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title={title}
      wide
      onClose={() => { if (!lock.current) onClose() }}
      footer={(
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>保存</button>
        </>
      )}
    >
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        {fields.map((f) => (
          <label key={f.key} className={`form-control ${f.wide ? "sm:col-span-2" : ""}`}>
            <span className="label-text text-xs">{f.label}</span>
            {f.type === "textarea" ? (
              <textarea className="textarea textarea-bordered font-mono text-xs" rows={f.rows || 4} value={form[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />
            ) : f.type === "select" ? (
              <select className="select select-bordered select-sm" value={form[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)}>
                <option value="">请选择</option>
                {(f.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : f.type === "checkbox" ? (
              <input type="checkbox" className="toggle toggle-sm mt-2" checked={!!form[f.key]} onChange={(e) => set(f.key, e.target.checked)} />
            ) : (
              <input className="input input-bordered input-sm" type={f.type || "text"} value={form[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} />
            )}
          </label>
        ))}
      </fieldset>
      {error && <p role="alert" className="mt-2 text-xs text-error">{error}</p>}
    </Modal>
  )
}
