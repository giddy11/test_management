import type { PaginationMeta } from "@/types/api.types"
import type { User } from "@/types/auth.types"

export type ManageableRole = "admin" | "user"

export interface CreateUserPayload {
  firstName: string
  lastName: string
  email: string
  password: string
  /**
   * The legacy users.role column, derived from whether the assigned roles
   * include the organisation administrator. Kept for one release while that
   * column still exists; user_roles is the source of truth.
   */
  role: ManageableRole
  /** Roles to grant the new account — the real access decision. */
  roleIds?: string[]
  /** WhatsApp number (E.164), if the admin knows it. */
  phoneNumber?: string
}

export interface UpdateUserPayload {
  firstName?: string
  lastName?: string
  role?: ManageableRole
  phoneNumber?: string
}

export interface FetchUsersParams {
  page?: number
  limit?: number
  search?: string
}

// An account from any organisation, as listed by the broadcast audience picker.
export interface DirectoryUser {
  id: string
  firstName: string
  lastName: string
  name: string
  email: string
  companyName: string | null
}

export interface FetchUserDirectoryParams {
  search?: string
  /** Comma-separated user ids — resolves names for chosen recipients. */
  ids?: string
  limit?: number
}

export interface PaginatedUsers {
  data: User[]
  meta: PaginationMeta
}
