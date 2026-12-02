// components/access/ReporterStatusSettingCard.tsx — on the Roles & access tab:
// whether whoever reported a bug or submitted a feature request may change its
// status without leading the project. Saving needs role.manage; anyone who can
// see the tab sees the current choice.
import { toast } from "sonner"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/contexts/AuthContext"
import { useAccessSettings, useSaveAccessSettings } from "@/hooks/useAccess"
import { ApiError } from "@/transport/http"

export function ReporterStatusSettingCard() {
  const { can } = useAuth()
  const canManage = can("role.manage")
  const { data, isLoading, isError } = useAccessSettings()
  const save = useSaveAccessSettings()

  const change = (reportersChangeStatus: boolean) =>
    save.mutate(
      { reportersChangeStatus },
      {
        onSuccess: () =>
          toast.success(
            reportersChangeStatus
              ? "Reporters can now change the status of what they reported"
              : "Only team leads and administrators can change status now"
          ),
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save the setting"),
      }
    )

  return (
    <Card data-cy="reporter-status-setting">
      <CardHeader>
        <CardTitle className="text-base">Reporters and status</CardTitle>
        <CardDescription>
          Whether the person who reported a bug or submitted a feature request can change its status (for
          example, close it once they&apos;re happy with the fix) without leading the project. Severity,
          priority, the assignee and the team&apos;s response always stay with team leads and administrators.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {isLoading ? (
          <Skeleton className="h-5 w-72" />
        ) : isError || !data ? (
          <p className="text-sm text-destructive">Couldn&apos;t load the current setting.</p>
        ) : (
          <label className={`flex items-center gap-2 ${canManage ? "cursor-pointer" : ""}`}>
            <Checkbox
              checked={data.reportersChangeStatus}
              disabled={!canManage || save.isPending}
              onCheckedChange={(v) => change(v === true)}
              data-cy="reporter-status-toggle"
            />
            <span className="text-sm">Let reporters change the status of what they reported</span>
          </label>
        )}
        {!canManage && (
          <p className="text-xs text-muted-foreground">Only administrators who can manage roles can change this.</p>
        )}
      </CardContent>
    </Card>
  )
}
