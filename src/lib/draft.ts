import { EMPTY_EDITS, type BriefEdits } from "./brief-doc";
import { EMPTY_REPLIES, type ReplyState } from "./reply";
import type { AnalyzeResponse } from "./types";

/** Autosaved work: the request, its analysis, the user's edits and matched client replies. */
export interface Draft {
  version: 3;
  request: string;
  analysis: AnalyzeResponse | null;
  edits: BriefEdits;
  replies: ReplyState;
}

/** Bump the version (and key) when the saved shape changes; migrate or ignore older drafts. */
export const DRAFT_KEY = "briefready:draft:v3";
/** v2 (2C–2D): same as v3 without replies. Migrated on load, removed on the next save. */
export const LEGACY_DRAFT_KEY = "briefready:draft:v2";

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function looksLikeEdits(v: unknown): v is BriefEdits {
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

export function looksLikeAnalysis(v: unknown): v is AnalyzeResponse {
  return (
    isObject(v) &&
    Array.isArray(v.items) &&
    Array.isArray(v.checklist) &&
    Array.isArray(v.questions) &&
    Array.isArray(v.project) &&
    Array.isArray(v.notUsed)
  );
}

export function looksLikeReplies(v: unknown): v is ReplyState {
  return (
    isObject(v) &&
    Array.isArray(v.texts) &&
    v.texts.every((t) => typeof t === "string") &&
    Array.isArray(v.sentences) &&
    Array.isArray(v.proposals) &&
    v.proposals.every((p) => isObject(p) && typeof p.id === "string" && typeof p.state === "string" && isObject(p.offsets)) &&
    (v.last === null || isObject(v.last)) &&
    typeof v.logLength === "number" &&
    typeof v.nextProposal === "number"
  );
}

/**
 * Drafts saved before questions stopped being built from unused sentences
 * still hold "Could you clarify: …" questions with no decision: dropped.
 */
export function withoutNotUsedQuestions(analysis: AnalyzeResponse): AnalyzeResponse {
  const questions = analysis.questions.filter((q) => q.kind !== "not_used");
  return questions.length === analysis.questions.length ? analysis : { ...analysis, questions };
}

function parse(raw: string | null | undefined, version: 2 | 3): Draft | null {
  if (!raw) return null;
  const v: unknown = JSON.parse(raw);
  if (!isObject(v) || v.version !== version || typeof v.request !== "string") return null;
  const analysis = looksLikeAnalysis(v.analysis) ? withoutNotUsedQuestions(v.analysis) : null;
  const edits = analysis && looksLikeEdits(v.edits) ? v.edits : EMPTY_EDITS;
  const replies = version === 3 && analysis && looksLikeReplies(v.replies) ? v.replies : EMPTY_REPLIES;
  return { version: 3, request: v.request, analysis, edits, replies };
}

/**
 * Returns null when there is no draft, or it is unreadable or from an unknown
 * version. A v2 draft is migrated (no replies yet).
 */
export function loadDraft(storage: DraftStorage | null): Draft | null {
  try {
    return parse(storage?.getItem(DRAFT_KEY), 3) ?? parse(storage?.getItem(LEGACY_DRAFT_KEY), 2);
  } catch {
    return null;
  }
}

/** Returns false when storage is unavailable or full. */
export function saveDraft(storage: DraftStorage | null, draft: Omit<Draft, "version">): boolean {
  try {
    if (!storage) return false;
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 3, ...draft } satisfies Draft));
    storage.removeItem(LEGACY_DRAFT_KEY);
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(storage: DraftStorage | null): void {
  try {
    storage?.removeItem(DRAFT_KEY);
    storage?.removeItem(LEGACY_DRAFT_KEY);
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
