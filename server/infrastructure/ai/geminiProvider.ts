// infrastructure/ai/geminiProvider.ts
// Google Gemini adapter (Gemini Developer API, @google/genai). Structured
// output via responseJsonSchema; chat via generateContentStream, whose usage
// metadata is a running total (the last chunk is the bill).
import {
  ApiError,
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type GenerateContentResponse,
  type Part,
  type ThinkingConfig,
} from "@google/genai";
import {
  AiProviderError,
  isAccountProblem,
  kindFromStatus,
  messageOf,
  type AiChatRequest,
  type AiGenerateRequest,
  type AiGenerateResult,
  type AiImage,
  type AiModelInfo,
  type AiProvider,
  type AiSpeechRequest,
  type AiSpeechResult,
} from "./aiProvider";

const { env } = require("../../config/env");

function clientFor(apiKey: string, timeoutMs?: number): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    // attempts includes the original request: 2 = one retry, like the others.
    httpOptions: { timeout: timeoutMs ?? env.ai.requestTimeoutMs, retryOptions: { attempts: 2 } },
  });
}

export function normalise(err: unknown): AiProviderError {
  if (err instanceof AiProviderError) return err;
  const message = messageOf(err);
  if (err instanceof ApiError) {
    // Gemini reports a bad key as 400 "API key not valid", not 401.
    if (!isAccountProblem(err.status, message) && /api[ _-]?key/i.test(message) && err.status === 400) {
      return new AiProviderError("auth", message, err.status);
    }
    return new AiProviderError(kindFromStatus(err.status, message), message, err.status);
  }
  return new AiProviderError("unavailable", message);
}

export function userParts(prompt: string, images: AiImage[] = []): Part[] {
  return [{ text: prompt }, ...images.map((img): Part => ({ inlineData: { mimeType: img.mimeType, data: img.data } }))];
}

const BLOCKED_FINISH = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);

function checkResponse(response: GenerateContentResponse | undefined): void {
  const blockReason = response?.promptFeedback?.blockReason;
  if (blockReason) throw new AiProviderError("refused", `blockReason=${blockReason}`);
  const finish = response?.candidates?.[0]?.finishReason as string | undefined;
  if (finish && BLOCKED_FINISH.has(finish)) throw new AiProviderError("refused", `finishReason=${finish}`);
  if (finish === "MAX_TOKENS") throw new AiProviderError("truncated", "finishReason=MAX_TOKENS");
}

function tokensOf(response: GenerateContentResponse | undefined) {
  const u = response?.usageMetadata;
  return {
    inputTokens: u?.promptTokenCount ?? 0,
    // Thinking models bill their reasoning as output.
    outputTokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
  };
}

// Gemini 3 and later think at a high level unless told otherwise, which on a
// big request (a screenshot and a page outline) can take minutes. For a
// "low" request: Gemini 3+ gets the LOW thinking level, 2.5 a small token
// budget (2.5 Pro can't go below 128, Flash-Lite below 512, so 1024 suits all
// of them). Older models and aliases like gemini-flash-latest keep their
// defaults, since a setting they don't take fails the request.
export function thinkingFor(model: string, reasoning: AiGenerateRequest["reasoning"]): ThinkingConfig | undefined {
  if (reasoning !== "low") return undefined;
  const m = /^gemini-(\d+)(?:\.(\d+))?(?![\d.])/.exec(model);
  if (!m) return undefined;
  const major = Number(m[1]);
  const minor = Number(m[2] ?? 0);
  if (major >= 3) return { thinkingLevel: ThinkingLevel.LOW };
  if (major === 2 && minor >= 5) return { thinkingBudget: 1024 };
  return undefined;
}

async function generateOnce(apiKey: string, r: AiGenerateRequest, thinkingConfig?: ThinkingConfig): Promise<AiGenerateResult> {
  const response = await clientFor(apiKey, r.timeoutMs).models.generateContent({
    model: r.model,
    contents: [{ role: "user", parts: userParts(r.prompt, r.images) }],
    config: {
      systemInstruction: r.system,
      responseMimeType: "application/json",
      responseJsonSchema: r.jsonSchema,
      maxOutputTokens: r.maxOutputTokens,
      ...(thinkingConfig ? { thinkingConfig } : {}),
    },
  });
  checkResponse(response);
  return { text: response.text ?? "", ...tokensOf(response) };
}

