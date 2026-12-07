// modules/ai/services/ai.service.ts
// THE entry point for AI. Feature services (test-case draft, bug-report draft…)
// call generateJson / streamText here and nothing else: they never see a
// vendor SDK, a key, or a provider error.
//
// Every request goes through attempt():
//   1. resolve the key (feature pin → active key; own → organisation),
//   2. check the token balance up front — only on the organisation's key, and
//      only when the organisation meters AI use (AiCreditService),
//   3. call the provider; if that model is out of quota or rate-limited, move
//      on to the models the key's owner starred as backups,
//   4. log usage (counts only) — bookkeeping never fails the request,
//   5. on ANY failure: refund, log the error, and throw a message the user can
//      act on. A request that produced nothing usable costs nobody tokens.
import type { z } from "zod";
import {
  AiProviderError,
  type AiChatMessage,
  type AiGenerateResult,
  type AiImage,
  type AiProvider,
  type AiProviderId,
} from "../../../infrastructure/ai/aiProvider";
import { providerFor, type AiProviderResolver } from "../../../infrastructure/ai/providers";
import type { Actor } from "../../../shared/types/actor";
import { AiCredentialService, type ResolvedCredential } from "./aiCredential.service";
import { AiUsageRepository } from "../repositories/aiUsage.repository";
import type { AiFeature } from "../domain/features";
import {
  AiRequestError,
  noKeyError,
  toRequestError,
  unexpectedFormatMessage,
  UnusableReply,
  type AiKeySource,
} from "../domain/aiErrors";
import { describeRejection } from "../domain/lenient";
import { parseJson } from "../domain/parseJson";
import type { AiStatusDTO } from "../dto/ai.dto";
import type { AiCreditCharger } from "../domain/credits";
import { AiCreditService } from "./aiCredit.service";

const { env } = require("../../../config/env");

export { NO_CREDITS, type AiCharge, type AiCreditCharger } from "../domain/credits";

// ── Requests ──────────────────────────────────────────────────────────────────

export interface GenerateJsonRequest<T> {
  feature: AiFeature;
  projectId?: string | null;
  system: string;
  prompt: string;
  images?: AiImage[];
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  maxOutputTokens?: number;
  timeoutMs?: number;
  // "low" for one quick decision that must come back fast (AiGenerateRequest).
  reasoning?: "low";
  // Feature-specific wording for a reply that failed validation, matched
  // against the validation problem (e.g. a missing steps list).
  rejectionHints?: { includes: string; message: string }[];
  // Run even when the payer's token balance is empty (it is still charged
  // what's left). For callers who can't top up, e.g. a customer's report.
  allowEmptyBalance?: boolean;
}

export interface GenerateJsonResult<T> {
  data: T;
  imagesIgnored: boolean;
  provider: AiProviderId;
  model: string;
  source: AiKeySource;
  creditsCharged: number;
}

export interface StreamTextRequest {
  feature: AiFeature;
  projectId?: string | null;
  system: string;
  messages: AiChatMessage[];
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface StreamTextResult {
  text: string;
  provider: AiProviderId;
  model: string;
  source: AiKeySource;
  creditsCharged: number;
}

interface AttemptOptions {
  feature: AiFeature;
  projectId?: string | null;
  isChat: boolean;
  allowEmptyBalance?: boolean;
  // False once part of an answer has reached the caller: another model can't
  // start over then.
  canStartOver?: () => boolean;
}

type ProviderCall<R> = (
  provider: AiProvider,
  apiKey: string,
  model: string,
  server: { baseUrl?: string }
) => Promise<{ value: R; usage: AiGenerateResult }>;

const DEFAULT_JSON_TOKENS = 16_000;
const DEFAULT_CHAT_TOKENS = 8_000;

// Enough to get past a few exhausted models without outlasting the browser.
const MAX_BACKUPS = 4;
// How long a model that hit its limit is left until last.
const COOL_OFF_MS = { account: 10 * 60_000, rate_limit: 60_000 };

// Out of quota, balance or rate limit: another model or key may well work.
const isLimit = (err: unknown): err is AiProviderError & { kind: "account" | "rate_limit" } =>
  err instanceof AiProviderError && (err.kind === "account" || err.kind === "rate_limit");

// A backup whose own key or model is broken mustn't stop the ones after it.
const canTryNext = (err: unknown, isChosen: boolean) =>
  isLimit(err) || (!isChosen && err instanceof AiProviderError && (err.kind === "auth" || err.kind === "invalid_request"));

export class AiService {
  static Instance = new AiService();

