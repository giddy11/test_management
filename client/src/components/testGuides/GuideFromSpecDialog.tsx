import { useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { FileText, ImagePlus, Sparkles, X } from "lucide-react"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useGuideFromSpec } from "@/hooks/useTestGuides"
import { draftImagesFrom, pastedImages } from "@/lib/screenshots"
import { ApiError } from "@/transport/http"

const MAX_SPEC = 50_000
const MAX_SHOTS = 2

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
}

// For people who don't open the code: paste a spec (PRD, user stories,
// acceptance criteria), add up to two design screenshots, and the AI writes
// the whole testing guide as a draft.
export function GuideFromSpecDialog({ open, onOpenChange, projectId }: Props) {
  const navigate = useNavigate()
  const generate = useGuideFromSpec()
  const [spec, setSpec] = useState("")
  const [specName, setSpecName] = useState("")
  const [request, setRequest] = useState("")
  const [shots, setShots] = useState<File[]>([])
  const specInput = useRef<HTMLInputElement>(null)
  const shotInput = useRef<HTMLInputElement>(null)

  const addShots = (files: File[]) =>
    setShots((s) => [...s, ...files.filter((f) => f.type.startsWith("image/"))].slice(0, MAX_SHOTS))

  const readSpecFile = async (file: File) => {
    if (!/\.(md|markdown|txt)$/i.test(file.name) && !file.type.startsWith("text/")) {
      toast.error("Use a .md or .txt file, or paste the text. For a PDF or Word file, copy its text in.")
      return
    }
    const text = await file.text()
    setSpec(text.slice(0, MAX_SPEC))
    setSpecName(file.name)
    if (text.length > MAX_SPEC) toast.info(`Only the first ${MAX_SPEC.toLocaleString()} characters are used.`)
  }

  const submit = async () => {
    try {
      const images = await draftImagesFrom(shots)
      const r = await generate.mutateAsync({
        projectId,
        spec: spec.trim(),
        specName: specName || undefined,
        request: request.trim() || undefined,
        images: images.length ? images : undefined,
      })
      if (r.imagesIgnored) toast.info("This AI model can't read images, so the screenshots weren't used.")
      toast.success("Guide written. Review it before publishing.")
      onOpenChange(false)
      navigate(`/projects/${projectId}/guides/${r.guide.id}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't write the guide")
    }
  }

  const busy = generate.isPending

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Write a guide from a spec</DialogTitle>
          <DialogDescription>
            Paste the requirements, user stories or acceptance criteria, and add screenshots of the designs if you have
            them. The AI writes the testing guide as a draft for you to review.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="spec-text">Spec</Label>
              <Button type="button" size="sm" variant="ghost" onClick={() => specInput.current?.click()} disabled={busy}>
                <FileText className="mr-1 size-4" /> Load a .md or .txt file
              </Button>
              <input
                ref={specInput}
                type="file"
                accept=".md,.markdown,.txt,text/plain,text/markdown"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void readSpecFile(f)
                  e.target.value = ""
                }}
              />
            </div>
            <Textarea
              id="spec-text"
              rows={12}
              value={spec}
              maxLength={MAX_SPEC}
              disabled={busy}
              placeholder="Paste the spec here. You can paste design screenshots too."
              onChange={(e) => setSpec(e.target.value)}
              onPaste={(e) => {
                const imgs = pastedImages(e)
                if (imgs.length) {
                  e.preventDefault()
                  addShots(imgs)
                }
              }}
              data-cy="spec-text"
            />
            <p className="text-xs text-muted-foreground">
              {spec.length.toLocaleString()} / {MAX_SPEC.toLocaleString()} characters
              {specName ? ` · from ${specName}` : ""}
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="spec-request">What should the guide cover? (optional)</Label>
            <Input
              id="spec-request"
              value={request}
              maxLength={2000}
              disabled={busy}
              placeholder="e.g. Only the approval flow, from submitting to the manager approving"
              onChange={(e) => setRequest(e.target.value)}
            />
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between">
              <Label>Design screenshots (up to {MAX_SHOTS}, optional)</Label>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => shotInput.current?.click()}
                disabled={busy || shots.length >= MAX_SHOTS}
              >
                <ImagePlus className="mr-1 size-4" /> Add
              </Button>
              <input
                ref={shotInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                onChange={(e) => {
                  addShots(Array.from(e.target.files ?? []))
                  e.target.value = ""
                }}
              />
            </div>
            {shots.length > 0 && (
              <ul className="flex flex-wrap gap-2 text-xs">
                {shots.map((f, i) => (
                  <li key={i} className="flex items-center gap-1 rounded border px-2 py-1">
                    {f.name}
                    <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setShots((s) => s.filter((_, j) => j !== i))}>
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">
              Figma or other design links can't be opened from here. Export the frames as images instead.
            </p>
          </div>

          <p className="text-xs text-muted-foreground">
            The spec, what you write above and the screenshots are sent to your organisation's AI provider. Writing a
            whole guide can take a minute or two.
          </p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || spec.trim().length < 50} data-cy="spec-generate">
            <Sparkles className="mr-1 size-4" /> {busy ? "Writing the guide…" : "Write the guide"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
