import { useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { changePassword } from "../../api/auth"
import { useAuth } from "../../context/AuthContext"
import { useToast } from "../../context/ToastContext"

export default function PasswordChangeForm({ children, className }) {
  const { logout } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [oldPassword, setOld] = useState("")
  const [password, setPassword] = useState("")
  const [again, setAgain] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const lock = useRef(false)

  const submit = async event => {
    event.preventDefault()
    if (lock.current) return
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setError("新密码至少 8 位，且同时包含字母和数字")
      return
    }
    if (password !== again) { setError("两次输入不一致"); return }
    if (password === oldPassword) { setError("新密码不能与旧密码相同"); return }
    lock.current = true
    setBusy(true)
    setError("")
    try {
      await changePassword(oldPassword, password)
      await logout({ sessionInvalidated: true })
      toast.success("密码已更新，请重新登录")
      navigate("/login", { replace: true })
    } catch (failure) {
      setError(failure.message || "修改失败")
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return <form className={className} onSubmit={submit}>
    {children}
    <fieldset className="space-y-3" disabled={busy}>
      <label className="form-control"><span className="label-text text-xs">当前密码</span>
        <input type="password" autoComplete="current-password" className="input input-bordered w-full" value={oldPassword} onChange={event => setOld(event.target.value)} required />
      </label>
      <label className="form-control"><span className="label-text text-xs">新密码</span>
        <input type="password" autoComplete="new-password" className="input input-bordered w-full" value={password} onChange={event => setPassword(event.target.value)} required />
      </label>
      <label className="form-control"><span className="label-text text-xs">确认新密码</span>
        <input type="password" autoComplete="new-password" className="input input-bordered w-full" value={again} onChange={event => setAgain(event.target.value)} required />
      </label>
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      <button className="btn btn-primary btn-sm" type="submit">{busy ? "正在保存…" : "保存并重新登录"}</button>
    </fieldset>
  </form>
}
