import { useRef, useState } from "react"
import { exportRules } from "../../api/rules"
import { saveBlob } from "../../api/client"
import FilePickerButton from "../common/FilePickerButton"

export default function RuleWorkbookActions({ kind, onImport, preview = false }) {
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const lock = useRef(false)
  const run = async (action, callback) => {
    if (lock.current) return
    lock.current = true
    setBusy(action)
    setError("")
    try { await callback() }
    catch (failure) { setError(failure?.message || "操作失败，请重试。") }
    finally { lock.current = false; setBusy("") }
  }
  return <>
    <button type="button" className="btn btn-sm rule-action-export" disabled={!!busy}
      onClick={() => run("export", async () => saveBlob(await exportRules(kind)))}>
      {busy === "export" ? "正在导出…" : "导出"}
    </button>
    {preview && <FilePickerButton accept=".xlsx" className="btn btn-sm rule-action-import" disabled={!!busy}
      onFile={file => run("preview", () => onImport(file, true))}>
      {busy === "preview" ? "正在预检…" : "预检导入"}
    </FilePickerButton>}
    <FilePickerButton accept=".xlsx" className="btn btn-sm rule-action-import" disabled={!!busy}
      onFile={file => run("import", () => onImport(file, false))}>
      {busy === "import" ? "正在导入…" : preview ? "正式导入" : "导入"}
    </FilePickerButton>
    {error && <p role="alert" className="w-full text-sm text-error">{error}</p>}
  </>
}
