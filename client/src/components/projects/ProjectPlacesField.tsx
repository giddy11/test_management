// components/projects/ProjectPlacesField.tsx
// Where a project lives: its websites and git repositories, on the project
// page. The browser extension and the VS Code extension pick this project
// automatically on those sites and in those repositories, and warn before
// anything is filed in it from somewhere else; "Run with AI" only tests the
// listed websites. Team leads (or project.manageall) edit them; the server
// normalises what's typed (server/modules/project/domain/projectPlaces.ts).
import { useState } from "react"
import { Pencil } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useUpdateProject } from "@/hooks/useProjects"
import { ApiError } from "@/transport/http"

interface Props {
  projectId: string
  sites: string[]
  repositories: string[]
  canManage: boolean
}

const lines = (text: string) =>
  text
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)

export function ProjectPlacesField({ projectId, sites, repositories, canManage }: Props) {
  const updateProject = useUpdateProject()
  const [editing, setEditing] = useState(false)
  const [sitesText, setSitesText] = useState("")
  const [reposText, setReposText] = useState("")

  if (!canManage && !sites.length && !repositories.length) return null

  const startEditing = () => {
    setSitesText(sites.join("\n"))
    setReposText(repositories.join("\n"))
    setEditing(true)
  }

  const save = () => {
    updateProject.mutate(
      { id: projectId, payload: { sites: lines(sitesText), repositories: lines(reposText) } },
      {
        onSuccess: () => {
          toast.success("Websites and repositories saved")
          setEditing(false)
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save them"),
      }
    )
  }

  if (editing) {
    return (
      <form
        className="mt-2 grid max-w-3xl gap-3 rounded-md border p-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="project-sites">Websites</Label>
          <Textarea
            id="project-sites"
            rows={3}
            value={sitesText}
            onChange={(e) => setSitesText(e.target.value)}
            placeholder={"app.example.com\nstaging.example.com\n*.example.com\nlocalhost:3000"}
          />
          <p className="text-xs text-muted-foreground">
            One per line. <code>*.example.com</code> covers every subdomain. Without a port, any port matches.
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="project-repos">Git repositories</Label>
          <Textarea
            id="project-repos"
            rows={3}
            value={reposText}
            onChange={(e) => setReposText(e.target.value)}
            placeholder={"github.com/acme/portal\ngit@gitlab.com:acme/api.git"}
          />
          <p className="text-xs text-muted-foreground">One per line, as a web address or the git remote.</p>
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-2">
          The browser and VS Code extensions pick this project by themselves on these websites and in these
          repositories, and warn before something is filed here from anywhere else. "Run with AI" only tests
          these websites. Leave both empty to not check.
        </p>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" size="sm" disabled={updateProject.isPending}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      </form>
    )
  }

  const list = (items: string[]) => (items.length ? items.join(", ") : "Not set")
  return (
    <div className="space-y-0.5" data-cy="project-places">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span>
          Websites: <span className="text-foreground">{list(sites)}</span>
          {" · "}
          Repositories: <span className="text-foreground">{list(repositories)}</span>
        </span>
        {canManage && (
          <Button
            variant="ghost"
            size="icon"
            className="size-6 p-0"
            aria-label="Change the project's websites and repositories"
            onClick={startEditing}
          >
            <Pencil className="size-3" />
          </Button>
        )}
      </div>
      {canManage && !sites.length && !repositories.length && (
        <p className="text-xs text-muted-foreground">
          Add them so the browser and VS Code extensions pick this project by themselves, and warn when someone
          is about to file something here from another site or repository.
        </p>
      )}
    </div>
  )
}
