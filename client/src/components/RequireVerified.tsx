// components/RequireVerified.tsx — blocks the app until the email is verified.
import { Navigate, Outlet, useLocation } from "react-router-dom"
import { useAuth } from "@/contexts/AuthContext"

export function RequireVerified() {
  const { user } = useAuth()
  const location = useLocation()
  if (user && !user.isEmailVerified) {
    // `from` is where they carry on to once the email is verified.
    return <Navigate to="/verify-email" replace state={{ from: location }} />
  }
  return <Outlet />
}
