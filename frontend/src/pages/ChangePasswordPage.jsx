import PasswordChangeForm from "../components/common/PasswordChangeForm"

export default function ChangePasswordPage() {
  return <div className="flex min-h-screen items-center justify-center bg-base-200 px-4">
    <PasswordChangeForm className="surface-card w-full max-w-md space-y-4 p-6">
      <h1 className="text-lg font-semibold">修改密码</h1>
      <p className="text-sm text-base-content/60">首次登录或密码被重置后，需要先设置新密码才能继续使用。</p>
    </PasswordChangeForm>
  </div>
}
