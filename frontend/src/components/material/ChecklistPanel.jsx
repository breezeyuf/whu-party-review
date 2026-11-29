import { Link } from "react-router-dom"
import FileUploader from "../common/FileUploader"
import { uiLabel } from "../../utils/interfaceLabels"
import { fmtDateTime } from "../../utils/format"

export const isMissingRequiredItem = (item) => !!item.required && Number(item.missing_count) > 0

function ParseStatus({ code }) {
  const labels = { PENDING: "等待解析", RUNNING: "解析中", DONE: "解析完成", FAILED: "解析失败" }
  return <span className={code === "FAILED" ? "text-error" : "text-base-content/60"}>{labels[code] || uiLabel(code, "等待解析")}</span>
}

function MaterialRows({ materials, onPreview, onDelete, canUpload, uploadDisabled, onRetryParse, retrying }) {
  if (!materials.length) return null
  return <ul className="mt-2 divide-y divide-base-200 border-t border-base-200">{materials.map((material) => <li key={material.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
      {onPreview ? <button type="button" className="link link-hover text-left font-medium text-info" onClick={() => onPreview(material)}>{material.title || `材料 #${material.id}`}</button> : <Link className="link link-hover font-medium text-info" to={`/materials/${material.id}`}>{material.title || `材料 #${material.id}`}</Link>}
      {["NEEDS_CONFIRM", "PENDING"].includes(material.type_status) && <span className="ml-2 text-xs text-base-content/60">待确认类型</span>}
      <div className="mt-0.5 text-xs text-base-content/50">
        v{material.current_version?.version_no || 1} · <ParseStatus code={material.current_version?.parse_status} /> · {fmtDateTime(material.current_version?.uploaded_at)}
        {material.open_issue_count ? ` · 问题 ${material.open_issue_count}` : ""}
      </div>
    </div>
    <div className="flex max-w-full flex-wrap items-center gap-2">
      {canUpload && onRetryParse && material.current_version?.parse_status === "FAILED" && !material.current_version.is_frozen && <button type="button" className="btn btn-outline btn-sm" disabled={uploadDisabled || retrying?.includes(material.id)} onClick={() => onRetryParse(material.id)}>重试解析</button>}
      <Link className="btn btn-outline btn-sm" to={`/materials/${material.id}`}>详情</Link>{canUpload && onDelete && <button type="button" className="btn btn-outline btn-sm" disabled={uploadDisabled} onClick={() => onDelete(material)}>删除</button>}</div>
  </li>)}</ul>
}

export default function ChecklistPanel({ groups = [], canUpload, uploadDisabled, filter = "all", onUpload, onPreview, onDelete, uploadDraft, onRetryParse, retrying }) {
  if (!groups.length) {
    return <p className="text-sm text-base-content/50">当前阶段还没有材料清单。请先完成档案创建，或联系组织部配置规则。</p>
  }
  const hasChecklist = groups.some((group) => (group.checklist || []).length > 0)
  const visibleChecklist = (group) => (group.checklist || []).filter((item) => {
    if (filter === "missing") return isMissingRequiredItem(item)
    if (filter === "uploaded") return Number(item.actual_count) > 0
    return true
  })
  const hasVisibleItems = groups.some(group => visibleChecklist(group).length > 0)
  const hasUnclassified = groups.some((group) => (group.unclassified || []).length > 0)
  return (
    <div className="space-y-4">
      {!hasChecklist && <div className="alert alert-info text-sm">当前阶段暂未配置材料清单。已上传材料仍显示在下方。</div>}
      {filter !== "all" && !hasVisibleItems && !hasUnclassified && (
        <div className="surface-card p-4 text-sm text-base-content/60">
          {filter === "missing" ? "当前没有待补的清单材料。" : "当前筛选下还没有已上传的清单材料。"}
        </div>
      )}
      {groups.map((g) => (
        <div key={g.stage_code} className="space-y-3">
          <div className="surface-card divide-y divide-base-200 empty:hidden">
            {visibleChecklist(g).map((item) => {
              const missing = isMissingRequiredItem(item)
              return (
                <article key={item.checklist_item_id || item.material_type?.id} className="px-3 py-3 sm:px-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 basis-48">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">{item.material_type?.name || item.material_type}</h3>
                        <span className="text-xs text-base-content/60">{item.required ? "必需" : "可选"}</span>
                        {missing && <span className="badge badge-error badge-soft badge-sm whitespace-nowrap">缺 {item.missing_count} 份</span>}
                      </div>
                      <div className="mono mt-1 text-xs text-base-content/65">{item.required ? `应交 ${item.expected_count ?? "—"} · ` : ""}已交 {item.actual_count ?? 0}</div>
                      {item.requirement_text && <p className="mt-1 text-xs leading-relaxed text-base-content/60">{item.requirement_text}</p>}
                    </div>
                    {canUpload && <FileUploader compact buttonClassName="btn-outline"
                      accept=".pdf,.jpg,.jpeg,.png,.docx" label="上传该项" hint={false} disabled={uploadDisabled}
                      uploadDraft={uploadDraft?.(`item:${item.checklist_item_id || item.material_type?.id}`)}
                      onFile={(file, setProgress) => onUpload(file, item, setProgress)} />}
                  </div>
                  <MaterialRows materials={item.materials || []} onRetryParse={onRetryParse} retrying={retrying} onPreview={onPreview} onDelete={onDelete} canUpload={canUpload} uploadDisabled={uploadDisabled} />
                </article>
              )
            })}
          </div>
          {(g.unclassified || []).length > 0 && (
            <div className="surface-card border-warning/50 p-3">
              <h3 className="text-sm font-medium">未分类材料（{g.unclassified.length}）</h3>
              <p className="mt-1 text-xs text-warning">请打开材料详情核对类型，确认后会归入对应清单。</p>
              <MaterialRows materials={g.unclassified} onRetryParse={onRetryParse} retrying={retrying} onPreview={onPreview} onDelete={onDelete} canUpload={canUpload} uploadDisabled={uploadDisabled} />
            </div>
          )}
          {(g.extra || []).length > 0 && <div className="surface-card p-3">
            <h3 className="text-sm font-medium">其他材料（{g.extra.length}）</h3>
            <p className="mt-1 text-xs text-base-content/55">这些材料不属于当前清单，不计入必需材料完成率。</p>
            <MaterialRows materials={g.extra} onRetryParse={onRetryParse} retrying={retrying} onPreview={onPreview} onDelete={onDelete} canUpload={canUpload} uploadDisabled={uploadDisabled} />
          </div>}
        </div>
      ))}
    </div>
  )
}

