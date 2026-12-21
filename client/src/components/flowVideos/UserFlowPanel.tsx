import { useState, type ReactNode } from "react"
import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { ChevronDown, ClipboardList, Copy, Loader2, Pencil, RefreshCw, Sparkles, Trash2, TriangleAlert } from "lucide-react"
import { copyText } from "@/components/browserLog/actions"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useAiStatus } from "@/hooks/useAi"
import {
  useCreateGuideFromUserFlow,
  useFlowVideoShots,
  useFlowVideoUserFlow,
  useGenerateUserFlow,
  useRemoveUserFlow,
  useUpdateUserFlow,
} from "@/hooks/useFlowVideos"
import { copyRich } from "@/lib/clipboard"
import { markedPictures, shotsByStep } from "@/lib/shots"
import { timeAgo } from "@/lib/timeAgo"
import { userFlowHtml, userFlowMarkdown, userFlowText } from "@/lib/userFlow"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import type { FlowVideo } from "@/types/flowVideo.types"
import { UserFlowBody } from "./UserFlowBody"
import { UserFlowEditor } from "./UserFlowEditor"

const NOT_SET_UP = "AI isn't set up for you. An admin can add a key in Settings → AI."
const failure = (e: unknown) => (e instanceof Error ? e.message : "The AI couldn't write the user flow. Try again.")

