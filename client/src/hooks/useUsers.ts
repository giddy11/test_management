// hooks/useUsers.ts — React Query bridge for company user management.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { UserEndpoints } from "@/endpoints/user.endpoints"
import { ApiError } from "@/transport/http"
import type {
  CreateUserPayload,
  FetchUserDirectoryParams,
  FetchUsersParams,
  UpdateUserPayload,
} from "@/types/user.types"

const USERS_KEY = "users"

export function useUsers(params: FetchUsersParams) {
  return useQuery({
    queryKey: [USERS_KEY, params],
    queryFn: async () => {
      const res = await UserEndpoints.fetchAll(params)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return { data: res.data ?? [], meta: res.meta }
    },
  })
}

export function useUserDirectory(params: FetchUserDirectoryParams, enabled = true) {
  return useQuery({
    queryKey: [USERS_KEY, "directory", params],
    queryFn: async () => {
      const res = await UserEndpoints.fetchDirectory(params)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      const data = res.data ?? []
      return { data, total: res.meta?.total ?? data.length }
    },
    enabled,
    // Keeps the current rows on screen while the next search loads.
    placeholderData: keepPreviousData,
  })
}

// id → display name for already-chosen recipients, whichever organisation
// they belong to.
export function useRecipientNames(ids: string[]) {
  const unique = Array.from(new Set(ids)).sort().slice(0, 200)
  const { data } = useUserDirectory({ ids: unique.join(","), limit: 200 }, unique.length > 0)
  return new Map((data?.data ?? []).map((u) => [u.id, u.name]))
}

export function useCreateUser() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateUserPayload) => {
      const res = await UserEndpoints.create(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [USERS_KEY] }),
  })
}

export function useUpdateUser() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: UpdateUserPayload }) => {
      const res = await UserEndpoints.update(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => {
      // The row edited may be the signed-in person's own.
      qc.invalidateQueries({ queryKey: ["auth", "me"] })
      return qc.invalidateQueries({ queryKey: [USERS_KEY] })
    },
  })
}

export function useDeactivateUser() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await UserEndpoints.remove(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [USERS_KEY] }),
  })
}

export function useResendUserVerification() {
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await UserEndpoints.resendVerification(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res
    },
  })
}
