import { useEffect, useRef, useState } from "react"
import { Link, Navigate, useLocation } from "react-router-dom"
import { useAuth } from "../context/AuthContext"
import { ErrorState, Loading } from "../components/common/States"

export default function SignOutPage() {
  const { logout } = useAuth()
  const { state } = useLocation()
  const returnTo = state?.returnTo
  const started = useRef(false)
  const [error, setError] = useState(null)
  const signOut = async () => {
    setError(null)
    try { await logout() }
    catch (error) { setError(error) }
  }
  useEffect(() => {
    if (!returnTo || started.current) return
    started.current = true
    signOut()
  }, [returnTo])
  if (!returnTo) return <Navigate to="/" replace />
  if (error) return <main className="mx-auto max-w-md space-y-3 p-6">
    <ErrorState title="退出登录失败" error={error} onRetry={signOut} />
    <Link className="btn btn-outline btn-sm" to={returnTo} replace>返回工作台</Link>
  </main>
  return <Loading label="正在退出登录" />
}
