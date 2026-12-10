// components/RequirePhone.tsx — blocks the app until the person has a WhatsApp number.
//
// Teammates reach each other on WhatsApp from a bug, feature request or ticket,
// so everyone needs a number on their profile. Accounts that predate the rule
// (and Google or admin-created ones, which never ask for one) are stopped here
// on their next visit and asked for it.
import { Navigate, Outlet, useLocation } from "react-router-dom"
import { useAuth } from "@/contexts/AuthContext"

export function RequirePhone() {
  // The real account, not the previewed role: previewing doesn't change whose number this is.
  const { realUser } = useAuth()
  const location = useLocation()
  if (realUser && !realUser.phoneNumber) {
    // `from` is where they carry on to once the number is saved.
    return <Navigate to="/add-phone" replace state={{ from: location }} />
  }
  return <Outlet />
}
