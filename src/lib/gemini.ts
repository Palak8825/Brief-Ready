import { ApiError, GoogleGenAI, type Schema } from "@google/genai";
import { geminiResponseSchema } from "./schema";
import { SYSTEM_INSTRUCTION } from "./prompt";

/** Server-only. Never import this module from client components. */

/**
 * Model id and structured-output support checked 2026-12-20 at
 * https://aistudio.google.com/docs/models/gemini-3.5-flash-lite (see DEVLOG).
 * Override with the GEMINI_MODEL env var.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
/** Per attempt: every call starts its own timer. */
export const GEMINI_TIMEOUT_MS = 25_000;

export type ModelCallErrorKind = "quota" | "timeout" | "upstream";

export class ModelCallError extends Error {
  constructor(readonly kind: ModelCallErrorKind, readonly upstreamStatus?: number) {
    super(`Model call failed: ${kind}`);
    this.name = "ModelCallError";
  }
}

/** Sends the prompt (numbered sentences, plus items for the review) and returns the raw JSON text. */
export type ModelCall = (prompt: string) => Promise<string>;

export interface CallSpec {
  systemInstruction: string;
  responseSchema: Schema;
}

export const EXTRACTION_SPEC: CallSpec = {
  systemInstruction: SYSTEM_INSTRUCTION,
  responseSchema: geminiResponseSchema,
};

/** One structured-output call, temperature 0, with its own 25s timeout. */
export function createGeminiCall(apiKey: string, model: string, spec: CallSpec = EXTRACTION_SPEC): ModelCall {
  const ai = new GoogleGenAI({ apiKey });

  return async (prompt) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: spec.systemInstruction,
          responseMimeType: "application/json",
          responseSchema: spec.responseSchema,
          temperature: 0,
          abortSignal: controller.signal,
        },
      });
      return response.text ?? "";
    } catch (error) {
      if (controller.signal.aborted) throw new ModelCallError("timeout");
      if (error instanceof ApiError) {
        throw new ModelCallError(error.status === 429 ? "quota" : "upstream", error.status);
      }
      throw new ModelCallError("upstream");
    } finally {
      clearTimeout(timer);
    }
  };
}
