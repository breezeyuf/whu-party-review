import PasswordChangeForm from "../components/common/PasswordChangeForm"
import PageHeader from "../components/layout/PageHeader"
import { useAuth } from "../context/AuthContext"
import { roleName } from "../utils/format"
import { useMeta } from "../context/MetaContext"
import { activeOrganization } from "../utils/identity"

export default function ProfilePage() {
  const { user, activeRole } = useAuth()
  const meta = useMeta()
  return (
    <div>
      <PageHeader title="个人中心" />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="surface-card p-4 text-sm">
          <h2 className="mb-3 font-medium">账号信息</h2>
          <dl className="grid grid-cols-[6rem_1fr] gap-y-2">
            <dt className="text-base-content/50">姓名</dt><dd>{user?.real_name}</dd>
            <dt className="text-base-content/50">账号</dt><dd className="mono">{user?.username}</dd>
            <dt className="text-base-content/50">当前组织</dt><dd>{activeOrganization(user)}</dd>
            <dt className="text-base-content/50">当前身份</dt>
            <dd>{roleName(meta, activeRole?.role) || "—"}</dd>
          </dl>
        </section>
        {user?.auth_mode !== "sso" && <PasswordChangeForm className="surface-card space-y-3 p-4">
          <h2 className="font-medium">修改密码</h2>
        </PasswordChangeForm>}
      </div>
    </div>
  )
}
