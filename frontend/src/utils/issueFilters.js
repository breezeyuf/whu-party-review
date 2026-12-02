const FILTER_KEYS = ["issue_category", "issue_severity", "issue_review"]

export function issueFilters(params) {
  return Object.fromEntries(FILTER_KEYS.map(key => [key, params.get(key) || ""]))
}

export function copyIssueFilters(to, from) {
  for (const [key, value] of Object.entries(issueFilters(from))) {
    if (value) to.set(key, value)
  }
  return to
}

export function updateIssueFilters(params, patch) {
  const next = new URLSearchParams(params)
  for (const key of FILTER_KEYS) {
    if (!(key in patch)) continue
    if (patch[key]) next.set(key, patch[key])
    else next.delete(key)
  }
  return next
}