// "Generate user flow", in the transcript, for a video that has none yet. The AI
// reads the transcript (what was said while recording), cleans it up and writes
// the steps, which are saved on the video for everyone on the project.
export function GenerateUserFlow({ video }: { video: FlowVideo }) {
  const status = useAiStatus("flow_video_guide")
  const generate = useGenerateUserFlow(video.projectId)
  const [error, setError] = useState("")
  const unavailable = Boolean(status.data && !status.data.available)

  const run = () => {
    setError("")
    generate.mutate(video.id, { onError: (e) => setError(failure(e)) })
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2" data-cy="flow-video-user-flow-generate-row">
      <Button type="button" size="sm" onClick={run} disabled={generate.isPending || unavailable} data-cy="flow-video-user-flow-generate">
        {generate.isPending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
        {generate.isPending ? "Writing the user flow…" : "Generate user flow"}
      </Button>
      <span className="min-w-0 flex-1 text-xs text-muted-foreground">
        {unavailable
          ? NOT_SET_UP
          : generate.isPending
            ? "This can take up to a minute."
            : video.shotCount
              ? "AI turns what was said, and what was clicked, into short, ordered steps. The transcript and the names of the clicks are sent to your AI provider (not the screenshots)."
              : "AI turns what was said into short, ordered steps. The transcript is sent to your AI provider."}
      </span>
      {error && (
        <p role="alert" className="w-full text-xs text-destructive" data-cy="flow-video-user-flow-error">
          {error}
        </p>
      )}
    </div>
  )
}

type Asking = "remove" | "regenerate" | "guide" | null

// The user flow the AI wrote from the transcript: the steps, in order, in plain
// words, in a box that scrolls on its own so the page doesn't grow with it. A step with
// a time can be pressed to jump there (`onSeek`), and the step being shown now
// (`current`, the player's time) is marked and kept in view. `canChange`: whether
// this person may edit it, write it again or remove it. Anyone who can see it may copy
// it or make a testing guide from it, when they decide to. `heading` replaces the
// title (the switcher between the flow and the transcript).
export function UserFlowPanel({
  video,
  canChange,
  current = 0,
  onSeek,
  heading,
  className,
}: {
  video: FlowVideo
  canChange: boolean
  current?: number
  onSeek?: (seconds: number) => void
  heading?: ReactNode
  className?: string
}) {
  const navigate = useNavigate()
  const { data: flow, isLoading } = useFlowVideoUserFlow(video.id, Boolean(video.hasUserFlow))
  // The click screenshots, when the video has them: shown small under the step they belong to.
  const { data: shots } = useFlowVideoShots(video.id, Boolean(video.shotCount && video.hasUserFlow))
  const status = useAiStatus("flow_video_guide", canChange)
  const generate = useGenerateUserFlow(video.projectId)
  const update = useUpdateUserFlow(video.projectId)
  const remove = useRemoveUserFlow(video.projectId)
  const makeGuide = useCreateGuideFromUserFlow(video.projectId)
  const [error, setError] = useState("")
  const [saveError, setSaveError] = useState("")
  const [editing, setEditing] = useState(false)
  const [asking, setAsking] = useState<Asking>(null)

  if (!video.hasUserFlow) return null
  if (isLoading) {
    return <p className={cn("rounded-xl border px-3 py-2 text-sm text-muted-foreground", className)}>Loading the user flow…</p>
  }
  if (!flow) return null

  const unavailable = Boolean(status.data && !status.data.available)

  const rewrite = () => {
    setError("")
    setAsking(null)
    setEditing(false)
    generate.mutate(video.id, { onError: (e) => setError(failure(e)) })
  }

  // With click screenshots the copy carries them too, each under its step with the click
  // ringed (they are loaded first, so the copy is handed over as a promise).
  const copyFormatted = async () => {
    const withPictures = Boolean(shots?.length)
    const html =
      withPictures && shots
        ? markedPictures(shots).then((pictures) => {
            const byStep = shotsByStep(flow.steps, shots)
            return userFlowHtml(flow, video.title, (i) => (byStep[i] ?? []).map((n) => ({ src: pictures.get(shots[n]!.id) ?? shots[n]!.url, alt: shots[n]!.label })))
          })
        : userFlowHtml(flow, video.title)
    const ok = await copyRich(html, userFlowText(flow, video.title))
    if (ok) toast.success(withPictures ? "User flow copied, with its pictures" : "User flow copied")
    else toast.error("Couldn't copy: the browser blocked the clipboard")
  }

  const createGuide = () =>
    makeGuide.mutate(video.id, {
      onSuccess: (guide) => {
        setAsking(null)
        toast.success("Draft testing guide created", {
          description: "Testers can't see it until someone publishes it.",
          duration: 10000,
          action: { label: "Open it", onClick: () => navigate(`/projects/${guide.projectId}/guides/${guide.id}`) },
        })
      },
      onError: (e) => {
        setAsking(null)
        toast.error(e instanceof ApiError ? e.message : "Couldn't create the testing guide")
      },
    })

  return (
    <section className={cn("rounded-xl border", className)} aria-label="User flow" data-cy="flow-video-user-flow">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5">
        {/* While editing, the switcher gives way to a plain title: leaving for the transcript would throw the edits away. */}
        {(!editing && heading) || (
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            {editing ? <Pencil className="size-4 text-primary" /> : <Sparkles className="size-4 text-primary" />} {editing ? "Editing the user flow" : "User flow"}
          </h3>
        )}
        {!editing && (
          <div className="flex items-center gap-0.5">
            <div className="flex items-center">
              <Button type="button" variant="ghost" size="sm" className="rounded-r-none" onClick={() => void copyFormatted()} title="Copy it formatted, to paste into a document" data-cy="flow-video-user-flow-copy">
                <Copy className="size-4" /> Copy
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="w-7 rounded-l-none px-0" aria-label="More ways to copy" data-cy="flow-video-user-flow-copy-more">
                    <ChevronDown className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => copyText(userFlowMarkdown(flow, video.title), "Markdown")} data-cy="flow-video-user-flow-copy-markdown">
                    Copy as Markdown
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {canChange && (
              <>
                <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(true)} disabled={generate.isPending} data-cy="flow-video-user-flow-edit">
                  <Pencil className="size-4" /> Edit
                </Button>
                <Button
                  type="button"
                  variant={flow.stale ? "outline" : "ghost"}
                  size="sm"
                  onClick={() => (flow.edited ? setAsking("regenerate") : rewrite())}
                  disabled={generate.isPending || unavailable}
                  title={unavailable ? NOT_SET_UP : "Write it again from the transcript"}
                  data-cy="flow-video-user-flow-regenerate"
                >
                  {generate.isPending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                  {generate.isPending ? "Writing…" : "Regenerate"}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setAsking("remove")} aria-label="Remove the user flow" data-cy="flow-video-user-flow-remove">
                  <Trash2 className="size-4" />
                </Button>
              </>
            )}
          </div>
        )}
      </header>

      {/* Notices stay above the scrolling steps so they can't scroll out of sight. */}
      {((flow.stale && !editing) || error) && (
        <div className="space-y-2 px-3 pt-3">
          {flow.stale && !editing && (
            <p className="flex items-start gap-2 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-300" data-cy="flow-video-user-flow-stale">
              <TriangleAlert className="mt-px size-3.5 shrink-0" />
              The transcript changed after this was written.{canChange ? " Regenerate it to bring it up to date." : ""}
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs text-destructive" data-cy="flow-video-user-flow-error">
              {error}
            </p>
          )}
        </div>
      )}

      {/* The steps scroll in a box of their own; a form being filled in is not capped (Save would hide below a nested scroll). */}
      <div data-scroll-box className={cn("space-y-3 p-3", !editing && "max-h-[min(28rem,55dvh)] overflow-y-auto")}>
        {editing ? (
          <UserFlowEditor
            flow={flow}
            durationSeconds={video.durationSeconds}
            saving={update.isPending}
            serverError={saveError}
            onCancel={() => {
              setSaveError("")
              setEditing(false)
            }}
            onSave={(payload) => {
              setSaveError("")
              update.mutate(
                { id: video.id, payload },
                {
                  onSuccess: () => {
                    setEditing(false)
                    toast.success("User flow saved")
                  },
                  onError: (e) => setSaveError(e instanceof Error ? e.message : "Couldn't save the user flow"),
                }
              )
            }}
          />
        ) : (
          <>
            <UserFlowBody flow={flow} current={current} onSeek={onSeek} shots={shots} />
            <p className="text-xs text-muted-foreground">
              Written by AI {timeAgo(flow.generatedAt)} from the transcript{flow.edited && flow.editedAt ? `, edited ${timeAgo(flow.editedAt)}` : ""}. Check it against the video.
            </p>
          </>
        )}
      </div>

      {!editing && (
        <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2" data-cy="flow-video-user-flow-guide-row">
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">Want testers to follow this and tick it off? Make it a testing guide. It's your call.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setAsking("guide")} disabled={makeGuide.isPending} data-cy="flow-video-user-flow-make-guide">
            {makeGuide.isPending ? <Loader2 className="size-4 animate-spin" /> : <ClipboardList className="size-4" />} Create testing guide…
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={asking === "guide"}
        onOpenChange={(open) => !open && setAsking(null)}
        title="Create a testing guide?"
        description={`A draft guide with these ${flow.steps.length} steps is added to this project's Testing Guides. Testers can't see it until someone publishes it, and this user flow stays as it is.`}
        confirmLabel="Create draft guide"
        confirmVariant="default"
        loading={makeGuide.isPending}
        onConfirm={createGuide}
      />
      <ConfirmDialog
        open={asking === "regenerate"}
        onOpenChange={(open) => !open && setAsking(null)}
        title="Write it again?"
        description="This user flow was edited by hand. Writing it again from the transcript replaces those edits."
        confirmLabel="Replace my edits"
        confirmVariant="default"
        onConfirm={rewrite}
      />
      <ConfirmDialog
        open={asking === "remove"}
        onOpenChange={(open) => !open && setAsking(null)}
        title="Remove this user flow?"
        description="The steps are deleted for everyone on the project. The video and its transcript stay, and you can generate it again."
        confirmLabel="Remove"
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(video.id, {
            onSuccess: () => {
              toast.success("User flow removed")
              setAsking(null)
            },
            onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't remove the user flow"),
          })
        }
      />
    </section>
  )
}
