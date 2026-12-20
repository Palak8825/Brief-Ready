import { EMPTY_EDITS, type BriefEdits } from "./brief-doc";
import type { AnalyzeResponse } from "./types";

/** Autosaved work: the request, its analysis and the user's edits. */
export interface Draft {
  version: 2;
  request: string;
  analysis: AnalyzeResponse | null;
  edits: BriefEdits;
}

/** Bump the version (and key) when the saved shape changes; old drafts are then ignored. */
export const DRAFT_KEY = "briefready:draft:v2";

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function looksLikeEdits(v: unknown): v is BriefEdits {
  return (
    isObject(v) &&
    isObject(v.text) &&
    isObject(v.checked) &&
    Array.isArray(v.hidden) &&
    Array.isArray(v.added) &&
    isObject(v.questionText) &&
    isObject(v.included) &&
    Array.isArray(v.removedQuestions) &&
    Array.isArray(v.addedQuestions) &&
    typeof v.nextId === "number"
  );
}

function looksLikeAnalysis(v: unknown): v is AnalyzeResponse {
  return (
    isObject(v) &&
    Array.isArray(v.items) &&
    Array.isArray(v.checklist) &&
    Array.isArray(v.questions) &&
    Array.isArray(v.project) &&
    Array.isArray(v.notUsed)
  );
}

/** Returns null when there is no draft, or it is unreadable or from another version. */
export function loadDraft(storage: DraftStorage | null): Draft | null {
  try {
    const raw = storage?.getItem(DRAFT_KEY);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (!isObject(v) || v.version !== 2 || typeof v.request !== "string") return null;
    const analysis = looksLikeAnalysis(v.analysis) ? v.analysis : null;
    const edits = analysis && looksLikeEdits(v.edits) ? v.edits : EMPTY_EDITS;
    return { version: 2, request: v.request, analysis, edits };
  } catch {
    return null;
  }
}

/** Returns false when storage is unavailable or full. */
export function saveDraft(storage: DraftStorage | null, draft: Omit<Draft, "version">): boolean {
  try {
    if (!storage) return false;
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 2, ...draft } satisfies Draft));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(storage: DraftStorage | null): void {
  try {
    storage?.removeItem(DRAFT_KEY);
  } catch {
    // Nothing to do: the draft simply stays.
  }
}

/** localStorage, or null where it is missing or blocked. */
export function browserStorage(): DraftStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
