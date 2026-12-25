// Superadmin-only: publish "what's new" announcements. Company admins see
// each announcement once, in the WhatsNewDialog modal, on their next visit.
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Megaphone, Plus, Radio, Trash2, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { AudiencePicker, type BroadcastAudience } from "@/components/announcements/AudiencePicker"
import { RecentChanges } from "@/components/announcements/RecentChanges"
import {
  emptyDraft,
  fromSuggestion,
  hasText,
  isStarted,
  withAiUpdates,
  type DraftUpdate,
  type SetBy,
} from "@/components/announcements/draftUpdates"
import { AiAssistantPanel } from "@/components/ai/AiAssistantPanel"
import { AiDraftButton } from "@/components/ai/AiDraftButton"
import { AiFieldMark } from "@/components/ai/AiFieldMark"
import { marksFor } from "@/components/ai/assistantMarks"
import { useAuth } from "@/contexts/AuthContext"
import { wrapCall, ApiError } from "@/transport/http"
import { SiteBannerEndpoints } from "@/endpoints/siteBanner.endpoints"
import { useAiStatus, useAnnouncementDraft, useBannerDraft } from "@/hooks/useAi"
import { SITE_BANNER_KEY } from "@/hooks/useSiteBanner"
import { useRecipientNames } from "@/hooks/useUsers"
import { formatTokens, type AssistantDraftExtras, type FollowUpAnswer, type SuggestedUpdate } from "@/types/ai.types"
import type { SiteBanner } from "@/types/siteBanner.types"

// The labels beside what the AI wrote, and beside the choices it suggests.
const AI_MARKS = marksFor(["text", "duration", "audience"], ["duration", "audience"])

// How many recipients a label names before collapsing into "+N more" — also
// all the names that need looking up.
const NAMED_RECIPIENTS = 3

function recipientsLabel(ids: string[], usersById: Map<string, string>): string {
  if (ids.length === 0) return "0 people"
  const names = ids.slice(0, NAMED_RECIPIENTS).map((id) => usersById.get(id) ?? "Unknown user")
  if (ids.length <= NAMED_RECIPIENTS) return names.join(", ")
  return `${names.join(", ")} +${ids.length - NAMED_RECIPIENTS} more`
}

interface AppUpdate {
  id: string
  title: string
  body: string
  audience: BroadcastAudience
  recipientIds: string[] | null
  createdAt: string
}

function audienceLabel(u: AppUpdate, usersById: Map<string, string>): string {
  if (u.audience === "all") return "All users"
  if (u.audience === "custom") return recipientsLabel(u.recipientIds ?? [], usersById)
  return "All admins"
}

const EMPTY_BANNER: SiteBanner = { message: null, isActive: false, expiresAt: null }

const DURATION_OPTIONS = [
  { label: "15 minutes", minutes: 15 },
  { label: "30 minutes", minutes: 30 },
  { label: "1 hour", minutes: 60 },
  { label: "3 hours", minutes: 180 },
  { label: "6 hours", minutes: 360 },
  { label: "12 hours", minutes: 720 },
  { label: "1 day", minutes: 1440 },
  { label: "3 days", minutes: 4320 },
  { label: "7 days", minutes: 10080 },
]

function bannerAudienceLabel(banner: SiteBanner, usersById: Map<string, string>): string {
  if (!banner.audience || banner.audience === "all") return "All users"
  if (banner.audience === "custom") return recipientsLabel(banner.recipientIds ?? [], usersById)
  return "All admins"
}

interface Choice<T> {
  value: T
  by: SetBy
}

// The AI's suggestion for a field, unless the admin chose it themself or it's already that.
const suggest = <T,>(value: T) => (field: Choice<T>): Choice<T> =>
  field.by === "admin" || field.value === value ? field : { value, by: "ai" }

// What the AI wrote for the banner, and what was in the form before it did.
interface BannerAiDraft {
  original: { message: string; duration: Choice<number>; audience: Choice<BroadcastAudience> }
  // Every line it has written for those words; the last one went into the box.
  versions: string[]
  note: string
  model: string
  creditsCharged: number
}

// How many earlier versions the server takes (bannerDraftSchema).
const MAX_PASSED_OVER = 5

// "Friday 25 December 2026 at 14:05 (Africa/Lagos)", so the AI knows when "tonight" is.
const localTime = () =>
  `${new Date().toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" })} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`

