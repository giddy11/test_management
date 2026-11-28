// components/ProtectedRoute.tsx — gates routes by auth state and permission.
//
// FOR USABILITY ONLY. A route that renders is not a route the user can get
// data from: every endpoint behind it re-checks on the server. This exists so
// people don't land on a page that would only show them errors.
import { useState } from "react"
import { Navigate, Outlet, useLocation } from "react-router-dom"
import { useAuth } from "@/contexts/AuthContext"
import { PageLoader } from "@/components/shared/PageLoader"
import { homePathFor } from "@/components/layout/nav"
import { canAny } from "@/lib/can"

interface ProtectedRouteProps {
  /** Any one of these permissions admits the user. Omitted = any signed-in user. */
  anyOf?: string[]
}

export function ProtectedRoute({ anyOf }: ProtectedRouteProps) {
  const { isLoading, isAuthenticated, permissions } = useAuth()
  const location = useLocation()
  // Losing a session this guard has seen is a sign-out, not a visit to a link:
  // the next person to sign in shouldn't be sent to the page it happened on.
  const [wasSignedIn, setWasSignedIn] = useState(isAuthenticated)
  if (isAuthenticated && !wasSignedIn) setWasSignedIn(true)

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <PageLoader />
      </div>
    )
  }

  if (!isAuthenticated) {
    // `from` is where useLogin sends them once they've signed in.
    return <Navigate to="/login" replace state={wasSignedIn ? null : { from: location }} />
  }

  // Bounce to whatever home this user does have — a supporter must never loop
  // back into /dashboard, which they can't open.
  if (anyOf && !canAny(permissions, anyOf)) {
    return <Navigate to={homePathFor(permissions)} replace />
  }

  return <Outlet />
}
