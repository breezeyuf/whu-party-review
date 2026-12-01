import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { authConfig } from "../api/auth"
import { useAuth } from "../context/AuthContext"
import { loginDestination } from "../utils/identity"
import { pendingWorkflowRecovery, resumeWorkflow } from "../utils/workflowRecovery"
import { whenIdle } from "../utils/lazyLoad"
import { preloadShell } from "../components/layout/lazyShell"
import universityEmblem from "../assets/wuhan-university-emblem.png"

export default function LoginPage() {
  const { login, user, ready, needsIdentitySelection } = useAuth()
  const navigate = useNavigate()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState(null)
  const redirected = useRef(false)
  const recovery = pendingWorkflowRecovery()

  useEffect(() => {
    if (!ready || !user || redirected.current) return
    redirected.current = true
    navigate(resumeWorkflow(user, needsIdentitySelection) || loginDestination(user, needsIdentitySelection), { replace: true })
  }, [user, ready, needsIdentitySelection, navigate])

  useEffect(() => {
    authConfig().then(({ mode }) => setMode(mode)).catch(() => setError("无法获取登录配置，请刷新重试"))
  }, [])

  // 空闲时预取登录后的外壳，登录成功进入工作台时不再等待下载
  useEffect(() => whenIdle(preloadShell), [])

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError("")
    try {
      await login(username.trim(), password)
    } catch (err) {
      setError(err?.message || err?.response?.data?.message || "登录失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login-screen" aria-labelledby="login-title">
      <section className="login-card">
        <header className="login-card-heading">
          <div>
            <p>党员发展材料智能审核</p>
            <h1 id="login-title">登录工作台</h1>
          </div>
          <img className="login-emblem" src={universityEmblem} alt="武汉大学校徽" width="68" height="68" />
        </header>
        {mode === "sso" && <div className="space-y-4">
          <p className="text-sm">请使用学校统一身份认证登录。账号及身份由组织开通。</p>
          <a className="btn btn-primary w-full" href="/api/auth/sso/start" onClick={() => localStorage.removeItem("prw_role")}>学校统一身份认证</a>
        </div>}
        {!mode && <p role="status">{error || "正在加载登录方式…"}</p>}
        {mode === "demo" && recovery && <p role="status" className="mb-4 border-l-2 border-primary bg-base-200 px-3 py-2 text-sm">登录已过期。用原账号重新登录可返回办理页面。{recovery.writing ? "上次操作未完成，请核对保存状态后再提交。" : ""}</p>}
        {mode === "demo" && <form className="login-form" onSubmit={submit}>
          <label className="login-field">
            <span className="text-sm font-semibold">工号 / 学号</span>
            <input className="input input-bordered w-full" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
          </label>
          <label className="login-field">
            <span className="text-sm font-semibold">密码</span>
            <input type="password" className="input input-bordered w-full" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {error && <div role="alert" className="alert alert-error py-2 text-sm">{error}</div>}
          <button type="submit" className="btn btn-primary w-full" disabled={busy}>
            {busy && <span className="loading loading-spinner loading-xs" />}
            {busy ? "正在登录…" : "登录"}
          </button>
        </form>}
      </section>
    </main>
  )
}
