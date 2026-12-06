import { useMemo, useState } from "react"
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { useUpdateTestGuide } from "@/hooks/useTestGuides"
import { ApiError } from "@/transport/http"
import type {
  GuideCheck,
  GuideItem,
  GuideItemKind,
  GuideSection,
  TestGuide,
  TestGuideContent,
} from "@/types/testGuide.types"

// Limits the server enforces (testGuideContent.schema.ts): the editor stops
// offering "Add" at the same numbers rather than failing on save.
const MAX = { personas: 30, links: 30, preconditions: 50, warnings: 20, sections: 40, checks: 40, items: 60, known: 50, suspected: 30, report: 10 }

const NONE = "__none"
const KIND_LABEL: Record<GuideItemKind, string> = {
  pass: "Should work",
  blocked: "Should be blocked",
  info: "Just an instruction",
}

const rand = () => Math.random().toString(36).slice(2, 8)
const clean = (s: string | undefined) => (s ?? "").trim()
const opt = (s: string | undefined) => clean(s) || undefined

function move<T>(list: T[], i: number, dir: -1 | 1) {
  const j = i + dir
  if (j < 0 || j >= list.length) return
  ;[list[i], list[j]] = [list[j], list[i]]
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <Label className="text-xs">{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function RowButtons({
  onUp,
  onDown,
  onRemove,
  label,
}: {
  onUp?: () => void
  onDown?: () => void
  onRemove: () => void
  label: string
}) {
  return (
    <div className="flex shrink-0 items-center">
      {onUp && (
        <Button type="button" size="icon" variant="ghost" className="size-7" onClick={onUp} aria-label={`Move ${label} up`}>
          <ArrowUp className="size-3.5" />
        </Button>
      )}
      {onDown && (
        <Button type="button" size="icon" variant="ghost" className="size-7" onClick={onDown} aria-label={`Move ${label} down`}>
          <ArrowDown className="size-3.5" />
        </Button>
      )}
      <Button type="button" size="icon" variant="ghost" className="size-7 text-destructive" onClick={onRemove} aria-label={`Remove ${label}`}>
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  )
}

function AddButton({ onClick, children, disabled }: { onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <Button type="button" size="sm" variant="outline" onClick={onClick} disabled={disabled}>
      <Plus className="mr-1 size-4" /> {children}
    </Button>
  )
}

function Panel({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

// A list of plain lines (preconditions, warnings, known behaviours…).
function LinesEditor({
  lines,
  onChange,
  max,
  addLabel,
  placeholder,
}: {
  lines: string[]
  onChange: (next: string[]) => void
  max: number
  addLabel: string
  placeholder: string
}) {
  return (
    <div className="space-y-2">
      {lines.map((line, i) => (
        <div key={i} className="flex items-start gap-1">
          <Textarea
            rows={2}
            value={line}
            placeholder={placeholder}
            onChange={(e) => onChange(lines.map((l, j) => (j === i ? e.target.value : l)))}
          />
          <RowButtons
            label={`line ${i + 1}`}
            onUp={i > 0 ? () => onChange(swap(lines, i, -1)) : undefined}
            onDown={i < lines.length - 1 ? () => onChange(swap(lines, i, 1)) : undefined}
            onRemove={() => onChange(lines.filter((_, j) => j !== i))}
          />
        </div>
      ))}
      <AddButton onClick={() => onChange([...lines, ""])} disabled={lines.length >= max}>
        {addLabel}
      </AddButton>
    </div>
  )
}

function swap<T>(list: T[], i: number, dir: -1 | 1): T[] {
  const next = [...list]
  move(next, i, dir)
  return next
}

// Everything a guide can say, editable. Saving sends the whole content back:
// sections and steps keep their ids (so testers' ticks stay on the right
// steps); new ones get fresh ids.
export function GuideEditor({ guide, onClose }: { guide: TestGuide; onClose: () => void }) {
  const update = useUpdateTestGuide(guide.id)
  const initial = useMemo(
    () => JSON.stringify({ title: guide.title, feature: guide.feature ?? "", content: guide.content }),
    [guide]
  )
  const [title, setTitle] = useState(guide.title)
  const [feature, setFeature] = useState(guide.feature ?? "")
  const [c, setC] = useState<TestGuideContent>(() => structuredClone(guide.content))
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    guide.content.sections.length <= 2 ? Object.fromEntries(guide.content.sections.map((s) => [s.id, true])) : {}
  )
  const [errors, setErrors] = useState<string[]>([])
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const dirty = JSON.stringify({ title, feature, content: c }) !== initial

  // Edit a copy of the content in place, then store it.
  const edit = (fn: (draft: TestGuideContent) => void) =>
    setC((prev) => {
      const next = structuredClone(prev)
      fn(next)
      return next
    })

  const personaOptions = c.personas.filter((p) => clean(p.name))

  // ── building and checking what gets saved ──────────────────────────────────
  const build = (): { content: TestGuideContent; problems: string[] } => {
    const problems: string[] = []
    if (!clean(title)) problems.push("Give the guide a title.")

    const personas = c.personas
      .filter((p) => clean(p.name) || clean(p.login) || clean(p.password) || clean(p.role) || clean(p.purpose))
      .map((p, i) => {
        if (!clean(p.name)) problems.push(`Test account ${i + 1}: give it a name.`)
        return { ...p, name: clean(p.name), login: opt(p.login), password: opt(p.password), role: opt(p.role), purpose: opt(p.purpose) }
      })
    const personaKeys = new Set(personas.map((p) => p.key))

    const links = c.setup.links
      .filter((l) => clean(l.label) || clean(l.url))
      .map((l, i) => {
        if (!clean(l.label) || !clean(l.url)) problems.push(`Link ${i + 1}: add both a name and a web address.`)
        return { label: clean(l.label), url: clean(l.url) }
      })

    const lines = (xs: string[]) => xs.map(clean).filter(Boolean)

    const sections: GuideSection[] = c.sections.map((s, si) => {
      const where = `Section ${si + 1}`
      if (!clean(s.title)) problems.push(`${where}: give it a title.`)
      if (s.checks.length === 0) problems.push(`${where}: add at least one step.`)
      const minutes = Number(s.estimatedMinutes)
      if (s.estimatedMinutes !== undefined && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 600)) {
        problems.push(`${where}: minutes must be a whole number from 1 to 600.`)
      }
      return {
        ...s,
        title: clean(s.title),
        estimatedMinutes: s.estimatedMinutes ? minutes : undefined,
        intro: opt(s.intro),
        checks: s.checks.map((ch, ci) => {
          const at = `${where}, step ${ci + 1}`
          if (!clean(ch.title)) problems.push(`${at}: give it a title.`)
          const items = ch.items
            .filter((it) => clean(it.action) || clean(it.expected))
            .map((it) => ({ ...it, action: clean(it.action), expected: opt(it.expected) }))
          if (items.length === 0) problems.push(`${at}: add at least one line.`)
          items.forEach((it, ii) => {
            if (!it.action) problems.push(`${at}, line ${ii + 1}: say what to do.`)
          })
          return {
            ...ch,
            title: clean(ch.title),
            persona: ch.persona && personaKeys.has(ch.persona) ? ch.persona : undefined,
            context: opt(ch.context),
            items,
          }
        }),
      }
    })

    const suspectedIssues = c.suspectedIssues
      .filter((s) => clean(s.title) || clean(s.detail))
      .map((s, i) => {
        if (!clean(s.title) || !clean(s.detail)) problems.push(`Suspected issue ${i + 1}: add a title and the detail.`)
        return { ...s, title: clean(s.title), detail: clean(s.detail) }
      })

    return {
      problems,
      content: {
        ...c,
        intro: opt(c.intro),
        personas,
        setup: {
          links,
          preconditions: lines(c.setup.preconditions),
          warnings: lines(c.setup.warnings),
          resetInstructions: opt(c.setup.resetInstructions),
        },
        sections,
        knownBehaviours: lines(c.knownBehaviours),
        suspectedIssues,
        reportChecklist: lines(c.reportChecklist),
      },
    }
  }

  const save = () => {
    const { content, problems } = build()
    setErrors(problems)
    if (problems.length) return
    update.mutate(
      { title: clean(title), feature: opt(feature) ?? null, content },
      {
        onSuccess: () => {
          toast.success("Guide saved")
          onClose()
        },
        onError: (e) => {
          const first = e instanceof ApiError ? e.errors[0] : undefined
          toast.error(first ? `${first.field}: ${first.message}` : e instanceof Error ? e.message : "Couldn't save the guide")
        },
      }
    )
  }

  const leave = () => (dirty ? setConfirmDiscard(true) : onClose())

  const toggleSection = (id: string) => setOpen((o) => ({ ...o, [id]: !o[id] }))

  // ── pieces ─────────────────────────────────────────────────────────────────
  const newItem = (): GuideItem => ({ action: "", expected: "", kind: "pass" })
  const newCheck = (): GuideCheck => ({ id: `c-${rand()}`, title: "", items: [newItem()] })
  const newSection = (): GuideSection => ({ id: `s-${rand()}`, title: "", checks: [newCheck()] })

  return (
    <div className="space-y-6" data-cy="guide-editor">
      <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-3 text-sm">
        <strong>Editing this guide.</strong> Existing steps keep testers' ticks. A step you remove loses its ticks. Passwords you
        add are shown to everyone who opens the guide, so use throwaway test accounts only.
      </div>

      <Panel title="About this guide">
        <Field label="Title">
          <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} data-cy="guide-edit-title" />
        </Field>
        <Field label="Feature it covers (optional)">
          <Input value={feature} maxLength={200} onChange={(e) => setFeature(e.target.value)} />
        </Field>
        <Field label="What this guide covers">
          <Textarea rows={3} value={c.intro ?? ""} maxLength={4000} onChange={(e) => edit((d) => void (d.intro = e.target.value))} />
        </Field>
      </Panel>

      <Panel
        title="Test accounts"
        hint="The accounts testers log in with. Add the real ones here. The AI never makes these up."
      >
        {c.personas.map((p, i) => (
          <div key={p.key} className="space-y-2 rounded-md border p-3" data-cy="guide-edit-persona">
            <div className="flex items-start gap-2">
              <div className="grid flex-1 gap-2 sm:grid-cols-3">
                <Field label="Who (a role, like Admin)">
                  <Input value={p.name} maxLength={120} onChange={(e) => edit((d) => void (d.personas[i].name = e.target.value))} />
                </Field>
                <Field label="Login (email or username)">
                  <Input
                    value={p.login ?? ""}
                    maxLength={200}
                    onChange={(e) => edit((d) => void (d.personas[i].login = e.target.value))}
                    autoComplete="off"
                  />
                </Field>
                <Field label="Password">
                  <Input
                    value={p.password ?? ""}
                    maxLength={200}
                    onChange={(e) => edit((d) => void (d.personas[i].password = e.target.value))}
                    autoComplete="off"
                  />
                </Field>
              </div>
              <RowButtons
                label={`account ${i + 1}`}
                onUp={i > 0 ? () => edit((d) => move(d.personas, i, -1)) : undefined}
                onDown={i < c.personas.length - 1 ? () => edit((d) => move(d.personas, i, 1)) : undefined}
                onRemove={() =>
                  edit((d) => {
                    const [gone] = d.personas.splice(i, 1)
                    // Steps that used this account no longer name one.
                    for (const s of d.sections) for (const ch of s.checks) if (ch.persona === gone.key) ch.persona = undefined
                  })
                }
              />
            </div>
            <Field label="What they do in this guide">
              <Input value={p.purpose ?? ""} maxLength={500} onChange={(e) => edit((d) => void (d.personas[i].purpose = e.target.value))} />
            </Field>
          </div>
        ))}
        <AddButton
          onClick={() => edit((d) => void d.personas.push({ key: `p-${rand()}`, name: "" }))}
          disabled={c.personas.length >= MAX.personas}
        >
          Add a test account
        </AddButton>
      </Panel>

      <Panel title="Before testers start">
        <Field label="Links (the app, a staging site…)">
          <div className="space-y-2">
            {c.setup.links.map((l, i) => (
              <div key={i} className="flex items-start gap-1">
                <Input
                  className="max-w-48"
                  placeholder="Name"
                  value={l.label}
                  maxLength={200}
                  onChange={(e) => edit((d) => void (d.setup.links[i].label = e.target.value))}
                />
                <Input
                  placeholder="https://…"
                  value={l.url}
                  maxLength={500}
                  onChange={(e) => edit((d) => void (d.setup.links[i].url = e.target.value))}
                />
                <RowButtons label={`link ${i + 1}`} onRemove={() => edit((d) => void d.setup.links.splice(i, 1))} />
              </div>
            ))}
            <AddButton
              onClick={() => edit((d) => void d.setup.links.push({ label: "", url: "" }))}
              disabled={c.setup.links.length >= MAX.links}
            >
              Add a link
            </AddButton>
          </div>
        </Field>
        <Field label="What must already exist">
          <LinesEditor
            lines={c.setup.preconditions}
            onChange={(next) => edit((d) => void (d.setup.preconditions = next))}
            max={MAX.preconditions}
            addLabel="Add"
            placeholder="e.g. A community with at least 3 members"
          />
        </Field>
        <Field label="Warnings (read before you start)">
          <LinesEditor
            lines={c.setup.warnings}
            onChange={(next) => edit((d) => void (d.setup.warnings = next))}
            max={MAX.warnings}
            addLabel="Add a warning"
            placeholder="e.g. This sends real emails"
          />
        </Field>
        <Field label="Resetting the test data" hint="Only people who can edit this guide see this. Testers don't.">
          <Textarea
            rows={2}
            value={c.setup.resetInstructions ?? ""}
            maxLength={1000}
            onChange={(e) => edit((d) => void (d.setup.resetInstructions = e.target.value))}
          />
        </Field>
      </Panel>

      <section className="space-y-3">
        <h2 className="font-semibold">Sections and steps</h2>
        {c.sections.map((s, si) => {
          const isOpen = Boolean(open[s.id])
          return (
            <div key={s.id} className="rounded-lg border" data-cy="guide-edit-section">
              <div className="flex items-center gap-1 p-2">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-left hover:bg-accent"
                  onClick={() => toggleSection(s.id)}
                  aria-expanded={isOpen}
                >
                  {isOpen ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                  <span className="truncate font-medium">{s.title || "Untitled section"}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{s.checks.length} steps</span>
                </button>
                <RowButtons
                  label={`section ${si + 1}`}
                  onUp={si > 0 ? () => edit((d) => move(d.sections, si, -1)) : undefined}
                  onDown={si < c.sections.length - 1 ? () => edit((d) => move(d.sections, si, 1)) : undefined}
                  onRemove={() => edit((d) => void d.sections.splice(si, 1))}
                />
              </div>
              {isOpen && (
                <div className="space-y-4 border-t p-3">
                  <div className="grid gap-2 sm:grid-cols-[1fr_8rem]">
                    <Field label="Section title">
                      <Input value={s.title} maxLength={200} onChange={(e) => edit((d) => void (d.sections[si].title = e.target.value))} />
                    </Field>
                    <Field label="Minutes">
                      <Input
                        type="number"
                        min={1}
                        max={600}
                        value={s.estimatedMinutes ?? ""}
                        onChange={(e) =>
                          edit((d) => void (d.sections[si].estimatedMinutes = e.target.value ? Number(e.target.value) : undefined))
                        }
                      />
                    </Field>
                  </div>
                  <Field label="Introduction (optional)">
                    <Textarea rows={2} value={s.intro ?? ""} maxLength={2000} onChange={(e) => edit((d) => void (d.sections[si].intro = e.target.value))} />
                  </Field>

                  {s.checks.map((ch, ci) => (
                    <div key={ch.id} className="space-y-3 rounded-md bg-muted/40 p-3" data-cy="guide-edit-check">
                      <div className="flex items-start gap-2">
                        <div className="grid flex-1 gap-2 sm:grid-cols-[1fr_12rem]">
                          <Field label={`Step ${si + 1}.${ci + 1} title`}>
                            <Input
                              value={ch.title}
                              maxLength={200}
                              onChange={(e) => edit((d) => void (d.sections[si].checks[ci].title = e.target.value))}
                            />
                          </Field>
                          <Field label="Who does it">
                            <Select
                              value={ch.persona && personaOptions.some((p) => p.key === ch.persona) ? ch.persona : NONE}
                              onValueChange={(v) => edit((d) => void (d.sections[si].checks[ci].persona = v === NONE ? undefined : v))}
                            >
                              <SelectTrigger aria-label="Who does it">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NONE}>Anyone</SelectItem>
                                {personaOptions.map((p) => (
                                  <SelectItem key={p.key} value={p.key}>
                                    {p.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        </div>
                        <RowButtons
                          label={`step ${ci + 1}`}
                          onUp={ci > 0 ? () => edit((d) => move(d.sections[si].checks, ci, -1)) : undefined}
                          onDown={ci < s.checks.length - 1 ? () => edit((d) => move(d.sections[si].checks, ci, 1)) : undefined}
                          onRemove={() => edit((d) => void d.sections[si].checks.splice(ci, 1))}
                        />
                      </div>
                      <Field label="Background (optional)">
                        <Textarea
                          rows={2}
                          value={ch.context ?? ""}
                          maxLength={2000}
                          onChange={(e) => edit((d) => void (d.sections[si].checks[ci].context = e.target.value))}
                        />
                      </Field>

                      <div className="space-y-2">
                        {ch.items.map((it, ii) => (
                          <div key={ii} className="flex items-start gap-1">
                            <span className="mt-2 w-5 shrink-0 text-right text-xs text-muted-foreground">{ii + 1}</span>
                            <div className="grid flex-1 gap-1.5 sm:grid-cols-[1fr_1fr_10rem]">
                              <Textarea
                                rows={2}
                                placeholder="What to do"
                                value={it.action}
                                maxLength={2000}
                                onChange={(e) => edit((d) => void (d.sections[si].checks[ci].items[ii].action = e.target.value))}
                              />
                              <Textarea
                                rows={2}
                                placeholder="What should happen"
                                value={it.expected ?? ""}
                                maxLength={2000}
                                onChange={(e) => edit((d) => void (d.sections[si].checks[ci].items[ii].expected = e.target.value))}
                              />
                              <Select
                                value={it.kind}
                                onValueChange={(v) => edit((d) => void (d.sections[si].checks[ci].items[ii].kind = v as GuideItemKind))}
                              >
                                <SelectTrigger aria-label="Kind of check">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {(Object.keys(KIND_LABEL) as GuideItemKind[]).map((k) => (
                                    <SelectItem key={k} value={k}>
                                      {KIND_LABEL[k]}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <RowButtons
                              label={`line ${ii + 1}`}
                              onUp={ii > 0 ? () => edit((d) => move(d.sections[si].checks[ci].items, ii, -1)) : undefined}
                              onDown={ii < ch.items.length - 1 ? () => edit((d) => move(d.sections[si].checks[ci].items, ii, 1)) : undefined}
                              onRemove={() => edit((d) => void d.sections[si].checks[ci].items.splice(ii, 1))}
                            />
                          </div>
                        ))}
                        <AddButton
                          onClick={() => edit((d) => void d.sections[si].checks[ci].items.push(newItem()))}
                          disabled={ch.items.length >= MAX.items}
                        >
                          Add a line
                        </AddButton>
                      </div>
                    </div>
                  ))}
                  <AddButton
                    onClick={() => edit((d) => void d.sections[si].checks.push(newCheck()))}
                    disabled={s.checks.length >= MAX.checks}
                  >
                    Add a step
                  </AddButton>
                </div>
              )}
            </div>
          )
        })}
        <AddButton
          onClick={() => {
            const fresh = newSection()
            edit((d) => void d.sections.push(fresh))
            setOpen((o) => ({ ...o, [fresh.id]: true }))
          }}
          disabled={c.sections.length >= MAX.sections}
        >
          Add a section
        </AddButton>
      </section>

      <Panel title="Known behaviours that are not bugs">
        <LinesEditor
          lines={c.knownBehaviours}
          onChange={(next) => edit((d) => void (d.knownBehaviours = next))}
          max={MAX.known}
          addLabel="Add"
          placeholder="Something that looks wrong but is intended"
        />
      </Panel>

      <Panel title="Suspected issues">
        {c.suspectedIssues.map((s, i) => (
          <div key={i} className="flex items-start gap-1">
            <div className="grid flex-1 gap-1.5">
              <Input
                placeholder="Title"
                value={s.title}
                maxLength={200}
                onChange={(e) => edit((d) => void (d.suspectedIssues[i].title = e.target.value))}
              />
              <Textarea
                rows={2}
                placeholder="What might be wrong, and how to confirm it"
                value={s.detail}
                maxLength={2000}
                onChange={(e) => edit((d) => void (d.suspectedIssues[i].detail = e.target.value))}
              />
            </div>
            <RowButtons label={`issue ${i + 1}`} onRemove={() => edit((d) => void d.suspectedIssues.splice(i, 1))} />
          </div>
        ))}
        <AddButton
          onClick={() => edit((d) => void d.suspectedIssues.push({ title: "", detail: "" }))}
          disabled={c.suspectedIssues.length >= MAX.suspected}
        >
          Add
        </AddButton>
      </Panel>

      <Panel title="What to write down when something fails">
        <LinesEditor
          lines={c.reportChecklist}
          onChange={(next) => edit((d) => void (d.reportChecklist = next))}
          max={MAX.report}
          addLabel="Add"
          placeholder="e.g. Which account you were logged in as"
        />
      </Panel>

      <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-3 border-t bg-background/95 px-1 py-3 backdrop-blur">
        {errors.length > 0 && (
          <ul className="max-h-24 w-full list-disc space-y-0.5 overflow-y-auto pl-5 text-sm text-destructive" role="alert">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        )}
        <Button onClick={save} disabled={update.isPending || !dirty} data-cy="guide-edit-save">
          {update.isPending ? "Saving…" : "Save changes"}
        </Button>
        <Button variant="ghost" onClick={leave} disabled={update.isPending}>
          Cancel
        </Button>
        {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
      </div>

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Discard your changes?"
        description="What you edited here hasn't been saved."
        confirmLabel="Discard"
        onConfirm={onClose}
      />
    </div>
  )
}
