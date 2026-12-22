import { toPublicError } from "@/lib/analyze";
import { createGeminiImageCall, DEFAULT_GEMINI_MODEL, fallbackModelFor, type ModelCall } from "@/lib/gemini";
import { geminiScreenshotSchema, readScreenshot, SCREENSHOT_INSTRUCTION, ScreenshotError, sniffImage } from "@/lib/screenshot";
import { checkScreenshotFile, MAX_SCREENSHOT_BYTES, SCREENSHOT_ERRORS, type ScreenshotProblem, type ScreenshotResponse } from "@/lib/screenshot-limits";
import { rateLimit } from "@/lib/rate-limit";
import type { AnalyzeErrorResponse } from "@/lib/types";

// One model call plus one retry, inside SCREENSHOT_BUDGET_MS (55s).
export const maxDuration = 60;

const STATUS: Record<ScreenshotProblem, number> = { too_large: 413, wrong_type: 415, count: 400, unreadable: 422, not_chat: 422 };

function errorResponse(status: number, error: string): Response {
  return Response.json({ error } satisfies AnalyzeErrorResponse, { status });
}
const problem = (p: ScreenshotProblem) => errorResponse(STATUS[p], SCREENSHOT_ERRORS[p]);

/** Swappable in tests: the model call for one image. */
export const imageCall = {
  create: (apiKey: string, model: string, image: { data: string; mimeType: string }): ModelCall =>
    createGeminiImageCall(apiKey, model, image, { systemInstruction: SCREENSHOT_INSTRUCTION, responseSchema: geminiScreenshotSchema }),
};

/**
 * POST multipart/form-data with one file field "image" (PNG or JPG, at most
 * 4 MB). Returns the chat text for the request box; analyses nothing. The
 * image is only held in memory for this request.
 */
export async function POST(request: Request): Promise<Response> {
  // Per-IP limit first: a limited request is neither read nor sent to Gemini.
  const limited = rateLimit(request, "read-screenshot");
  if (limited) return limited;

  // Refuse an oversized body before reading it (the header can be absent; the file size is checked again below).
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_SCREENSHOT_BYTES + 64 * 1024) return problem("too_large");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorResponse(400, "Send the screenshot as form data with one field \"image\".");
  }
  const files = form.getAll("image").filter((v): v is File => typeof v !== "string");
  if (files.length !== 1) return problem("count");
  const [file] = files;
  const labelled = checkScreenshotFile(file);
  if (labelled) return problem(labelled);

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX_SCREENSHOT_BYTES) return problem("too_large");
  const mimeType = sniffImage(bytes);
  if (!mimeType) return problem("wrong_type");

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return errorResponse(500, "Server not configured");
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

  try {
    const image = { data: Buffer.from(bytes).toString("base64"), mimeType };
    const call = imageCall.create(apiKey, model, image);
    // The one transient retry goes to this model instead, with the same image.
    const fallbackModel = fallbackModelFor(model);
    const fallback = fallbackModel ? imageCall.create(apiKey, fallbackModel, image) : null;
    const result: ScreenshotResponse = await readScreenshot(call, fallback);
    return Response.json(result);
  } catch (error) {
    if (error instanceof ScreenshotError) return problem(error.problem);
    const publicError = toPublicError(error);
    // Log only the error's message: no image, no text, no key.
    console.error("read-screenshot failed:", error instanceof Error ? error.message : "unknown error");
    return errorResponse(publicError.status, publicError.message);
  }
}