  // "keyId:model" → when it is worth asking first again. Per server instance;
  // losing it only costs one more refused call.
  private readonly coolingUntil = new Map<string, number>();

  constructor(
    private readonly credentials: AiCredentialService = AiCredentialService.Instance,
    private readonly usage: AiUsageRepository = AiUsageRepository.Instance,
    private readonly providers: AiProviderResolver = providerFor,
    private readonly credits: AiCreditCharger = AiCreditService.Instance
  ) {}

  async status(actor: Actor, feature?: AiFeature): Promise<AiStatusDTO> {
    const key = await this.credentials.statusFor(actor, feature);
    const credits = key.source === "organization" ? await this.credits.statusFor(actor) : null;
    return { ...key, credits };
  }

  async generateJson<T>(actor: Actor, req: GenerateJsonRequest<T>): Promise<GenerateJsonResult<T>> {
    let imagesIgnored = false;

    const outcome = await this.attempt<T>(actor, { feature: req.feature, projectId: req.projectId, isChat: false, allowEmptyBalance: req.allowEmptyBalance }, async (provider, apiKey, model, server) => {
      let images = req.images ?? [];
      imagesIgnored = false; // a backup model may read what the last one couldn't
      const send = (prompt: string, pictures: AiImage[]) =>
        provider.generate(apiKey, {
          model,
          ...server,
          system: req.system,
          prompt,
          images: pictures,
          schemaName: req.schemaName,
          jsonSchema: req.jsonSchema,
          maxOutputTokens: req.maxOutputTokens ?? DEFAULT_JSON_TOKENS,
          timeoutMs: req.timeoutMs,
          ...(req.reasoning ? { reasoning: req.reasoning } : {}),
        });

      // A model that can't see: retry the SAME request without the images,
      // and say so (imagesIgnored) so the UI can tell the person.
      const ask = async (prompt: string) => {
        try {
          return await send(prompt, images);
        } catch (err) {
          const visionProblem =
            err instanceof AiProviderError &&
            (err.kind === "invalid_request" || /image|vision|multimodal|modalit|pdf|document/i.test(err.detail));
          if (!images.length || !visionProblem) throw err;
          images = [];
          imagesIgnored = true;
          return send(prompt, []);
        }
      };

      const check = (reply: AiGenerateResult) => {
        const json = parseJson(reply.text);
        const parsed = req.schema.safeParse(json);
        return parsed.success
          ? ({ ok: true, data: parsed.data } as const)
          : ({ ok: false, problem: describeRejection(json, json === undefined ? null : parsed.error) } as const);
      };

      let result = await ask(req.prompt);
      let checked = check(result);
      if (!checked.ok) {
        // ONE retry, telling the model what was wrong. Both replies are billed.
        const again = await ask(
          `${req.prompt}\n\nYour previous reply could not be used because ${checked.problem}. ` +
            `Reply again with only the JSON object, with every field present.`
        );
        result = {
          text: again.text,
          inputTokens: result.inputTokens + again.inputTokens,
          outputTokens: result.outputTokens + again.outputTokens,
        };
        checked = check(result);
      }
      if (!checked.ok) {
        if (!env.isProduction) {
          console.warn(`[ai] rejected reply (${req.feature}): ${checked.problem} — ${result.text.slice(0, 300)}`);
        }
        const hint = req.rejectionHints?.find((h) => checked.problem.includes(h.includes));
        throw new UnusableReply(
          result,
          "invalid_output",
          new AiRequestError(hint?.message ?? unexpectedFormatMessage(model), 502, "bad_output")
        );
      }
      return { value: checked.data, usage: result };
    });

    return { data: outcome.value, imagesIgnored, ...outcome.meta };
  }

  async streamText(actor: Actor, req: StreamTextRequest, onText: (delta: string) => void): Promise<StreamTextResult> {
    let started = false;
    const options = { feature: req.feature, projectId: req.projectId, isChat: true, canStartOver: () => !started };
    const outcome = await this.attempt<string>(actor, options, async (provider, apiKey, model, server) => {
      const usage = await provider.stream(
        apiKey,
        {
          model,
          ...server,
          system: req.system,
          messages: req.messages,
          maxOutputTokens: req.maxOutputTokens ?? DEFAULT_CHAT_TOKENS,
          timeoutMs: req.timeoutMs,
        },
        (delta) => {
          started = true;
          onText(delta);
        }
      );
      return { value: usage.text, usage };
    });
    return { text: outcome.value, ...outcome.meta };
  }

  // ── The shared request lifecycle ────────────────────────────────────────────

