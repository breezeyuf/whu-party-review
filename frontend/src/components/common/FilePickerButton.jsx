import { useRef } from "react"

export default function FilePickerButton({ children, accept, onFile, disabled, className }) {
  const input = useRef(null)
  return <>
    <button type="button" className={className} disabled={disabled} onClick={() => input.current?.click()}>
      {children}
    </button>
    <input ref={input} type="file" className="hidden" accept={accept} disabled={disabled}
      onChange={event => {
        const file = event.target.files?.[0]
        event.target.value = ""
        if (file && !disabled) onFile(file)
      }} />
  </>
}
