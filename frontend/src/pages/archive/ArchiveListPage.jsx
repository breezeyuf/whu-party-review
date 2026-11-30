import { useState } from "react"
import { Link, useLocation, useNavigate } from "react-router-dom"
import PageHeader from "../../components/layout/PageHeader"
import FilterBar from "../../components/common/FilterBar"
import DataTable, { Pager } from "../../components/common/DataTable"
import { DemoBadge } from "../../components/common/Badges"
import { Modal, ConfirmDialog } from "../../components/common/Modal"
import { ErrorState } from "../../components/common/States"
import { usePagination } from "../../hooks/usePagination"
import { useRequest } from "../../hooks/useRequest"
import { deleteArchive, createArchive, listArchives } from "../../api/archives"
import { listBatches } from "../../api/batches"
import { listOrgs } from "../../api/orgs"
import { issueCountsText, recoName, stageShort, statusName } from "../../utils/format"
import { availableBranches, canManageArchive } from "../../utils/archiveWorkflow"
import { useAuth } from "../../context/AuthContext"
import { useMeta } from "../../context/MetaContext"
import { useToast } from "../../context/ToastContext"
import { validDate } from "../../utils/adminWorkflow"

const EMPTY = {
  real_name: "", gender: "男", student_no: "", branch_id: "", batch_id: "", current_stage: "1", major: "", class_name: "",
}

