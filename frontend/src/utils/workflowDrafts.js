const PREFIX = "prw.workflow.draft:"

// Storage is limited to one browser tab. Callers scope drafts to the active
// account and the particular submission round or report.
export function workflowDrafts(scope) {
  const fallback = new Map()
  const keyFor = (key) => `${PREFIX}${scope}:${key}`
  return {
    get(key) {
      if (scope) {
        try { return sessionStorage.getItem(keyFor(key)) ?? fallback.get(key) }
        catch { /* Draft still works while this page is mounted. */ }
      }
      return fallback.get(key)
    },
    set(key, value) {
      fallback.set(key, value)
      if (!scope) return
      try { sessionStorage.setItem(keyFor(key), value) } catch { /* Storage disabled or full. */ }
    },
    delete(key) {
      fallback.delete(key)
      if (!scope) return
      try { sessionStorage.removeItem(keyFor(key)) } catch { /* Storage unavailable. */ }
    },
  }
}

export function clearWorkflowDrafts() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index)
      if (key?.startsWith(PREFIX)) sessionStorage.removeItem(key)
    }
  } catch { /* Storage unavailable. */ }
}
