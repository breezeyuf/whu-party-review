import { useId, useLayoutEffect, useRef, useState } from "react"
import { Loading } from "./States"

function useModalDialog(open) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    if (!open) return undefined
    const dialog = ref.current
    const opener = document.activeElement
    if (!dialog.open) dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open])
  return ref
}

// 按需加载的弹窗下载完成前显示的占位
export function ModalLoading() {
  const ref = useModalDialog(true)
  return (
    <dialog className="modal" ref={ref} aria-busy="true" aria-label="正在加载弹窗" onCancel={(event) => { event.preventDefault(); event.stopPropagation() }}>
      <div className="modal-box max-w-lg border border-base-300"><Loading /></div>
    </dialog>
  )
}

export function Modal({ open, title, onClose, children, footer, wide }) {
  const ref = useModalDialog(open)
  const titleId = useId()

  if (!open) return null
  return (
    <dialog className="modal" ref={ref} aria-labelledby={titleId}
      onCancel={(event) => {
        // 由页面的 onClose 决定是否关闭，保留保存/删除期间的关闭守卫。
        event.preventDefault()
        event.stopPropagation()
        onClose?.()
      }}
      onClose={(event) => {
        event.stopPropagation()
        // close 事件异步派发；忽略 StrictMode 清理后已重新打开的弹窗。
        if (!event.currentTarget.open) onClose?.()
      }}>
      <div className={`modal-box border border-base-300 ${wide ? "max-w-3xl" : "max-w-lg"}`}>
        <h3 id={titleId} className="text-base font-semibold">{title}</h3>
        <div className="py-4">{children}</div>
        {footer && <div className="modal-action mt-2">{footer}</div>}
      </div>
      <form method="dialog" className="modal-backdrop">
        <button type="button" aria-label="关闭" onClick={onClose}>close</button>
      </form>
    </dialog>
  )
}

export function ConfirmDialog({ open, title = "确认操作", message, confirmText = "确认", danger, busy, onConfirm, onClose }) {
  const lock = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  useLayoutEffect(() => { if (!open) setError("") }, [open])
  const confirm = async () => {
    if (busy || lock.current) return
    lock.current = true
    setPending(true)
    setError("")
    try { await onConfirm?.() }
    catch (failure) { setError(failure?.message || "操作失败，请重试。") }
    finally { lock.current = false; setPending(false) }
  }
  const close = () => { if (!lock.current) onClose?.() }
  return (
    <Modal
      open={open}
      title={title}
      onClose={close}
      footer={(
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={close} disabled={pending}>取消</button>
          <button type="button" className={`btn btn-sm ${danger ? "btn-error" : "btn-primary"}`} disabled={busy || pending} onClick={confirm}>
            {busy || pending ? <span className="loading loading-spinner loading-xs" /> : null}
            {confirmText}
          </button>
        </>
      )}
    >
      <div className="text-sm text-base-content/80">{message}</div>
      {error && <p role="alert" className="mt-2 text-sm text-error">{error}</p>}
    </Modal>
  )
}