export default function ArchiveListPage() {
  const meta = useMeta()
  const toast = useToast()
  const { activeRole } = useAuth()
  const canCreate = canManageArchive(activeRole)
  const canLinkAccount = ["ORG_ADMIN", "COLLEGE_REVIEWER"].includes(activeRole?.role)
  const location = useLocation()
  const navigate = useNavigate()
  const studentAccount = canLinkAccount ? location.state?.studentAccount : null
  const { query, setQuery, setPage } = usePagination()
  const req = useRequest(() => listArchives(query), [JSON.stringify(query)])
  const batches = useRequest(() => listBatches({ page_size: 200 }), [])
  const orgs = useRequest(() => listOrgs({ flat: true }), [], { immediate: canCreate })
  const available = availableBranches(orgs.data || [], activeRole)
  const branches = studentAccount ? available.filter(branch => studentAccount.branchIds.includes(branch.id)) : available
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState("")
  const remove = async () => {
    if (deleting || !deleteTarget) return
    setDeleting(true)
    setDeleteError("")
    try {
      await deleteArchive(deleteTarget.id)
      setDeleteTarget(null)
      toast.success("空档案已删除，学生账号已保留")
      if (req.data?.items?.length === 1 && query.page > 1) setPage(query.page - 1)
      else req.reload().catch(() => {})
    } catch (e) {
      setDeleteError(e.message || "删除失败，请重试")
    } finally {
      setDeleting(false)
    }
  }
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [password, setPassword] = useState("")
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState("")
  const selectedBranch = form.branch_id || (studentAccount && branches.length === 1 ? String(branches[0].id) : "")
  const close = () => {
    if (saving) return
    setOpen(false)
    if (studentAccount) {
      setForm(EMPTY)
      setSaveError("")
      navigate({ pathname: location.pathname, search: location.search }, { replace: true })
    }
  }

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const save = async () => {
    if (saving) return
    if (form.birth_date && !validDate(form.birth_date)) { toast.error("出生日期无效"); return }
    const studentName = studentAccount?.name || form.real_name.trim()
    if (!studentName || !form.student_no.trim() || !branches.some((b) => Number(b.id) === Number(selectedBranch))) {
      setSaveError(studentAccount ? "请填写学号并选择账号已获授权的支部" : "请填写姓名、学号并选择支部")
      return
    }
    setSaving(true)
    setSaveError("")
    try {
      const res = await createArchive({
        ...(studentAccount ? { student_user_id: studentAccount.id } : {}),
        student: {
          real_name: studentName,
          gender: studentAccount ? studentAccount.gender || undefined : form.gender,
          student_no: form.student_no.trim(),
          major: form.major || undefined,
          class_name: form.class_name || undefined,
          ethnicity: form.ethnicity || undefined,
          birth_date: form.birth_date || undefined,
          native_place: form.native_place || undefined,
        },
        branch_id: Number(selectedBranch),
        batch_id: form.batch_id ? Number(form.batch_id) : undefined,
        current_stage: Number(form.current_stage),
      })
      setPassword(res.initial_password || "")
      toast.success(studentAccount ? "已为原登录账号建立档案" : "档案已创建")
      if (studentAccount) navigate(`/archives/${res.archive.id}`, { replace: true })
      else {
        if (!res.initial_password) setOpen(false)
        req.reload().catch(() => {})
      }
    } catch (e) {
      setSaveError(e.message || "创建失败")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <PageHeader title="发展档案" extra={canCreate && <button type="button" className="btn btn-primary btn-sm" onClick={() => { setForm({ ...EMPTY, branch_id: branches.length === 1 ? String(branches[0].id) : "" }); setPassword(""); setSaveError(""); setOpen(true) }}>新建档案</button>} />
      <FilterBar
        compactOnMobile
        values={query}
        onChange={setQuery}
        onReset={() => setQuery({ q: "", stage_code: "", status: "", batch_id: "", submission_status: "" })}
        fields={[
          { key: "q", label: "姓名 / 学号", placeholder: "搜索" },
          { key: "stage_code", label: "阶段", type: "select", metaKey: "stages" },
        ]}
        advancedFields={[
          { key: "batch_id", label: "批次", type: "select", options: (batches.data?.items || []).map((b) => ({ code: b.id, name: b.name })) },
          { key: "status", label: "档案状态", type: "select", options: [{ code: "ACTIVE", name: "进行中" }, { code: "COMPLETED", name: "已完成" }] },
          { key: "submission_status", label: "提交状态", type: "select", metaKey: "submission_statuses" },
        ]}
      />
      {req.error && <ErrorState error={req.error} onRetry={() => req.reload().catch(() => {})} />}
      {batches.error && <div className="mb-3"><ErrorState error={batches.error} onRetry={() => batches.reload().catch(() => {})} /></div>}
      {!req.error && (
      <div className="surface-card p-2">
        <DataTable
          scrollLabel="发展档案列表"
          loading={req.loading}
          rows={req.data?.items || []}
          columns={[
            { key: "name", title: "学生", className: "min-w-40", render: (r) => (
              <div className="space-y-1">
                <Link className="link link-hover font-semibold text-info [overflow-wrap:anywhere]" to={`/archives/${r.id}`}>{r.real_name}</Link>{" "}
                <DemoBadge show={r.is_demo} />
                <div className="mono whitespace-nowrap text-xs text-base-content/70">{r.student_no}</div>
                <p className="text-xs leading-snug text-base-content/70 sm:hidden">{[r.college_name, r.branch_name].filter(Boolean).join(" · ")}</p>
              </div>
            ) },
            { key: "org", title: "组织", className: "hidden min-w-32 sm:table-cell", render: (r) => <div className="space-y-1 text-xs"><p>{r.college_name}</p><p className="text-base-content/70">{r.branch_name}</p></div> },
            { key: "sub", title: "阶段与提交", className: "min-w-36", render: (r) => (
              <div className="space-y-1">
                <p>{r.stage_name || stageShort(meta, r.current_stage)}</p>
                {r.submission ? <Link className="link link-hover text-xs text-info" to={`/review/submissions/${r.submission.id}`}>{statusName(meta, r.submission.status)}</Link> : <p className="text-xs text-base-content/70">尚无提交</p>}
              </div>
            ) },
            { key: "issues", title: "需要关注", className: "min-w-36", render: (r) => {
              const counts = r.submission?.issue_counts
              return <div className="space-y-1 text-xs leading-snug">
                {r.submission?.recommendation && <p className="text-base-content/75">{recoName(meta, r.submission.recommendation)}</p>}
                <p className={counts?.BLOCK ? "font-medium" : "text-base-content/70"}>{counts && !counts.BLOCK && !counts.WARN && !counts.INFO ? "无问题记录" : issueCountsText(counts)}</p>
              </div>
            } },
            ...(canCreate ? [{ key: "op", title: "操作", render: (r) => <button type="button" className="btn btn-ghost btn-xs whitespace-nowrap" onClick={() => { setDeleteError(""); setDeleteTarget(r) }}>删除空档案</button> }] : []),
          ]}
        />
        <div className="px-2"><Pager page={req.data?.page} pageSize={req.data?.page_size ?? query.page_size} total={req.data?.total} onPage={setPage} onPageSize={(page_size) => setQuery({ page_size })} /></div>
      </div>
      )}
      <ConfirmDialog open={!!deleteTarget} title="删除空档案" danger busy={deleting} confirmText="确认删除"
        onClose={() => { if (!deleting) setDeleteTarget(null) }} onConfirm={remove}
        message={<><span className="block mb-2">{deleteTarget?.real_name}（{deleteTarget?.student_no}）</span>
          <span className="block">仅删除没有材料、日期及办理记录的空档案，学生登录账号将保留。如需删除账号，请再到用户管理操作。</span>
          {deleteError && <span role="alert" className="block mt-3 text-error">{deleteError}</span>}</>} />
      <Modal open={open || !!studentAccount} title={studentAccount ? "为已有账号建档" : "新建发展档案"} onClose={close} footer={
        password ? <button type="button" className="btn btn-primary btn-sm" onClick={close}>知道了</button> : (
          <>
            <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={close}>取消</button>
            <button type="button" className="btn btn-primary btn-sm" disabled={saving || orgs.loading || !!orgs.error || !branches.length} onClick={save}>{saving ? "创建中…" : studentAccount ? "建立档案" : "创建"}</button>
          </>
        )
      }>
        {password ? (
          <div className="alert">已创建学生账号，初始密码仅显示一次：<span className="mono font-medium">{password}</span></div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {orgs.error && <div className="sm:col-span-2"><ErrorState error={orgs.error} onRetry={() => orgs.reload().catch(() => {})} /></div>}
            {studentAccount ? <div className="space-y-1 rounded bg-base-200 p-3 text-sm sm:col-span-2">
              <p>{studentAccount.name} · 登录账号 <strong className="[overflow-wrap:anywhere]">{studentAccount.username}</strong></p>
              <p className="text-xs text-base-content/65">档案将与此账号关联，学生可以继续用原账号登录。</p>
            </div> : canLinkAccount && <p className="text-sm text-base-content/65 sm:col-span-2">学生已有登录账号时，请从<Link to="/admin/users" className="link mx-1">用户管理</Link>选择「为此账号建档」。</p>}
            {!studentAccount && <input className="input input-bordered input-sm" placeholder="姓名" value={form.real_name} onChange={(e) => set("real_name", e.target.value)} />}
            <label className="space-y-1 text-xs">学号<input className="input input-bordered input-sm w-full" placeholder="学号" value={form.student_no} onChange={(e) => set("student_no", e.target.value)} />{studentAccount && <span className="block text-base-content/65">填写实际学号。学生仍用上方账号登录。</span>}</label>
            {!studentAccount && <select className="select select-bordered select-sm" value={form.gender} onChange={(e) => set("gender", e.target.value)}>
              <option>男</option><option>女</option>
            </select>}
            <select aria-label="所属支部" className="select select-bordered select-sm" value={selectedBranch} disabled={saving || orgs.loading} onChange={(e) => set("branch_id", e.target.value)}>
              <option value="">{orgs.loading ? "正在加载支部…" : "选择所属支部"}</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <select className="select select-bordered select-sm" value={form.batch_id} onChange={(e) => set("batch_id", e.target.value)}>
              <option value="">不指定批次</option>
              {(batches.data?.items || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <select className="select select-bordered select-sm" value={form.current_stage} onChange={(e) => set("current_stage", e.target.value)}>
              {(meta.stages || []).map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
            </select>
            <input className="input input-bordered input-sm" placeholder="专业" value={form.major} onChange={(e) => set("major", e.target.value)} />
            <input className="input input-bordered input-sm" placeholder="班级" value={form.class_name} onChange={(e) => set("class_name", e.target.value)} />
            <input aria-label="民族" className="input input-bordered input-sm" placeholder="民族" value={form.ethnicity || ""} onChange={(e) => set("ethnicity", e.target.value)} />
            <label className="text-xs">出生日期<input aria-label="出生日期" type="date" className="input input-bordered input-sm w-full" value={form.birth_date || ""} onChange={(e) => set("birth_date", e.target.value)} /></label>
            <input aria-label="籍贯" className="input input-bordered input-sm" placeholder="籍贯" value={form.native_place || ""} onChange={(e) => set("native_place", e.target.value)} />
            {studentAccount && !orgs.loading && !orgs.error && !branches.length && <p className="text-xs text-error sm:col-span-2" role="alert">此账号没有可办理建档的支部，请返回用户管理核对学生授权。</p>}
            {saveError && <p className="text-xs text-error sm:col-span-2" role="alert">{saveError}</p>}
          </div>
        )}
      </Modal>
    </div>
  )
}
