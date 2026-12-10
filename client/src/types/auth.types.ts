// types/auth.types.ts
import type { AssignedRole } from "@/types/access.types"

export const UserRole = {
  SUPERADMIN: "superadmin",
  ADMIN: "admin",
  USER: "user",
  // External IT supporter at a client company — only sees the support portal.
  IT_SUPPORT: "it_support",
} as const

export type UserRole = (typeof UserRole)[keyof typeof UserRole]

export type NotificationCategory =
  | "testing"
  | "projects"
  | "bugs"
  | "featureRequests"
  | "feedback"
  | "mentions"
  | "supportQueue"
  | "serviceDeskApprovals"
  | "serviceDeskUpdates"
  | "serviceDeskQueue"
  | "sla"
  | "supportChat"
  | "liveChat"

export type NotificationChannel = "inApp" | "email"

export type NotificationPreferences = Partial<
  Record<NotificationCategory, Partial<Record<NotificationChannel, boolean>>>
>

export interface User {
  id: string
  firstName: string
  lastName: string
  name: string
  companyName: string | null
  email: string
  isEmailVerified: boolean
  onboardingCompleted: boolean
  notificationSoundEnabled: boolean
  // Opt-outs only: a missing category or channel means it's on.
  notificationPreferences?: NotificationPreferences
  role: UserRole
  // Roles & access. `permissions` is the flattened union of every role the
  // user holds, resolved server-side on every request. FOR USABILITY ONLY —
  // the API re-checks each one.
  roles?: AssignedRole[]
  permissions?: string[]
  // Set only on it_support accounts — the client company they belong to.
  clientCompanyId?: string | null
  // Set only on it_support accounts — can assign queue items to teammates.
  isSupportLead?: boolean
  isOrgOwner?: boolean
  provider: string
  avatarUrl: string | null
  // International format (e.g. "+2348012345678"). When this user is their
  // organisation's admin, their team's "Contact support" widget messages it.
  phoneNumber: string | null
  address: string | null
  city: string | null
  state: string | null
  country: string | null
  createdAt: string
  lastSeenAt: string | null
}

export interface AuthTokens {
  accessToken: string
  refreshToken: string
  expiresIn: number
}

export interface AuthResult {
  user: User
  tokens: AuthTokens
}

export interface RegisterPayload {
  firstName: string
  lastName: string
  companyName: string
  email: string
  password: string
  /** WhatsApp number in international format (E.164) — compulsory. */
  phoneNumber: string
  address?: string
  city?: string
  state?: string
  country?: string
  /** The plan picked on the pricing page: Free, or a 14-day trial of a paid plan. */
  plan?: "free" | "standard" | "enterprise"
}

export interface LoginPayload {
  email: string
  password: string
}

export interface UpdateProfilePayload {
  firstName?: string
  lastName?: string
  email?: string
  // Shown at the top of the sidebar (see AppSidebar.tsx).
  companyName?: string
  phoneNumber?: string | null
  address?: string | null
  city?: string | null
  state?: string | null
  country?: string | null
}

export interface ChangePasswordPayload {
  currentPassword: string
  newPassword: string
}