function SiteBannerCard() {
  const qc = useQueryClient()
  const { can } = useAuth()
  const [message, setMessage] = useState("")
  const [duration, setDuration] = useState<Choice<number>>({ value: 60, by: "default" })
  const [audience, setAudience] = useState<Choice<BroadcastAudience>>({ value: "all", by: "default" })
  const [recipientIds, setRecipientIds] = useState<Set<string>>(new Set())
  const { data: aiStatus } = useAiStatus("announcement_draft", can("ai.use"))
  const bannerDraft = useBannerDraft()
  const [aiDraft, setAiDraft] = useState<BannerAiDraft | null>(null)

  const { data: banner = EMPTY_BANNER } = useQuery({
    queryKey: SITE_BANNER_KEY,
    queryFn: async () => {
      const res = await SiteBannerEndpoints.fetchCurrent()
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? EMPTY_BANNER
    },
  })

  const usersById = useRecipientNames((banner.recipientIds ?? []).slice(0, NAMED_RECIPIENTS))

  const toggleRecipient = (userId: string) =>
    setRecipientIds((prev) => {
      const next = new Set(prev)
      if (next.has(userId)) next.delete(userId)
      else next.add(userId)
      return next
    })

  const activate = useMutation({
    mutationFn: async () => {
      const res = await SiteBannerEndpoints.activate({
        message: message.trim(),
        durationMinutes: duration.value,
        audience: audience.value,
        recipientIds: audience.value === "custom" ? Array.from(recipientIds) : undefined,
      })
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (data) => {
      qc.setQueryData(SITE_BANNER_KEY, data)
      toast.success("Banner is live")
      setMessage("")
      setDuration((d) => ({ ...d, by: "default" }))
      setAudience({ value: "all", by: "default" })
      setRecipientIds(new Set())
      setAiDraft(null)
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to activate banner"),
  })

  const deactivate = useMutation({
    mutationFn: async () => {
      const res = await SiteBannerEndpoints.deactivate()
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    onSuccess: (data) => {
      qc.setQueryData(SITE_BANNER_KEY, data)
      toast.success("Banner turned off")
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to turn off banner"),
  })

  // The AI's last line is still in the box as it wrote it: asking again means "another one".
  const untouched = aiDraft && message === aiDraft.versions[aiDraft.versions.length - 1] ? aiDraft : null

  const writeWithAi = async () => {
    const original = untouched?.original ?? { message, duration, audience }
    const versions = untouched?.versions ?? []
    try {
      const draft = await bannerDraft.mutateAsync({
        message: original.message.trim(),
        passedOver: versions.slice(-MAX_PASSED_OVER),
        localTime: localTime(),
      })
      setMessage(draft.message)
      if (DURATION_OPTIONS.some((o) => o.minutes === draft.durationMinutes)) {
        setDuration(suggest(draft.durationMinutes))
      }
      setAudience(suggest<BroadcastAudience>(draft.audience))
      setAiDraft({
        original,
        versions: [...versions, draft.message],
        note: draft.note,
        model: draft.model,
        creditsCharged: draft.creditsCharged,
      })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "The AI couldn't write this right now. You can keep writing it yourself.")
    }
  }

  // Puts back what the AI changed, never what the admin has chosen since.
  const restoreOriginal = () => {
    if (!aiDraft) return
    const { original } = aiDraft
    setMessage(original.message)
    setDuration((d) => (d.by === "ai" ? original.duration : d))
    setAudience((a) => (a.by === "ai" ? original.audience : a))
    setAiDraft(null)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Radio className="size-4 text-primary" /> Site-wide banner
        </CardTitle>
        <CardDescription>
          A scrolling banner shown to every signed-in user, on every page, until you turn it off
          or its duration runs out.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {banner.isActive ? (
          <div className="grid gap-3">
            <div className="rounded-lg border bg-muted/40 p-3 text-sm">{banner.message}</div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{bannerAudienceLabel(banner, usersById)}</Badge>
              {banner.expiresAt && (
                <p className="text-xs text-muted-foreground">
                  Live until {new Date(banner.expiresAt).toLocaleString()}
                </p>
              )}
            </div>
            <div>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => deactivate.mutate()}
                disabled={deactivate.isPending}
                data-cy="banner-off"
              >
                {deactivate.isPending ? "Turning off…" : "Turn off"}
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              activate.mutate()
            }}
          >
            <div className="grid gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2" data-cy="banner-ai">
                <span className="flex flex-wrap items-center gap-2">
                  <Label htmlFor="banner-message">Message</Label>
                  {untouched && <AiFieldMark field="text" marks={AI_MARKS} />}
                </span>
                <AiDraftButton
                  feature="announcement_draft"
                  label={untouched ? "Try another" : "Write with AI"}
                  loading={bannerDraft.isPending}
                  disabled={!message.trim() || activate.isPending}
                  onClick={() => void writeWithAi()}
                />
              </div>
              <Textarea
                id="banner-message"
                rows={3}
                maxLength={500}
                placeholder="Scheduled maintenance tonight at 10pm — expect brief downtime."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                readOnly={bannerDraft.isPending}
              />
              {aiDraft ? (
                <div className="space-y-1 text-xs" role="status" data-cy="banner-ai-result">
                  {aiDraft.note && <p className="text-amber-600">{aiDraft.note}</p>}
                  <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
                    <span>
                      Written by {aiDraft.model}
                      {aiDraft.creditsCharged > 0 ? ` · ${formatTokens(aiDraft.creditsCharged)} used` : ""}. Check it
                      before you turn it on.
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1.5 px-2.5 text-xs"
                      onClick={restoreOriginal}
                      disabled={bannerDraft.isPending}
                      data-cy="banner-ai-restore"
                    >
                      <Undo2 className="size-3.5" /> Restore my text
                    </Button>
                  </p>
                </div>
              ) : (
                aiStatus?.available && (
                  <p className="text-xs text-muted-foreground">
                    Type a few words and the AI finishes them. This text and your date and time are sent to{" "}
                    {aiStatus.providerLabel ?? "the AI provider"}; nothing goes live until you turn it on.
                  </p>
                )
              )}
            </div>
            <div className="grid gap-1.5">
              <span className="flex flex-wrap items-center gap-2">
                <Label>Show for</Label>
                {duration.by === "ai" && <AiFieldMark field="duration" marks={AI_MARKS} />}
              </span>
              <Select
                value={String(duration.value)}
                onValueChange={(v) => setDuration({ value: Number(v), by: "admin" })}
              >
                <SelectTrigger aria-label="Show for" className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DURATION_OPTIONS.map((o) => (
                    <SelectItem key={o.minutes} value={String(o.minutes)}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <AudiencePicker
              idPrefix="banner"
              audience={audience.value}
              recipientIds={recipientIds}
              onAudienceChange={(value) => setAudience({ value, by: "admin" })}
              onToggleRecipient={toggleRecipient}
              mark={audience.by === "ai" && <AiFieldMark field="audience" marks={AI_MARKS} />}
            />
            <div>
              <Button
                type="submit"
                disabled={
                  activate.isPending ||
                  bannerDraft.isPending ||
                  !message.trim() ||
                  (audience.value === "custom" && recipientIds.size === 0)
                }
                data-cy="banner-on"
              >
                {activate.isPending ? "Turning on…" : "Turn on"}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  )
}

const LIST_KEY = ["app-updates", "all"]

// The AI's draft as the assistant panel takes it: `drafts` is the form it makes.
interface AiUpdates extends AssistantDraftExtras {
  drafts: DraftUpdate[]
  leftOut: string[]
}

export default function AnnouncementsPage() {
  const qc = useQueryClient()
  const [drafts, setDrafts] = useState<DraftUpdate[]>([emptyDraft()])
  const updatesDraft = useAnnouncementDraft()
  // Goes up with each publish, so the AI assistant starts afresh for the next updates.
  const [publishes, setPublishes] = useState(0)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  // What the confirm dialog is about: one update, or everything ticked.
  const [toDelete, setToDelete] = useState<AppUpdate[]>([])
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)

  const { data: updates = [], isLoading } = useQuery({
    queryKey: LIST_KEY,
    queryFn: async () => {
      const res = await wrapCall<AppUpdate[]>("GET", "/api/v1/app-updates")
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
  })

  const usersById = useRecipientNames(
    updates.flatMap((u) => (u.recipientIds ?? []).slice(0, NAMED_RECIPIENTS))
  )

  const toggleSelected = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const selected = updates.filter((u) => selectedIds.has(u.id))
  const allSelected = updates.length > 0 && selected.length === updates.length
  const toggleSelectAll = () =>
    setSelectedIds(allSelected ? new Set() : new Set(updates.map((u) => u.id)))

  const askToDelete = (chosen: AppUpdate[]) => {
    setToDelete(chosen)
    setConfirmDeleteOpen(true)
  }

  const deleteUpdates = useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await wrapCall<null>("DELETE", "/api/v1/app-updates/bulk", { ids })
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
    },
    onSuccess: (_data, ids) => {
      toast.success(ids.length > 1 ? `Deleted ${ids.length} updates` : "Update deleted")
      // Deleting one with its own button leaves the others ticked.
      setSelectedIds((prev) => new Set([...prev].filter((id) => !ids.includes(id))))
      setConfirmDeleteOpen(false)
      qc.invalidateQueries({ queryKey: LIST_KEY })
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to delete"),
  })

  // Complete drafts (both fields filled, and a non-empty recipient list when
  // targeting specific users) are what actually gets published — a trailing
  // blank row the admin never got to doesn't block the rest.
  const completeDrafts = drafts.filter(
    (d) => d.title.trim() && d.body.trim() && (d.audience !== "custom" || d.recipientIds.size > 0)
  )

  const publishAll = useMutation({
    mutationFn: async () => {
      const items = completeDrafts.map((d) => ({
        title: d.title.trim(),
        body: d.body.trim(),
        audience: d.audience,
        recipientIds: d.audience === "custom" ? Array.from(d.recipientIds) : undefined,
      }))
      const res = await wrapCall<AppUpdate[]>("POST", "/api/v1/app-updates/bulk", { items })
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (published) => {
      toast.success(
        published.length > 1
          ? `Published ${published.length} updates`
          : "Published — recipients will see it on their next visit"
      )
      setDrafts([emptyDraft()])
      setPublishes((n) => n + 1)
      qc.invalidateQueries({ queryKey: LIST_KEY })
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to publish"),
  })

  // ── The AI assistant: rough notes → one update per change ──
  const requestUpdates = async (args: {
    roughDescription: string
    answers: FollowUpAnswer[]
    base: DraftUpdate[]
  }): Promise<AiUpdates> => {
    const sent = args.base.filter(isStarted)
    const reply = await updatesDraft.mutateAsync({
      roughDescription: args.roughDescription || undefined,
      answers: args.answers.length ? args.answers : undefined,
      updates: sent.map((d) => ({
        title: d.title.trim() || undefined,
        body: d.body.trim() || undefined,
        audience: d.audienceBy === "admin" ? d.audience : undefined,
      })),
    })
    return { ...reply, drafts: withAiUpdates(sent, reply.updates), evidenceSuggestion: "", needsConfirmation: [] }
  }

  // ── Suggestions from what changed in the last 24 hours ──
  const addSuggestions = (picked: SuggestedUpdate[]) => {
    const added = picked.map(fromSuggestion)
    // After what's already written, in place of the blank update the form starts with.
    setDrafts((prev) => [...prev.filter(isStarted), ...added])
  }

  const updateDraft = (key: number, patch: Partial<DraftUpdate>) =>
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)))

  const toggleDraftRecipient = (key: number, userId: string) =>
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.key !== key) return d
        const next = new Set(d.recipientIds)
        if (next.has(userId)) next.delete(userId)
        else next.add(userId)
        return { ...d, recipientIds: next }
      })
    )

  const removeDraft = (key: number) =>
    setDrafts((prev) => (prev.length > 1 ? prev.filter((d) => d.key !== key) : prev))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Announcements</h1>
        <p className="text-sm text-muted-foreground">
          Publish an update for all users, all admins, or a hand-picked list of people — each
          recipient sees it once, in a modal, the next time they open ServiceDesk4u.
        </p>
      </div>

      <SiteBannerCard />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Megaphone className="size-4 text-primary" /> Publish updates
          </CardTitle>
          <CardDescription>
            Add one update per change. Drafting several? Add as many as you need, then publish
            them all at once — each still shows up as its own announcement.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              publishAll.mutate()
            }}
          >
            <RecentChanges onAdd={addSuggestions} busy={updatesDraft.isPending || publishAll.isPending} />

            <AiAssistantPanel<DraftUpdate[], AiUpdates>
              feature="announcement_draft"
              resetKey={publishes}
              heading="AI assistant — write the updates from your notes"
              intro="Paste release notes, a changelog or a few rough lines. The AI writes one update per change in plain words, suggests who each one is for, and asks about anything missing."
              placeholder={"e.g. - test runs can be exported to PDF now\n- admins can invite people in bulk\n- fixed the login page on small phones"}
              disclosure={(provider) =>
                `Sends what you write here and the text of the updates below to ${provider}. The people you picked are not sent.`
              }
              reviewHint="before you publish"
              roughMax={10_000}
              pending={updatesDraft.isPending}
              snapshot={() => drafts}
              hasContent={(current) => current.some(hasText)}
              restore={setDrafts}
              request={requestUpdates}
              apply={(draft) => setDrafts(draft.drafts)}
              extra={(draft) =>
                draft.leftOut.length > 0 ? (
                  <p className="text-muted-foreground">
                    Left out, because people using the app wouldn't notice: {draft.leftOut.join("; ")}
                  </p>
                ) : null
              }
            />

            {drafts.map((draft, i) => (
              // Locked while the AI writes: its answer replaces what's in here.
              <fieldset
                key={draft.key}
                aria-label={`Update ${i + 1}`}
                disabled={updatesDraft.isPending}
                className="grid min-w-0 gap-3 rounded-lg border p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
                    Update {i + 1}
                    {draft.byAi && <AiFieldMark field="text" marks={AI_MARKS} />}
                  </span>
                  {drafts.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-muted-foreground hover:text-destructive"
                      aria-label={`Remove update ${i + 1}`}
                      onClick={() => removeDraft(draft.key)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`ann-title-${draft.key}`}>Title</Label>
                  <Input
                    id={`ann-title-${draft.key}`}
                    maxLength={200}
                    placeholder="New: public ticket forms for your projects"
                    value={draft.title}
                    onChange={(e) => updateDraft(draft.key, { title: e.target.value, byAi: false })}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`ann-body-${draft.key}`}>What changed</Label>
                  <Textarea
                    id={`ann-body-${draft.key}`}
                    maxLength={5000}
                    rows={5}
                    placeholder={"- Projects now have a shareable public ticket form\n- Team leads can manage everything inside their project\n- Bug fixes and performance improvements"}
                    value={draft.body}
                    onChange={(e) => updateDraft(draft.key, { body: e.target.value, byAi: false })}
                  />
                </div>
                <AudiencePicker
                  idPrefix={`ann-${draft.key}`}
                  audience={draft.audience}
                  recipientIds={draft.recipientIds}
                  onAudienceChange={(audience) => updateDraft(draft.key, { audience, audienceBy: "admin" })}
                  onToggleRecipient={(userId) => toggleDraftRecipient(draft.key, userId)}
                  mark={draft.audienceBy === "ai" && <AiFieldMark field="audience" marks={AI_MARKS} />}
                />
              </fieldset>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDrafts((prev) => [...prev, emptyDraft()])}
                disabled={updatesDraft.isPending}
              >
                <Plus className="size-3.5" /> Add another update
              </Button>
              <Button
                type="submit"
                disabled={publishAll.isPending || updatesDraft.isPending || completeDrafts.length === 0}
                data-cy="publish-updates"
              >
                {publishAll.isPending
                  ? "Publishing…"
                  : completeDrafts.length > 1
                  ? `Publish all (${completeDrafts.length})`
                  : "Publish"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">
          Published ({updates.length})
        </h2>
        {/* Lines up with the tick boxes on the cards; as tall with the delete button as without. */}
        {updates.length > 0 && (
          <div className="flex min-h-12.5 flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-6 py-2">
            <label className="flex cursor-pointer items-center gap-3 text-sm text-muted-foreground">
              <Checkbox
                checked={allSelected}
                onCheckedChange={toggleSelectAll}
                aria-label="Select all published updates"
              />
              Select all
            </label>
            {selected.length > 0 && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => askToDelete(selected)}
              >
                <Trash2 className="size-3.5" /> Delete selected ({selected.length})
              </Button>
            )}
          </div>
        )}
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {!isLoading && updates.length === 0 && (
          <Card className="border-dashed">
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              Nothing published yet.
            </CardContent>
          </Card>
        )}
        {updates.map((u) => (
          <Card key={u.id}>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-start gap-3">
                  <Checkbox
                    className="mt-1"
                    checked={selectedIds.has(u.id)}
                    onCheckedChange={() => toggleSelected(u.id)}
                    aria-label={`Select ${u.title}`}
                  />
                  <CardTitle className="text-base">{u.title}</CardTitle>
                  <Badge variant="outline" className="shrink-0">
                    {audienceLabel(u, usersById)}
                  </Badge>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {new Date(u.createdAt).toLocaleString()}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                    aria-label={`Delete ${u.title}`}
                    onClick={() => askToDelete([u])}
                  >
                    <Trash2 className="size-3.5" /> Delete
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-line text-sm text-muted-foreground">{u.body}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={toDelete.length > 1 ? "Delete published updates" : "Delete this update"}
        description={
          toDelete.length > 1
            ? `This will permanently remove ${toDelete.length === updates.length ? "all " : ""}${toDelete.length} announcements. This cannot be undone.`
            : `This will permanently remove "${toDelete[0]?.title ?? ""}". This cannot be undone.`
        }
        confirmLabel="Delete"
        loading={deleteUpdates.isPending}
        onConfirm={() => deleteUpdates.mutate(toDelete.map((u) => u.id))}
      />
    </div>
  )
}
