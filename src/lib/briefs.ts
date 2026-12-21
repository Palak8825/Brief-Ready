import { buildBriefDoc, EMPTY_EDITS, projectName, type BriefDoc, type BriefEdits } from "./brief-doc";
import { loadDraft, looksLikeAnalysis, looksLikeEdits, looksLikeReplies, withoutNotUsedQuestions, DRAFT_KEY, LEGACY_DRAFT_KEY, type DraftStorage } from "./draft";
import { isExampleRequest } from "./example";
import { EMPTY_REPLIES, withReplies, type ReplyState } from "./reply";
import type { AnalyzeResponse } from "./types";

/**
 * "My briefs": every analysed request, saved only in this browser
 * (localStorage, no accounts, no server). Pure functions over a BriefStore,
 * plus read / write helpers that take the storage as an argument.
 */

export interface SavedBrief {
  id: string;
  title: string;
  /** ISO timestamps. */
  createdAt: string;
  updatedAt: string;
  request: string;
  analysis: AnalyzeResponse;
  edits: BriefEdits;
  /** Matched client replies, including your Accept / Reject decisions on each proposed update. */
  replies: ReplyState;
  /** When "Copy client message" was last pressed: the questions went out. */
  messageCopiedAt?: string;
  /** When the last client reply was matched. */
  lastReplyAt?: string;
}

export interface BriefStore {
  version: 4;
  /** The brief open on the main page; null while a new request is being written. */
  currentId: string | null;
  /** A new request typed but not analysed yet. */
  pendingRequest: string;
  briefs: SavedBrief[];
}

export const STORE_KEY = "briefready:briefs:v4";
export const MAX_BRIEFS = 20;
export const EXAMPLE_TITLE = "Example: Website for our bakery";
/** The id of the brief migrated from the v3 single draft. */
export const MIGRATED_ID = "migrated-draft";
/** The one example brief: "Try an example" always reuses it. */
export const EXAMPLE_ID = "example-bakery";

export const EMPTY_STORE: BriefStore = { version: 4, currentId: null, pendingRequest: "", briefs: [] };

export type SaveResult = { ok: true } | { ok: false; reason: "unavailable" | "quota" };

/** What to tell the user when saving fails. */
export const SAVE_ERROR: Record<"unavailable" | "quota", string> = {
  quota: "This browser's storage is full, so your latest changes aren't saved. Delete briefs you no longer need on My briefs, or copy your brief now.",
  unavailable: "Saving is blocked in this browser (private mode or storage turned off). Your work stays only until you close this tab.",
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

/** A new id: random where the browser offers it. */
export function newBriefId(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }
}

/** The title a new brief gets: the example's fixed title, else the project's name from the analysis. */
export function defaultTitle(request: string, analysis: AnalyzeResponse): string {
  if (isExampleRequest(request)) return EXAMPLE_TITLE;
  const name = projectName(buildBriefDoc(analysis, EMPTY_EDITS));
  return name === "Untitled project" ? "Untitled brief" : name;
}

function parseBrief(v: unknown): SavedBrief | null {
  if (!isObject(v) || typeof v.id !== "string" || typeof v.title !== "string" || typeof v.request !== "string") return null;
  if (!isIso(v.createdAt) || !isIso(v.updatedAt) || !looksLikeAnalysis(v.analysis)) return null;
  return {
    id: v.id,
    title: v.title,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
    request: v.request,
    analysis: withoutNotUsedQuestions(v.analysis),
    edits: looksLikeEdits(v.edits) ? v.edits : EMPTY_EDITS,
    replies: looksLikeReplies(v.replies) ? v.replies : EMPTY_REPLIES,
    ...(isIso(v.messageCopiedAt) && { messageCopiedAt: v.messageCopiedAt }),
    ...(isIso(v.lastReplyAt) && { lastReplyAt: v.lastReplyAt }),
  };
}

function parseStore(raw: string | null | undefined): BriefStore | null {
  if (!raw) return null;
  const v: unknown = JSON.parse(raw);
  if (!isObject(v) || v.version !== 4 || !Array.isArray(v.briefs)) return null;
  const briefs = v.briefs.map(parseBrief).filter((b): b is SavedBrief => b !== null);
  const currentId = typeof v.currentId === "string" && briefs.some((b) => b.id === v.currentId) ? v.currentId : null;
  return { version: 4, currentId, pendingRequest: typeof v.pendingRequest === "string" ? v.pendingRequest : "", briefs };
}

