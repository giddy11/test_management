import { useEffect, useState } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"
import { Crown, Search, X } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { FormField } from "@/components/shared/FormField"
import { useCreateProject, useUpdateProject, useProject } from "@/hooks/useProjects"
import { useUsers } from "@/hooks/useUsers"
import { useAuth } from "@/contexts/AuthContext"
import { cn } from "@/lib/utils"
import { UserRole } from "@/types/auth.types"
import { projectSchema, type ProjectForm } from "@/lib/validation"
import { ApiError } from "@/transport/http"
import type { Project, ProjectMemberRole } from "@/types/project.types"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: Project | null
}

export function ProjectFormDialog({ open, onOpenChange, editing }: Props) {
  const { user } = useAuth()
  const create = useCreateProject()
  const update = useUpdateProject()
  const isEdit = Boolean(editing)
  // The projects list doesn't include members — fetch the detail when editing.
  const { data: detail } = useProject(open && editing ? editing.id : "")
  const { data: usersData } = useUsers({ limit: 100 })
  // Admins already see every project; membership (and its roles) is for regular users.
  const candidates = (usersData?.data ?? []).filter(
    (u) => u.role === UserRole.USER && u.id !== user?.id
  )

  // userId -> project role for everyone currently picked as a member
  const [members, setMembers] = useState<Map<string, ProjectMemberRole>>(new Map())
  const [search, setSearch] = useState("")

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ProjectForm>({ resolver: zodResolver(projectSchema) })

  useEffect(() => {
    if (open) {
      reset({
        name: editing?.name ?? "",
        description: editing?.description ?? "",
      })
      setSearch("")
      setMembers(new Map())
    }
  }, [open, editing, reset])

  // Seed the member picker once the edited project's detail (with members) arrives.
  useEffect(() => {
    if (open && isEdit && detail?.members) {
      setMembers(new Map(detail.members.map((m) => [m.id, m.role])))
    }
  }, [open, isEdit, detail])

  const toggleMember = (id: string) =>
    setMembers((prev) => {
      const next = new Map(prev)
      if (next.has(id)) next.delete(id)
      else next.set(id, "member")
      return next
    })

  const setRole = (id: string, role: ProjectMemberRole) =>
    setMembers((prev) => new Map(prev).set(id, role))

  // People already on the project list first. Goes by the saved members, not the
  // ticks, so a row never jumps away from under the pointer.
  const saved = new Set(isEdit ? detail?.members?.map((m) => m.id) : [])
  const filtered = candidates
    .filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(saved.has(b.id)) - Number(saved.has(a.id)))

  const onSubmit = (values: ProjectForm) => {
    const memberList = [...members].map(([userId, role]) => ({ userId, role }))
    const payload = {
      name: values.name,
      description: values.description || undefined,
      // Always sent on edit so removals apply; on create only when someone is picked.
      ...(isEdit || memberList.length > 0 ? { members: memberList } : {}),
    }
    const onError = (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : "Something went wrong")

    if (isEdit && editing) {
      update.mutate(
        { id: editing.id, payload },
        {
          onError,
          onSuccess: () => {
            toast.success("Project updated")
            onOpenChange(false)
          },
        }
      )
    } else {
      create.mutate(payload, {
        onError,
        onSuccess: () => {
          toast.success("Project created")
          onOpenChange(false)
        },
      })
    }
  }

  const pending = create.isPending || update.isPending

  // Header and buttons stay put; the member list takes the room left over and is
  // what scrolls. On a very short screen the middle scrolls as a whole.
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(44rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b px-6 py-4">
          <DialogTitle>{isEdit ? "Edit project" : "New project"}</DialogTitle>
          <DialogDescription>
            {isEdit ? "Update this project's details." : "Create a project to organise test suites."}
          </DialogDescription>
        </DialogHeader>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit(onSubmit)}>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4" data-cy="project-form-body">
            <div className="grid shrink-0 items-start gap-4 sm:grid-cols-2">
              <FormField id="name" label="Name" data-cy="project-name" error={errors.name?.message} {...register("name")} />
              <FormField id="description" label="Description (optional)" data-cy="project-description" {...register("description")} />
            </div>

            <fieldset className="flex min-h-64 flex-1 flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <legend className="float-left text-sm font-medium">Members</legend>
                {members.size > 0 && (
                  <span className="text-xs text-muted-foreground" data-cy="project-member-count">
                    {members.size} selected ·{" "}
                    <button type="button" className="underline hover:text-foreground" onClick={() => setMembers(new Map())}>
                      Clear
                    </button>
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Members get this project's notifications and see the work assigned to them.
                A <span className="font-medium">team lead</span> sees every suite in the project.
              </p>

              {members.size > 0 && (
                <div className="flex max-h-16 shrink-0 flex-wrap gap-1 overflow-y-auto">
                  {[...members].map(([id, role]) => {
                    const u = candidates.find((c) => c.id === id) ?? detail?.members?.find((m) => m.id === id)
                    if (!u) return null
                    return (
                      <Badge key={id} variant="secondary" className="gap-1 text-xs">
                        {role === "team_lead" && <Crown className="size-3 text-amber-500" />}
                        {u.name}
                        <button
                          type="button"
                          aria-label={`Remove ${u.name}`}
                          className="pointer-events-auto rounded-full hover:text-destructive"
                          onClick={() => toggleMember(id)}
                        >
                          <X className="size-3" />
                        </button>
                      </Badge>
                    )
                  })}
                </div>
              )}

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search by name or email…"
                  aria-label="Search users"
                  data-cy="project-member-search"
                  className="pl-9"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  // Enter here is a search, not "create the project".
                  onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                />
              </div>

              {/* "relative" matters: each checkbox adds a hidden, absolutely placed
                  input, which would otherwise stretch the dialog with blank space. */}
              <div className="relative min-h-32 flex-1 space-y-0.5 overflow-y-auto rounded-md border p-1" data-cy="project-member-list">
                {filtered.length === 0 && (
                  <p className="py-4 text-center text-sm text-muted-foreground">No users found.</p>
                )}
                {filtered.map((u) => {
                  const initials = `${u.firstName?.[0] ?? ""}${u.lastName?.[0] ?? ""}`.toUpperCase()
                  const selected = members.has(u.id)
                  const role = members.get(u.id)
                  return (
                    <div
                      key={u.id}
                      data-cy="project-member-row"
                      className={cn("flex items-center gap-2 rounded-md pr-2 hover:bg-accent", selected && "bg-accent/60")}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-2 py-1.5">
                        <Checkbox checked={selected} onCheckedChange={() => toggleMember(u.id)} />
                        <Avatar className="size-7">
                          <AvatarFallback className="text-xs">{initials || "U"}</AvatarFallback>
                        </Avatar>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{u.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">{u.email}</span>
                        </span>
                      </label>
                      {selected && (
                        <div className="grid shrink-0 grid-cols-2 gap-0.5 rounded-md bg-muted p-0.5">
                          {(
                            [
                              { value: "member", label: "Member" },
                              { value: "team_lead", label: "Lead" },
                            ] as const
                          ).map((r) => (
                            <button
                              key={r.value}
                              type="button"
                              aria-pressed={role === r.value}
                              onClick={() => setRole(u.id, r.value)}
                              className={cn(
                                "rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
                                role === r.value ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {r.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </fieldset>
          </div>

          <DialogFooter className="border-t px-6 py-3">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending} data-tour="create-project-submit-btn" data-cy="project-submit">
              {pending ? "Saving…" : isEdit ? "Save changes" : "Create project"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
