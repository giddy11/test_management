// components/browserLog/RequestDetail.tsx — one request from the browser log:
// what the page sent, what came back, the errors that followed, and ways to
// take it into your own tools (cURL, fetch, a mock for Cypress, Playwright or
// MSW) or to a coding agent (a ready prompt with the evidence, FR-20261208-422).
import { AlertTriangle, ChevronDown, Copy, FlaskConical, Terminal } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { buildAgentPrompt, kindsForRequest, requestEvidence, type PromptKind } from "@/lib/agentPrompt"
import { asCurl, asFetch, asMock, isFailed, operationName, splitUrl, type LogConsole, type LogRequest } from "@/lib/browserLog"
import { cn } from "@/lib/utils"
import { clockTime, copyText } from "./actions"
import { AgentPromptMenu } from "./AgentPromptMenu"
import { BodyView } from "./BodyView"
import { ExplainFailure } from "./ExplainFailure"
import { requestExplanation } from "./explanationCache"
import { useInspector } from "./inspectorContext"

export function StatusBadge({ r, className }: { r: LogRequest; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-9 justify-center rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold",
        r.status === 0 || r.status >= 500
          ? "bg-destructive/15 text-destructive"
          : r.status >= 400
            ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
            : r.status >= 300
              ? "bg-sky-500/15 text-sky-700 dark:text-sky-400"
              : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
        className
      )}
    >
      {r.status || "—"}
    </span>
  )
}

export function RequestDetail({ r, errors }: { r: LogRequest; errors: LogConsole[] }) {
  const { origin, path, hadQuery } = splitUrl(r.url)
  const op = operationName(r)
  const { log, ticket } = useInspector()
  // Built on click: it includes the AI explanation if one was given since.
  const agentPrompt = (kind: PromptKind) =>
    buildAgentPrompt({
      kind,
      ...(ticket?.title ? { title: ticket.title } : {}),
      evidence: {
        ...(log ? requestEvidence(log, r) : { request: r, consoleErrors: errors.map((e) => `${e.level}: ${e.message}`.slice(0, 1500)) }),
        analysis: requestExplanation(r) ?? null,
      },
    })
  const slug = path.replace(/^\/+/, "").replace(/[^\w-]+/g, "-").replace(/-+$/, "").slice(-40) || "request"

  return (
    <div className="space-y-3" data-cy="request-detail">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-bold">{r.method}</span>
          <StatusBadge r={r} />
          <span className="text-xs text-muted-foreground">
            {r.ms.toLocaleString()} ms · answered {clockTime(r.t)}
          </span>
          {op && <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 dark:text-violet-400">{op}</span>}
        </div>
        <p className="font-mono text-xs break-all">
          <span className="text-muted-foreground">{origin}</span>
          {path}
          {hadQuery && <span className="text-muted-foreground" title="The query string isn't recorded">?…</span>}
        </p>
        {r.error && <p className="text-xs text-destructive">{r.error}</p>}
      </div>

      <div className="flex flex-wrap gap-1.5">
        <AgentPromptMenu kinds={kindsForRequest(r)} build={agentPrompt} dataCy="request-agent-prompt" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" data-cy="replay-request">
              <Terminal className="mr-1 size-3.5" /> Send it again <ChevronDown className="ml-1 size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Against your own server. Headers aren't recorded, so add your sign-in token.
            </DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => copyText(asCurl(r), "cURL command")}>Copy as cURL</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copyText(asFetch(r), "fetch call")}>Copy as fetch</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => copyText(r.url.replace(/\?.*$/, ""), "Address")}>Copy the address</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" data-cy="mock-answer">
              <FlaskConical className="mr-1 size-3.5" /> Mock this answer <ChevronDown className="ml-1 size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Make a test or your local app get this exact answer, to reproduce the bug on demand.
            </DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => copyText(asMock(r, "cypress"), "Cypress intercept")}>Cypress: cy.intercept</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copyText(asMock(r, "playwright"), "Playwright route")}>Playwright: page.route</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copyText(asMock(r, "msw"), "MSW handler")}>Mock Service Worker handler</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <ExplainFailure key={`${r.t}-${r.url}`} r={r} />

      <Tabs defaultValue={isFailed(r) && r.response ? "response" : r.request ? "request" : "response"}>
        <TabsList>
          <TabsTrigger value="request" className="text-xs">
            Sent{r.request ? "" : " (none)"}
          </TabsTrigger>
          <TabsTrigger value="response" className="text-xs">
            Answer{r.response ? "" : " (none)"}
          </TabsTrigger>
          <TabsTrigger value="errors" className={cn("text-xs", errors.length && "text-destructive")}>
            Errors after{errors.length ? ` (${errors.length})` : ""}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="request">
          <BodyView
            text={r.request}
            cut={r.requestCut}
            typeName="RequestBody"
            fileName={`${slug}-request.json`}
            empty={
              r.method === "GET" || r.method === "HEAD"
                ? "A GET request sends no body."
                : "No copy of what was sent. The extension doesn't keep bodies sent to sign-in addresses, or when request copies are switched off."
            }
          />
        </TabsContent>
        <TabsContent value="response">
          <BodyView
            text={r.response}
            cut={r.responseCut}
            typeName="ResponseBody"
            fileName={`${slug}-response.json`}
            empty={
              r.status === 0
                ? "No answer came back."
                : "No copy of the answer. The extension keeps text and JSON answers only, never successful sign-in answers, and none when copies are switched off."
            }
          />
        </TabsContent>
        <TabsContent value="errors">
          {errors.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No console errors in the 3 seconds after this answer.</p>
          ) : (
            <ul className="space-y-1.5">
              {errors.map((e, i) => (
                <li key={i} className="flex gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] text-muted-foreground">
                      +{Math.max(0, e.t - r.t)} ms · {e.level}
                    </p>
                    <pre className="font-mono whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{e.message}</pre>
                  </div>
                  <Button type="button" size="icon" variant="ghost" className="size-6 shrink-0" aria-label="Copy the error" onClick={() => copyText(e.message, "Error")}>
                    <Copy className="size-3" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