// The sample rate Gemini's speech models answer in, unless the reply says otherwise.
const DEFAULT_SPEECH_RATE = 24_000;

// "audio/L16;codec=pcm;rate=24000" → 24000.
export function sampleRateOf(mimeType: string | undefined): number {
  const m = /rate=(\d{4,6})/i.exec(mimeType ?? "");
  return m ? Number(m[1]) : DEFAULT_SPEECH_RATE;
}

// What goes in front of the words. The model is told how to read them, which it does not say aloud.
export const SPEECH_STYLE = "Say in a clear, natural, steady voice: ";

async function speakOnce(apiKey: string, r: AiSpeechRequest): Promise<AiSpeechResult> {
  const response = await clientFor(apiKey, r.timeoutMs).models.generateContent({
    model: r.model,
    contents: [{ role: "user", parts: [{ text: SPEECH_STYLE + r.text }] }],
    config: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: r.voice } } },
    },
  });
  checkResponse(response);
  const part = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData?.data) {
    // The speech models sometimes answer with text instead of sound; asking again usually works.
    throw new AiProviderError("unavailable", "no audio in the reply");
  }
  return {
    pcm: Buffer.from(part.inlineData.data, "base64"),
    sampleRate: sampleRateOf(part.inlineData.mimeType),
    ...tokensOf(response),
  };
}

const NOT_CHAT = /(tts|image|audio|embedding|live|native-audio|robotics|computer-use)/;

export function isChatModel(id: string, supportedActions: string[] | undefined): boolean {
  return id.startsWith("gemini") && !!supportedActions?.includes("generateContent") && !NOT_CHAT.test(id);
}

export const geminiProvider: AiProvider = {
  id: "gemini",

  async generate(apiKey: string, r: AiGenerateRequest): Promise<AiGenerateResult> {
    const thinking = thinkingFor(r.model, r.reasoning);
    try {
      return await generateOnce(apiKey, r, thinking);
    } catch (err) {
      // A model that doesn't take that thinking setting: ask once more with the
      // model's own default rather than fail the request.
      if (thinking && err instanceof ApiError && err.status === 400 && /thinking/i.test(err.message)) {
        try {
          return await generateOnce(apiKey, r);
        } catch (again) {
          throw normalise(again);
        }
      }
      throw normalise(err);
    }
  },

  async speak(apiKey: string, r: AiSpeechRequest): Promise<AiSpeechResult> {
    try {
      return await speakOnce(apiKey, r);
    } catch (err) {
      throw normalise(err);
    }
  },

  async stream(apiKey: string, r: AiChatRequest, onText: (delta: string) => void): Promise<AiGenerateResult> {
    try {
      const contents: Content[] = r.messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));
      const stream = await clientFor(apiKey, r.timeoutMs).models.generateContentStream({
        model: r.model,
        contents,
        config: { systemInstruction: r.system, maxOutputTokens: r.maxOutputTokens },
      });
      let text = "";
      let last: GenerateContentResponse | undefined;
      for await (const chunk of stream) {
        last = chunk;
        checkResponse(chunk);
        const delta = chunk.text;
        if (delta) {
          text += delta;
          onText(delta);
        }
      }
      return { text, ...tokensOf(last) };
    } catch (err) {
      throw normalise(err);
    }
  },

  async listModels(apiKey: string): Promise<AiModelInfo[]> {
    try {
      const models: AiModelInfo[] = [];
      for await (const m of await clientFor(apiKey, 30_000).models.list()) {
        const id = (m.name ?? "").replace(/^models\//, "");
        if (isChatModel(id, m.supportedActions)) models.push({ id, label: m.displayName || id });
      }
      return models;
    } catch (err) {
      throw normalise(err);
    }
  },
};