/**
 * The saved briefs. With no v4 store yet, the v3 (or v2) single draft is
 * migrated: an analysed draft becomes the first brief and stays open; a
 * request not analysed yet stays in the box. Nothing is written here: the old
 * draft is removed only once the new store has been written (writeStore).
 */
export function readStore(storage: DraftStorage | null, now: Date = new Date()): BriefStore {
  try {
    const stored = parseStore(storage?.getItem(STORE_KEY));
    if (stored) return mergeExampleCopies(stored);
  } catch {
    // Unreadable: fall through to the old draft, never to data loss of the old draft.
  }
  const draft = loadDraft(storage);
  if (!draft) return EMPTY_STORE;
  if (!draft.analysis) return { ...EMPTY_STORE, pendingRequest: draft.request };
  const at = now.toISOString();
  const brief: SavedBrief = {
    // A fixed id: every read before the first write migrates to the same brief, so the open brief is found again.
    id: MIGRATED_ID,
    title: defaultTitle(draft.request, draft.analysis),
    createdAt: at,
    updatedAt: at,
    request: draft.request,
    analysis: draft.analysis,
    edits: draft.edits,
    replies: draft.replies,
    ...(draft.replies.texts.length > 0 && { lastReplyAt: at }),
  };
  return mergeExampleCopies({ version: 4, currentId: brief.id, pendingRequest: "", briefs: [brief] });
}

const isQuota = (e: unknown) =>
  e instanceof Error && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || /quota/i.test(e.message));

/** Writes the store; on success the migrated v3/v2 draft is removed. */
export function writeStore(storage: DraftStorage | null, store: BriefStore): SaveResult {
  if (!storage) return { ok: false, reason: "unavailable" };
  try {
    storage.setItem(STORE_KEY, JSON.stringify(store));
  } catch (e) {
    return { ok: false, reason: isQuota(e) ? "quota" : "unavailable" };
  }
  try {
    storage.removeItem(DRAFT_KEY);
    storage.removeItem(LEGACY_DRAFT_KEY);
  } catch {
    // The old draft stays; it is ignored once the v4 store exists.
  }
  return { ok: true };
}

/**
 * Read, change, write: always against the latest saved list, so another tab's
 * briefs are never overwritten by a stale copy.
 */
export function updateStore(storage: DraftStorage | null, change: (store: BriefStore) => BriefStore): { store: BriefStore; result: SaveResult } {
  const store = change(readStore(storage));
  return { store, result: writeStore(storage, store) };
}

