import { useRef, useState } from "react"
import { Upload } from "lucide-react"

const ACCEPT = ".pdf,.jpg,.jpeg,.png,.docx,.zip"

export default function FileUploader({
  accept = ACCEPT,
  maxMb = 20,
  label = "选择文件",
  hint,
  disabled,
  compact = false,
  buttonClassName = "btn-primary",
  uploadDraft,
  onFile,
}) {
  const inputRef = useRef(null)
  const uploading = useRef(false)
  const [drag, setDrag] = useState(false)
  const [error, setError] = useState("")
  const [failedName, setFailedName] = useState(() => uploadDraft?.read() || "")
  const [progress, setProgress] = useState(null)

  const check = (file) => {
    if (!file || disabled || uploading.current) return
    const ext = `.${(file.name.split(".").pop() || "").toLowerCase()}`
    const allowed = accept.split(",").map((s) => s.trim().toLowerCase())
    if (!allowed.includes(ext)) {
      setError(`不支持的格式 ${ext}，允许 ${accept}`)
      return
    }
    if (!file.size) {
      setError("文件为空，请重新选择")
      return
    }
    if (file.size > maxMb * 1024 * 1024) {
      setError(`文件超过 ${maxMb} MB`)
      return
    }
    setError("")
    uploading.current = true
    setProgress(0)
    Promise.resolve().then(() => onFile(file, setProgress))
      .then(() => {
        if (uploadDraft && file.name === failedName) {
          uploadDraft.clear()
          setFailedName("")
        }
      })
      .catch((e) => {
        setError(e?.message || "上传失败")
        if (uploadDraft) {
          uploadDraft.write(file.name)
          setFailedName(file.name)
        }
      })
      .finally(() => { uploading.current = false; setProgress(null) })
  }

  return (
    <div>
      <div
        className={`${compact ? (hint === false ? "flex flex-wrap items-center gap-2" : "service-compact-upload") : "rounded-lg border border-dashed px-4 py-6 text-center"} ${drag ? "border-primary bg-base-200" : "border-base-300"} ${disabled ? "opacity-50" : ""}`}
        onDragOver={(e) => { e.preventDefault(); if (!disabled) setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (!disabled) check(e.dataTransfer.files?.[0]) }}
      >
        {hint !== false && <p className="text-sm">{hint || "拖拽文件到此处，或点击选择"}</p>}
        <button type="button" className={`btn ${buttonClassName} btn-sm ${compact ? "" : "mt-3"} gap-2`} disabled={disabled || progress != null} onClick={() => inputRef.current?.click()}>
          <Upload size={15} strokeWidth={1.8} />
          {label}
        </button>
        <input
          ref={inputRef}
          type="file"
          disabled={disabled || progress != null}
          accept={accept}
          className="hidden"
          aria-label={label}
          onChange={(e) => { check(e.target.files?.[0]); e.target.value = "" }}
        />
        {progress != null && (
          <div className={compact && hint === false ? "min-w-24 flex-1" : undefined} aria-live="polite">
            <progress className="progress progress-primary mt-3 w-full" value={progress} max="100" />
            <p className="mt-1 text-xs text-base-content/60">正在上传：{progress}%</p>
          </div>
        )}
      </div>
      {failedName && <div className="mt-2 max-w-sm break-words text-xs" role="status">
        <p className="font-medium text-error">未确认上传成功</p>
        <p className="[overflow-wrap:anywhere]">{failedName}</p>
        <p className="text-base-content/70">请先在清单核对，未收到时只重选这份文件。</p>
      </div>}
      {error && <p role="alert" className="mt-2 text-xs text-error">{error}</p>}
    </div>
  )
}