  private async attempt<R>(actor: Actor, opts: AttemptOptions, call: ProviderCall<R>) {
    const resolved = await this.credentials.resolveFor(actor, opts.feature);
    if (!resolved || !actor.organizationId) throw noKeyError();
    const chosen: ResolvedCredential = { ...resolved, model: (opts.isChat && resolved.chatModel) || resolved.model };

    // Tokens are spent only on the organisation's key; a user's own key is never charged.
    // Backups belong to the same owner, so this holds whichever model answers.
    const charge =
      chosen.source === "organization"
        ? await this.credits.charge(actor, opts.feature, { projectId: opts.projectId ?? null, allowEmpty: opts.allowEmptyBalance })
        : null;

    let backups: ResolvedCredential[] | null = null;
    const loadBackups = async () =>
      (backups ??= (await this.credentials.backupsFor(actor, chosen)).filter((b) => !this.isCooling(b)).slice(0, MAX_BACKUPS));
    // Known to be out: start on a backup and leave the chosen model until last.
    const queue = this.isCooling(chosen) ? [...(await loadBackups()), chosen] : [chosen];
    let chosenError: unknown;

    for (let i = 0; ; i++) {
      const credential = queue[i];
      const { provider, model, source } = credential;
      const started = Date.now();
      const record = (status: "ok" | "error", usage: AiGenerateResult | null, errorKind: string | null, superseded = false) =>
        this.usage
          .create({
            organizationId: actor.organizationId as string,
            userId: actor.id,
            keySource: source,
            credentialId: credential.keyId,
            provider,
            model,
            feature: opts.feature,
            projectId: opts.projectId ?? null,
            inputTokens: usage?.inputTokens ?? 0,
            outputTokens: usage?.outputTokens ?? 0,
            status,
            errorKind,
            superseded,
            durationMs: Date.now() - started,
          })
          // Bookkeeping must never fail the request it describes.
          .catch((e: unknown) => console.error("[ai] usage log failed:", e instanceof Error ? e.message : e));

      try {
        const { value, usage } = await call(
          this.providers(provider),
          credential.apiKey,
          model,
          credential.baseUrl ? { baseUrl: credential.baseUrl } : {}
        );
        this.coolingUntil.delete(this.slot(credential));
        await record("ok", usage, null);
        // What the request really used (a retried reply counts both), taken from
        // the person's balance now that it is known.
        const tokensUsed = charge ? await charge.settle(usage.inputTokens + usage.outputTokens) : 0;
        return { value, meta: { provider, model, source, creditsCharged: tokensUsed } };
      } catch (err) {
        const isChosen = credential === chosen;
        if (isChosen) chosenError = err;
        if (isLimit(err)) this.coolingUntil.set(this.slot(credential), Date.now() + COOL_OFF_MS[err.kind]);

        const mayMoveOn = canTryNext(err, isChosen) && (opts.canStartOver?.() ?? true);
        if (mayMoveOn && isChosen && backups === null) queue.push(...(await loadBackups()));
        const next = mayMoveOn ? queue[i + 1] : undefined;

        const errorKind =
          err instanceof UnusableReply ? err.errorKind : err instanceof AiProviderError ? err.kind : "unknown";
        await record("error", err instanceof UnusableReply ? err.result : null, errorKind, !!next);
        const where = `provider=${provider} model=${model} key=${credential.keyId} source=${source}`;
        if (next) {
          console.warn(`[ai] ${opts.feature}: ${errorKind} on ${where}; trying ${next.provider} ${next.model}`);
          continue;
        }

        // Out of options: say why the CHOSEN model failed, not the last backup.
        const exhausted = mayMoveOn && chosenError !== undefined;
        let mapped = exhausted ? toRequestError(chosenError, chosen) : toRequestError(err, credential);
        if (exhausted && i > 0) {
          const message = `${mapped.message} The backup models you starred couldn't run it either.`;
          mapped = new AiRequestError(message, mapped.statusCode, mapped.reason, mapped.provider);
        }
        console.warn(
          `[ai] ${opts.feature} failed (${mapped.reason}) user=${actor.id} org=${actor.organizationId} ${where}` +
            (mapped.provider ? ` status=${mapped.provider.status ?? "-"} detail=${mapped.provider.message}` : "")
        );
        throw mapped;
      }
    }
  }

  private slot(c: ResolvedCredential): string {
    return `${c.keyId}:${c.model}`;
  }

  private isCooling(c: ResolvedCredential): boolean {
    return (this.coolingUntil.get(this.slot(c)) ?? 0) > Date.now();
  }
}