/** Most recently updated first. */
export const byUpdated = (briefs: readonly SavedBrief[]) => [...briefs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/** At the cap, the brief a new one would replace: the one untouched for longest. */
export function capVictim(store: BriefStore): SavedBrief | null {
  if (store.briefs.length < MAX_BRIEFS) return null;
  return byUpdated(store.briefs).at(-1) ?? null;
}

/** A new brief from an analysis; it becomes the open one. At the cap the longest-untouched brief is dropped (warned about beforehand). */
export function createBrief(
  store: BriefStore,
  input: { request: string; analysis: AnalyzeResponse; title?: string },
  now: Date = new Date(),
  id: string = newBriefId(),
): { store: BriefStore; brief: SavedBrief; dropped: SavedBrief | null } {
  const at = now.toISOString();
  const brief: SavedBrief = {
    id: isExampleRequest(input.request) ? EXAMPLE_ID : id,
    title: input.title ?? defaultTitle(input.request, input.analysis),
    createdAt: at,
    updatedAt: at,
    request: input.request,
    analysis: input.analysis,
    edits: EMPTY_EDITS,
    replies: EMPTY_REPLIES,
  };
  // The example is one brief: running it again resets that brief to a fresh run (no edits, no replies).
  if (brief.id === EXAMPLE_ID) {
    const others = store.briefs.filter((b) => b.id !== EXAMPLE_ID);
    const dropped = others.length < store.briefs.length ? null : capVictim(store);
    const kept = dropped ? others.filter((b) => b.id !== dropped.id) : others;
    return { store: { ...store, currentId: EXAMPLE_ID, pendingRequest: "", briefs: [brief, ...kept] }, brief, dropped };
  }
  const dropped = capVictim(store);
  const kept = dropped ? store.briefs.filter((b) => b.id !== dropped.id) : store.briefs;
  return { store: { ...store, currentId: id, pendingRequest: "", briefs: [brief, ...kept] }, brief, dropped };
}

/** The id a new brief from this request gets: the example always has the same one. */
export const briefIdFor = (request: string): string => (isExampleRequest(request) ? EXAMPLE_ID : newBriefId());

/** Old example copies: the exact example text, titled as the example (or the example's project name). */
const isExampleCopy = (b: SavedBrief) =>
  b.id === EXAMPLE_ID || (isExampleRequest(b.request) && (/^example:/i.test(b.title) || /^website for (?:our )?bakery$/i.test(b.title)));

/** Anything the user did to a brief: edits, a matched reply, or a copied client message. */
const userChanged = (b: SavedBrief) =>
  JSON.stringify(b.edits) !== JSON.stringify(EMPTY_EDITS) || b.replies.texts.length > 0 || Boolean(b.messageCopiedAt);

/**
 * Merges older example copies into the single example brief. The most
 * recently updated copy wins: its work is kept if the user changed it,
 * otherwise it is reset to a fresh run. Briefs that aren't example copies
 * (including "Copy of …" duplicates and renamed ones) are never touched.
 */
export function mergeExampleCopies(store: BriefStore): BriefStore {
  const copies = store.briefs.filter(isExampleCopy);
  if (copies.length === 0 || (copies.length === 1 && copies[0].id === EXAMPLE_ID)) return store;
  const latest = byUpdated(copies)[0];
  const keep = userChanged(latest);
  const merged: SavedBrief = {
    ...latest,
    id: EXAMPLE_ID,
    title: latest.id === EXAMPLE_ID ? latest.title : EXAMPLE_TITLE,
    edits: keep ? latest.edits : EMPTY_EDITS,
    replies: keep ? latest.replies : EMPTY_REPLIES,
  };
  if (!keep) {
    delete merged.messageCopiedAt;
    delete merged.lastReplyAt;
  }
  const removed = new Set(copies.map((b) => b.id));
  const briefs = [merged, ...store.briefs.filter((b) => !removed.has(b.id))];
  const currentId = store.currentId && removed.has(store.currentId) ? EXAMPLE_ID : store.currentId;
  return { ...store, currentId, briefs };
}

type BriefPatch = Partial<Pick<SavedBrief, "request" | "analysis" | "edits" | "replies" | "messageCopiedAt">>;

/**
 * Autosave of the open brief. updatedAt changes only when something really
 * changed (opening a brief doesn't count); a new matched reply sets lastReplyAt.
 */
export function updateBrief(store: BriefStore, id: string, patch: BriefPatch, now: Date = new Date()): BriefStore {
  const at = now.toISOString();
  const briefs = store.briefs.map((b) => {
    if (b.id !== id) return b;
    const changed = (Object.keys(patch) as (keyof BriefPatch)[]).some((k) => JSON.stringify(patch[k]) !== JSON.stringify(b[k]));
    if (!changed) return b;
    const newReply = patch.replies && patch.replies.texts.length > b.replies.texts.length;
    return { ...b, ...patch, updatedAt: at, ...(newReply && { lastReplyAt: at }) };
  });
  return { ...store, briefs };
}

export function renameBrief(store: BriefStore, id: string, title: string, now: Date = new Date()): BriefStore {
  const clean = title.trim().replace(/\s+/g, " ").slice(0, 120);
  if (!clean) return store;
  return {
    ...store,
    briefs: store.briefs.map((b) => (b.id === id && b.title !== clean ? { ...b, title: clean, updatedAt: now.toISOString() } : b)),
  };
}

export function deleteBrief(store: BriefStore, id: string): BriefStore {
  return { ...store, currentId: store.currentId === id ? null : store.currentId, briefs: store.briefs.filter((b) => b.id !== id) };
}

/** "Copy of …", with everything the original has. Refused at the cap: duplicating never drops a brief. */
export function duplicateBrief(store: BriefStore, id: string, now: Date = new Date(), newId: string = newBriefId()): BriefStore | null {
  const original = store.briefs.find((b) => b.id === id);
  if (!original || store.briefs.length >= MAX_BRIEFS) return null;
  const at = now.toISOString();
  const copy: SavedBrief = { ...structuredClone(original), id: newId, title: `Copy of ${original.title}`, createdAt: at, updatedAt: at };
  return { ...store, briefs: [copy, ...store.briefs] };
}

export type BriefStatus =
  | { kind: "send"; label: "Questions to send" | "Follow-up questions to send" }
  | { kind: "waiting"; label: "Waiting for reply" }
  | { kind: "review"; label: string; pending: number }
  | { kind: "ready"; label: "Brief ready" };

/**
 * Derived, never stored: updates waiting → "N updates to review"; no open
 * question left → "Brief ready"; questions copied after the last reply →
 * "Waiting for reply"; otherwise "Questions to send", or "Follow-up
 * questions to send" once a reply has been matched.
 */
export function briefStatus(brief: SavedBrief): BriefStatus {
  const pending = brief.replies.proposals.filter((p) => p.state === "pending").length;
  if (pending > 0) return { kind: "review", label: `${pending} update${pending === 1 ? "" : "s"} to review`, pending };
  const doc = buildBriefDoc(withReplies(brief.analysis, brief.replies), brief.edits);
  if (!doc.questions.some((q) => !q.answeredIn)) return { kind: "ready", label: "Brief ready" };
  const copied = brief.messageCopiedAt;
  if (copied && (!brief.lastReplyAt || brief.lastReplyAt < copied)) return { kind: "waiting", label: "Waiting for reply" };
  // After a reply, what is still open is a follow-up.
  return { kind: "send", label: brief.replies.texts.length > 0 ? "Follow-up questions to send" : "Questions to send" };
}

/** Addressed and Settled, with accepted reply updates included. */
export function briefScores(brief: SavedBrief): { addressed: { num: number; den: number }; settled: { num: number; den: number } } {
  const effective = withReplies(brief.analysis, brief.replies);
  return { addressed: effective.coverage, settled: effective.resolution };
}

/** "21 Dec 2026". */
export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** "21 Dec 2026, 14:05". */
export function formatDayTime(iso: string): string {
  return `${formatDay(iso)}, ${new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

/** "New request": closes the open brief, which stays in the list. Nothing is deleted. */
export function startNewRequest(store: BriefStore): BriefStore {
  return { ...store, currentId: null, pendingRequest: "" };
}

/**
 * What the main page opens with. /?new (My briefs' "New request") and
 * /?example start blank, exactly like the header's New request, whatever
 * brief was open; /?brief=<id> opens that brief; a plain visit restores the
 * open brief or the request being typed.
 */
export function openingState(
  store: BriefStore,
  params: { get(name: string): string | null; has(name: string): boolean },
): {
  intent: { open: string | null; fresh: boolean; example: boolean };
  brief: SavedBrief | null;
  text: string;
  restored: boolean;
} {
  const intent = { open: params.get("brief"), fresh: params.has("new") || params.has("example"), example: params.has("example") };
  if (intent.fresh) return { intent, brief: null, text: "", restored: false };
  const brief = store.briefs.find((b) => b.id === (intent.open ?? store.currentId)) ?? null;
  if (intent.open) return { intent, brief, text: brief?.request ?? "", restored: false };
  return { intent, brief, text: brief?.request ?? store.pendingRequest, restored: Boolean(brief || store.pendingRequest) };
}

/**
 * The open brief's name, in the header and as the Brief tab's heading: its
 * stored title (renamed on the Brief or on My briefs). Without one, the
 * example's title or the project name.
 */
export function headerTitle(id: string | null, storedTitle: string | null, doc: BriefDoc): string {
  if (storedTitle) return storedTitle;
  return id === EXAMPLE_ID ? EXAMPLE_TITLE : projectName(doc);
}
