import { useState } from "react"
import PageHeader from "../../components/layout/PageHeader"
import DataTable, { Pager } from "../../components/common/DataTable"
import RuleFormModal from "../../components/rules/RuleFormModal"
import { ConfirmDialog } from "../../components/common/Modal"
import { usePagination } from "../../hooks/usePagination"
import { useRequest } from "../../hooks/useRequest"
import { importRules, sensitivePhrases } from "../../api/rules"
import RuleWorkbookActions from "../../components/rules/RuleWorkbookActions"
import { useAuth } from "../../context/AuthContext"
import { can } from "../../utils/permissions"
import { useToast } from "../../context/ToastContext"

const MATCH_TYPE = { KEYWORD: "包含关键词", REGEX: "正则" }
const RISK_LEVEL = { HIGH: "高", MEDIUM: "中", LOW: "低" }
const RISK_CLASS = { HIGH: "badge-error", MEDIUM: "badge-warning", LOW: "badge-ghost" }

export default function SensitivePhrasesPage() {
  const toast = useToast()
  const { activeRole } = useAuth()
  const writable = can(activeRole, "rulesWrite")
  const { query, setPage } = usePagination()
  const req = useRequest(() => sensitivePhrases.list(query), [JSON.stringify(query)])
  const [edit, setEdit] = useState(null)
  const [removeId, setRemoveId] = useState(null)
  const rows = req.data?.items || []

  const save = async (form) => {
    if (!form.phrase?.trim() || !form.category?.trim()) throw new Error("请填写表述和分类。")
    const body = { ...form, phrase: form.phrase.trim(), category: form.category.trim(), is_active: form.is_active !== false }
    if (edit?.id) await sensitivePhrases.update(edit.id, body)
    else await sensitivePhrases.create(body)
    toast.success("已保存")
    req.reload().catch(() => {})
  }

  const onImport = async file => {
    try {
      const res = await importRules("sensitive-phrases", file, { dryRun: false })
      const errors = res.errors || []
      if (errors.length) toast.error(`导入发现 ${errors.length} 处错误（第 ${errors[0].row} 行：${errors[0].message}）`)
      else toast.success(`新增 ${res.created || 0} 条，更新 ${res.updated || 0} 条`)
      req.reload().catch(() => {})
    } catch (err) {
      const first = err.data?.errors?.[0]
      throw new Error(first ? `导入失败（第 ${first.row} 行：${first.message}）` : (err.message || "导入失败"))
    }
  }

  return (
    <div>
      <PageHeader title="敏感表述库" extra={writable && (
        <>
          <RuleWorkbookActions kind="sensitive-phrases" onImport={onImport} />
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setEdit({ match_type: "KEYWORD", risk_level: "MEDIUM", is_active: true })}>新增</button>
        </>
      )}>
        命中后一律标记“需人工研判”，系统不对政治立场下结论。
      </PageHeader>
      <div className="surface-card p-2">
        <DataTable loading={req.loading} error={req.error} onRetry={req.reload} rows={rows} empty="还没有敏感表述" columns={[
          { key: "phrase", title: "表述" },
          { key: "match", title: "匹配", render: (r) => <span className="text-xs text-base-content/70">{MATCH_TYPE[r.match_type] || r.match_type}</span> },
          { key: "risk", title: "风险", render: (r) => (
            r.risk_level
              ? <span className={`badge badge-sm badge-soft whitespace-nowrap ${RISK_CLASS[r.risk_level] || "badge-ghost"}`}>{RISK_LEVEL[r.risk_level] || r.risk_level}</span>
              : "—"
          ) },
          { key: "note", title: "说明", render: (r) => <span className="text-xs">{r.risk_note}</span> },
          { key: "op", title: "", render: (r) => writable && (
            <>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => setEdit(r)}>编辑</button>
              <button type="button" className="btn btn-ghost btn-xs text-error" onClick={() => setRemoveId(r.id)}>删除</button>
            </>
          ) },
        ]} />
        {!req.error && <Pager page={req.data?.page} pageSize={req.data?.page_size} total={req.data?.total} onPage={setPage} />}
      </div>
      <RuleFormModal open={!!edit} title="敏感表述" fields={[
        { key: "phrase", label: "表述或正则", wide: true },
        { key: "match_type", label: "匹配方式", type: "select", options: Object.entries(MATCH_TYPE).map(([value, label]) => ({ value, label })) },
        { key: "category", label: "分类" },
        { key: "risk_level", label: "风险", type: "select", options: Object.entries(RISK_LEVEL).map(([value, label]) => ({ value, label })) },
        { key: "risk_note", label: "风险说明", type: "textarea", wide: true },
        { key: "suggestion", label: "建议", type: "textarea", wide: true },
        { key: "is_active", label: "启用", type: "checkbox" },
      ]} initial={edit || {}} onClose={() => setEdit(null)} onSubmit={save} />
      <ConfirmDialog open={!!removeId} danger title="删除表述" message="确认删除？" onClose={() => setRemoveId(null)} onConfirm={async () => { await sensitivePhrases.remove(removeId); setRemoveId(null); req.reload().catch(() => {}) }} />
    </div>
  )
}
