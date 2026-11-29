const IDENTITY = "prw.workflow.identity"
const RECOVERY = "prw.workflow.recovery"
const RECOVERABLE = /^\/(?:my\/(?:rectification|self-check\/[1-9]\d*)|review\/submissions\/[1-9]\d*)(?:[?#]|$)/

export function rememberWorkflowIdentity(userId, role) {
  try { sessionStorage.setItem(IDENTITY, JSON.stringify({ userId: String(userId), role })) }
  catch { /* Session storage can be unavailable. */ }
}

export function rememberExpiredWorkflow(location, method) {
  const path = `${location.pathname}${location.search || ""}${location.hash || ""}`
  if (!RECOVERABLE.test(path)) return
  try {
    const identity = JSON.parse(sessionStorage.getItem(IDENTITY))
    if (identity?.userId && identity.role) sessionStorage.setItem(RECOVERY, JSON.stringify({ ...identity, path, writing: !["get", "head"].includes(method?.toLowerCase() || "get") }))
  } catch { /* Expiry handling must still proceed. */ }
}

export function pendingWorkflowRecovery() {
  try {
    const recovery = JSON.parse(sessionStorage.getItem(RECOVERY))
    return typeof recovery?.path === "string" && RECOVERABLE.test(recovery.path) ? recovery : null
  } catch { return null }
}

export function clearWorkflowRecovery({ forgetIdentity = false } = {}) {
  try {
    sessionStorage.removeItem(RECOVERY)
    if (forgetIdentity) sessionStorage.removeItem(IDENTITY)
  } catch { /* Session storage can be unavailable. */ }
}
