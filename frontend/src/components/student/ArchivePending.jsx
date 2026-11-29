import { useAuth } from "../../context/AuthContext"
import { activeOrganization } from "../../utils/identity"

export default function ArchivePending({ onRefresh, refreshing }) {
  const { user } = useAuth()
  const organization = activeOrganization(user)
  const contact = organization === "组织内部工作台" ? "所属支部负责档案的老师" : `${organization}负责档案的老师`

  return <section className="surface-card space-y-3 p-4 text-sm sm:p-5" aria-label="发展档案状态">
    <h2 className="text-base font-semibold">等待建立发展档案</h2>
    <p>你的登录账号已开通。建档后可查看当前阶段和材料清单。</p>
    <p>请联系{contact}{user?.username ? <>，并告知登录账号 <strong className="[overflow-wrap:anywhere]">{user.username}</strong></> : null}，请老师为这个账号建档。</p>
    {onRefresh && <button type="button" className="btn btn-outline btn-sm" disabled={refreshing} onClick={onRefresh}>
      {refreshing ? "正在检查…" : "刷新档案状态"}
    </button>}
  </section>
}
