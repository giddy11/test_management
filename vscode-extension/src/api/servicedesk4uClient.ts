// src/api/servicedesk4uClient.ts
// The ServiceDesk4u API, as the extension uses it. Plain fetch (Node 20+), no
// dependencies. Tokens are handed in by the caller — the VS Code shell keeps
// them in SecretStorage, the CLI in environment variables.

export interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  statusCode: number;
  // On an AI failure: { reason: "unreachable" | "busy" | "bad_output" | ... }.
  data: (T & { reason?: string }) | null;
  errors: { field: string; message: string }[];
}

export class ServiceDesk4uApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly errors: { field: string; message: string }[] = [],
    // Why an AI request failed (the server's reason), when it says.
    readonly reason?: string
  ) {
    super(message);
    this.name = "ServiceDesk4uApiError";
  }
}

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
}

export interface ClientOptions {
  baseUrl: string; // e.g. https://api.example.com (no /api/v1)
  tokens: Tokens;
  clientVersion?: string;
  // Called after a refresh, so the caller can store the new tokens.
  onTokens?: (tokens: Tokens) => void | Promise<void>;
  timeoutMs?: number;
}

export interface AgentHistoryEntry {
  action: string;
  path: string;
  pattern: string;
  startLine: number;
  thought: string;
  note: string;
  observation: string;
}

export interface AgentStepBody {
  projectId: string;
  request: string;
  repository: { name: string; tree: string };
  history: AgentHistoryEntry[];
  outline: { overviewWritten: boolean; sections: { id: string; title: string; checks: string[] }[] };
  maxSteps: number;
  // Refreshing an existing guide after the code changed.
  update?: { mode: "refresh" | "extend"; changedFiles: string[]; currentGuide: string };
}

export interface GuideDrift {
  checkedAt: string;
  baseCommit: string | null;
  headCommit: string;
  branch: string | null;
  changedFiles: string[];
  affectedChecks: string[];
}

export interface GuideListItem {
  id: string;
  projectId: string;
  title: string;
  status: "draft" | "published";
  checkCount: number;
  drift: GuideDrift | null;
  sourceCommit: string | null;
  sourceRepository: string | null;
}

export interface GuideDetail extends GuideListItem {
  feature: string | null;
  content: { sections: { id: string; title: string; checks: { id: string; title: string }[] }[]; [key: string]: unknown };
  source: Record<string, unknown> | null;
  permissions: { canEdit: boolean; canManage: boolean; canTick: boolean };
}

export interface AgentStepReply {
  step: {
    thought: string;
    action: "list_dir" | "read_file" | "grep" | "write_overview" | "write_section" | "finish";
    path: string;
    pattern: string;
    startLine: number;
    payload: string;
    note: string;
  };
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  model: string;
  creditsCharged: number;
}

export interface CreateGuideBody {
  projectId: string;
  title: string;
  feature?: string | null;
  content: unknown;
  source?: unknown;
}

export class ServiceDesk4uClient {
  private tokens: Tokens;

  constructor(private readonly opts: ClientOptions) {
    this.tokens = opts.tokens;
  }

  static async login(baseUrl: string, email: string, password: string): Promise<Tokens> {
    const res = await fetch(`${trim(baseUrl)}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const body = (await res.json().catch(() => null)) as ApiEnvelope<{ tokens: Tokens }> | null;
    if (!res.ok || !body?.data?.tokens) throw new ServiceDesk4uApiError(body?.message ?? `Sign-in failed (${res.status})`, res.status);
    return body.data.tokens;
  }

  agentStep(body: AgentStepBody, signal?: AbortSignal): Promise<AgentStepReply> {
    return this.call<AgentStepReply>("POST", "/api/v1/test-guides/agent/step", body, { signal, timeoutMs: 240_000 });
  }

  createGuide(body: CreateGuideBody): Promise<{ id: string; projectId: string; title: string }> {
    return this.call("POST", "/api/v1/test-guides", body);
  }

  updateGuide(id: string, body: { content: unknown; source?: unknown }): Promise<{ id: string; title: string }> {
    return this.call("PATCH", `/api/v1/test-guides/${id}`, body);
  }

  listGuides(projectId: string): Promise<GuideListItem[]> {
    return this.call("GET", `/api/v1/test-guides?projectId=${encodeURIComponent(projectId)}&limit=100`);
  }

  getGuide(id: string): Promise<GuideDetail> {
    return this.call("GET", `/api/v1/test-guides/${id}`);
  }

  reportDrift(id: string, body: { headCommit: string; branch?: string; changedFiles: string[] }): Promise<GuideDetail> {
    return this.call("PUT", `/api/v1/test-guides/${id}/drift`, body);
  }

  listProjects(): Promise<{ id: string; name: string }[]> {
    return this.call("GET", "/api/v1/projects?limit=100");
  }

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { signal?: AbortSignal; timeoutMs?: number } = {},
    retried = false
  ): Promise<T> {
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? this.opts.timeoutMs ?? 60_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await fetch(`${trim(this.opts.baseUrl)}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.tokens.accessToken}`,
          ...(this.opts.clientVersion ? { "X-ServiceDesk4u-Client": this.opts.clientVersion } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (opts.signal?.aborted) throw new ServiceDesk4uApiError("Cancelled", 0);
      throw new ServiceDesk4uApiError(`Could not reach ServiceDesk4u: ${e instanceof Error ? e.message : String(e)}`, 0);
    }

    if (res.status === 401 && !retried && (await this.refresh())) {
      return this.call<T>(method, path, body, opts, true);
    }
    const envelope = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
    if (!res.ok || !envelope?.success) {
      const reason = typeof envelope?.data?.reason === "string" ? envelope.data.reason : undefined;
      throw new ServiceDesk4uApiError(envelope?.message ?? `Request failed (${res.status})`, res.status, envelope?.errors ?? [], reason);
    }
    return envelope.data as T;
  }

  private async refresh(): Promise<boolean> {
    if (!this.tokens.refreshToken) return false;
    const res = await fetch(`${trim(this.opts.baseUrl)}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: this.tokens.refreshToken }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as ApiEnvelope<{ tokens: Tokens }> | null;
    if (!res?.ok || !body?.data?.tokens) return false;
    this.tokens = body.data.tokens;
    await this.opts.onTokens?.(this.tokens);
    return true;
  }
}

const trim = (url: string) => url.replace(/\/+$/, "");
