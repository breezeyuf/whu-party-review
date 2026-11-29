import { useMemo, useRef, useState } from "react"
import { workflowDrafts } from "../utils/workflowDrafts"

export function writeNeedsVerification(error) {
  return error.status == null || error.status === 408 || error.status >= 500
}

export function usePendingWorkflowWrite(scope) {
  const drafts = useMemo(() => workflowDrafts(scope), [scope])
  const currentScope = useRef(scope)
  currentScope.current = scope
  const [, update] = useState(0)
  let pending = null
  try { pending = JSON.parse(drafts.get("pending") || "null") }
  catch { /* An invalid draft does not represent a pending write. */ }

  const remember = (attempt) => {
    if (attempt) drafts.set("pending", JSON.stringify(attempt))
    else drafts.delete("pending")
    update((value) => value + 1)
  }
  return { pending, remember, isCurrent: () => currentScope.current === scope }
}
