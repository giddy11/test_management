import { useRef, useState } from "react"
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { parseStamp, stamp } from "@/lib/transcript"
import type { FlowVideoUserFlow, UpdateUserFlowPayload } from "@/types/flowVideo.types"

// The limits the server holds a flow to (server/modules/flowVideo/domain/userFlow.ts).
const MAX = { title: 200, summary: 600, step: 120, detail: 600, expected: 400, item: 300, steps: 40, list: 8 }

interface DraftStep {
  key: number
  title: string
  detail: string
  expected: string
  // As typed: "1:05", or empty for a step with no moment.
  at: string
}

const lines = (items: string[]) => items.join("\n")
const toList = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

// A person's changes to a flow: everything in it can be reworded, reordered, added or
// taken out. Saved as the whole flow, replacing the one before. `durationSeconds`
// is the video's length, to catch a time that is past its end.
export function UserFlowEditor({
  flow,
  durationSeconds,
  saving,
  serverError,
  onSave,
  onCancel,
}: {
  flow: FlowVideoUserFlow
  durationSeconds: number | null
  saving: boolean
  serverError: string
  onSave: (payload: UpdateUserFlowPayload) => void
  onCancel: () => void
}) {
  const nextKey = useRef(flow.steps.length)
  const [title, setTitle] = useState(flow.title)
  const [summary, setSummary] = useState(flow.summary)
  const [before, setBefore] = useState(lines(flow.before))
  const [steps, setSteps] = useState<DraftStep[]>(() =>
    flow.steps.map((s, i) => ({ key: i, title: s.title, detail: s.detail, expected: s.expected, at: s.at !== null ? stamp(s.at) : "" }))
  )
  const [tips, setTips] = useState(lines(flow.tips))
  const [toCheck, setToCheck] = useState(lines(flow.toCheck))
  const [error, setError] = useState("")

  const change = (key: number, patch: Partial<DraftStep>) => setSteps((all) => all.map((s) => (s.key === key ? { ...s, ...patch } : s)))
  const move = (index: number, by: -1 | 1) =>
    setSteps((all) => {
      const to = index + by
      if (to < 0 || to >= all.length) return all
      const next = [...all]
      ;[next[index], next[to]] = [next[to], next[index]]
      return next
    })

  const save = () => {
    const listError = (name: string, items: string[]) =>
      items.length > MAX.list ? `${name}: at most ${MAX.list} lines.` : items.some((l) => l.length > MAX.item) ? `${name}: keep each line under ${MAX.item} characters.` : ""
    const lists = { before: toList(before), tips: toList(tips), toCheck: toList(toCheck) }

    let problem = ""
    if (!title.trim()) problem = "Give the flow a title."
    else if (steps.length === 0) problem = "A flow needs at least one step."
    else problem = listError("Before you start", lists.before) || listError("Tips", lists.tips) || listError("Worth checking", lists.toCheck)

    const parsed: UpdateUserFlowPayload["steps"] = []
    for (let i = 0; !problem && i < steps.length; i++) {
      const s = steps[i]
      const at = s.at.trim() === "" ? null : parseStamp(s.at)
      if (!s.title.trim()) problem = `Step ${i + 1} needs a title.`
      else if (s.at.trim() !== "" && at === null) problem = `Step ${i + 1}: write its time like 1:05, or leave it empty.`
      else if (at !== null && durationSeconds !== null && at > durationSeconds + 5) problem = `Step ${i + 1}: its time is past the end of the video (${stamp(durationSeconds)}).`
      else parsed.push({ title: s.title.trim(), detail: s.detail.trim(), expected: s.expected.trim(), at })
    }
    setError(problem)
    if (problem) return
    onSave({ title: title.trim(), summary: summary.trim(), before: lists.before, steps: parsed, tips: lists.tips, toCheck: lists.toCheck })
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      data-cy="flow-video-user-flow-editor"
    >
      <div className="space-y-1">
        <Label htmlFor="uf-title">Title</Label>
        <Input id="uf-title" value={title} maxLength={MAX.title} onChange={(e) => setTitle(e.target.value)} data-cy="flow-video-user-flow-edit-title" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="uf-summary">What it is for</Label>
        <Textarea id="uf-summary" value={summary} maxLength={MAX.summary} rows={2} onChange={(e) => setSummary(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="uf-before">Before you start</Label>
        <Textarea id="uf-before" value={before} rows={2} placeholder="One per line. Leave empty if nothing is needed." onChange={(e) => setBefore(e.target.value)} />
      </div>

      <div className="space-y-1.5">
        <Label>Steps</Label>
        <ol className="space-y-2">
          {steps.map((s, i) => (
            <li key={s.key} className="space-y-1.5 rounded-lg border p-2" data-cy="flow-video-user-flow-edit-step">
              {/* The title gets the width; on a narrow screen the time and the buttons drop to a line of their own. */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold tabular-nums text-primary">{i + 1}</span>
                <Input
                  value={s.title}
                  maxLength={MAX.step}
                  placeholder="What to do, e.g. Click New project"
                  aria-label={`Step ${i + 1} title`}
                  onChange={(e) => change(s.key, { title: e.target.value })}
                  className="h-8 min-w-0 flex-[1_1_12rem]"
                />
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  <Input
                    value={s.at}
                    placeholder="0:00"
                    aria-label={`Step ${i + 1} time in the video`}
                    title="Where it starts in the video, like 1:05. Empty for none."
                    onChange={(e) => change(s.key, { at: e.target.value })}
                    className="h-8 w-16 shrink-0 text-center tabular-nums"
                  />
                  <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move step ${i + 1} up`}>
                    <ArrowUp className="size-4" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label={`Move step ${i + 1} down`}>
                    <ArrowDown className="size-4" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" onClick={() => setSteps((all) => all.filter((x) => x.key !== s.key))} aria-label={`Delete step ${i + 1}`}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
              <Textarea
                value={s.detail}
                maxLength={MAX.detail}
                rows={2}
                placeholder="Details: the fields to fill in, what to choose (optional)"
                aria-label={`Step ${i + 1} details`}
                onChange={(e) => change(s.key, { detail: e.target.value })}
              />
              <Input
                value={s.expected}
                maxLength={MAX.expected}
                placeholder="You should see… (optional)"
                aria-label={`Step ${i + 1} expected result`}
                onChange={(e) => change(s.key, { expected: e.target.value })}
                className="h-8"
              />
            </li>
          ))}
        </ol>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={steps.length >= MAX.steps}
          onClick={() => setSteps((all) => [...all, { key: nextKey.current++, title: "", detail: "", expected: "", at: "" }])}
          data-cy="flow-video-user-flow-add-step"
        >
          <Plus className="size-4" /> Add a step
        </Button>
      </div>

      <div className="space-y-1">
        <Label htmlFor="uf-tips">Tips</Label>
        <Textarea id="uf-tips" value={tips} rows={2} placeholder="One per line." onChange={(e) => setTips(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="uf-check">Worth checking</Label>
        <Textarea id="uf-check" value={toCheck} rows={2} placeholder="Notes for the team, one per line. Clear them once you have checked." onChange={(e) => setToCheck(e.target.value)} />
      </div>

      {(error || serverError) && (
        <p role="alert" className="text-sm text-destructive" data-cy="flow-video-user-flow-edit-error">
          {error || serverError}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={saving} data-cy="flow-video-user-flow-edit-cancel">
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving} data-cy="flow-video-user-flow-edit-save">
          {saving && <Loader2 className="size-4 animate-spin" />} Save
        </Button>
      </div>
    </form>
  )
}
