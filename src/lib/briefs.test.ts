import { describe, expect, it } from "vitest";
import { applyEdit, buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { buildBrief } from "./brief";
import { splitSentences } from "./sentences";
import {
  briefScores,
  briefStatus,
  byUpdated,
  capVictim,
  createBrief,
  deleteBrief,
  duplicateBrief,
  EMPTY_STORE,
  EXAMPLE_ID,
  EXAMPLE_TITLE,
  headerTitle,
  MAX_BRIEFS,
  mergeExampleCopies,
  briefIdFor,
  MIGRATED_ID,
  readStore,
  openingState,
  renameBrief,
  startNewRequest,
  STORE_KEY,
  updateBrief,
  updateStore,
  writeStore,
  type BriefStore,
  type SavedBrief,
} from "./briefs";
import { DRAFT_KEY, LEGACY_DRAFT_KEY, saveDraft } from "./draft";
import { EXAMPLE_REQUEST } from "./example";
import { EMPTY_REPLIES, type ReplyState } from "./reply";
import type { AnalyzeResponse } from "./types";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const ANALYSIS = {
  sentences: [],
  project: [],
  items: [],
  checklist: [],
  coverage: { num: 0, den: 6 },
  resolution: { num: 0, den: 6 },
  vagueTerms: [],
  notUsed: [],
  questions: [],
  meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" },
} satisfies AnalyzeResponse;

const T0 = new Date("2026-12-21T09:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

/** A store with `n` briefs, b1 the oldest. */
function storeWith(n: number): BriefStore {
  let store = EMPTY_STORE;
  for (let i = 1; i <= n; i++) store = createBrief(store, { request: `Request ${i}`, analysis: ANALYSIS, title: `Brief ${i}` }, at(i), `b${i}`).store;
  return store;
}

describe("storage v4: v3 → v4 migration", () => {
  it("an analysed v3 draft becomes the first brief, still open, with edits and replies intact; nothing is lost before the write", () => {
    const storage = memoryStorage();
    const edits = applyEdit(EMPTY_EDITS, buildBriefDoc(ANALYSIS, EMPTY_EDITS), { type: "addLine", text: "Logo" });
    saveDraft(storage, { request: "We need a site.", analysis: ANALYSIS, edits, replies: EMPTY_REPLIES });
    const store = readStore(storage, T0);
    expect(store.currentId).toBe(MIGRATED_ID);
    // Read again before any write (the autosave's read-change-write): the same brief, so the open one is found.
    expect(readStore(storage, at(1)).briefs[0].id).toBe(MIGRATED_ID);
    expect(store.briefs).toHaveLength(1);
    expect(store.briefs[0]).toMatchObject({ id: MIGRATED_ID, title: "Untitled brief", request: "We need a site.", analysis: ANALYSIS, edits, replies: EMPTY_REPLIES });
    // Reading migrates nothing on disk: the v3 draft is still there until the new store is written.
    expect(storage.data.has(DRAFT_KEY)).toBe(true);
    expect(writeStore(storage, store)).toEqual({ ok: true });
    expect(storage.data.has(DRAFT_KEY)).toBe(false);
    expect(readStore(storage)).toEqual(store);
  });

  it("a v3 draft with no analysis yet stays in the request box; a v2 draft migrates too", () => {
    const storage = memoryStorage();
    saveDraft(storage, { request: "half typed", analysis: null, edits: EMPTY_EDITS, replies: EMPTY_REPLIES });
    expect(readStore(storage)).toEqual({ ...EMPTY_STORE, pendingRequest: "half typed" });
    const legacy = memoryStorage();
    legacy.setItem(LEGACY_DRAFT_KEY, JSON.stringify({ version: 2, request: "Old one", analysis: ANALYSIS, edits: EMPTY_EDITS }));
    expect(readStore(legacy, T0).briefs.map((b) => b.request)).toEqual(["Old one"]);
  });

  it("the example draft migrates with the example's title", () => {
    const storage = memoryStorage();
    saveDraft(storage, { request: EXAMPLE_REQUEST, analysis: ANALYSIS, edits: EMPTY_EDITS, replies: EMPTY_REPLIES });
    expect(readStore(storage).briefs[0].title).toBe(EXAMPLE_TITLE);
  });

  it("a corrupt v4 store falls back to the old draft; nothing at all gives an empty store", () => {
    const storage = memoryStorage();
    expect(readStore(storage)).toEqual(EMPTY_STORE);
    storage.setItem(STORE_KEY, "{not json");
    saveDraft(storage, { request: "kept", analysis: ANALYSIS, edits: EMPTY_EDITS, replies: EMPTY_REPLIES });
    expect(readStore(storage).briefs.map((b) => b.request)).toEqual(["kept"]);
  });

  it("drops malformed briefs and a dangling currentId", () => {
    const storage = memoryStorage();
    const good = storeWith(1).briefs[0];
    storage.setItem(STORE_KEY, JSON.stringify({ version: 4, currentId: "gone", pendingRequest: "", briefs: [good, { id: "x", title: "no analysis" }] }));
    expect(readStore(storage)).toEqual({ ...EMPTY_STORE, briefs: [good] });
  });
});

describe("storage v4: create, open, duplicate, rename, delete", () => {
  it("create: a new brief opens and goes first; the request box empties", () => {
    const { store, brief, dropped } = createBrief({ ...EMPTY_STORE, pendingRequest: "Request" }, { request: "Request", analysis: ANALYSIS }, T0, "n1");
    expect([store.currentId, store.pendingRequest, store.briefs.map((b) => b.id), dropped]).toEqual(["n1", "", ["n1"], null]);
    expect(brief).toMatchObject({ title: "Untitled brief", createdAt: T0.toISOString(), updatedAt: T0.toISOString(), edits: EMPTY_EDITS, replies: EMPTY_REPLIES });
  });

  it("the example creates a brief titled 'Example: Website for our bakery'; its sample reply then updates that same brief", () => {
    const { store, brief } = createBrief(EMPTY_STORE, { request: EXAMPLE_REQUEST, analysis: ANALYSIS }, T0, "ex");
    expect(brief.title).toBe("Example: Website for our bakery");
    expect(brief.id).toBe(EXAMPLE_ID);
    const replied = updateBrief(store, EXAMPLE_ID, { replies: { ...EMPTY_REPLIES, texts: ["We'd like it live by 15 January."] } }, at(1));
    expect(replied.briefs.map((b) => [b.id, b.title, b.lastReplyAt])).toEqual([[EXAMPLE_ID, EXAMPLE_TITLE, at(1).toISOString()]]);
    // Any edit to the example's text makes it the user's own request, titled from the analysis.
    expect(createBrief(EMPTY_STORE, { request: EXAMPLE_REQUEST + " ", analysis: ANALYSIS }).brief.title).toBe("Untitled brief");
  });

  it("autosave: updatedAt moves only on a real change; a new matched reply sets lastReplyAt", () => {
    const store = storeWith(1);
    const reopened = updateBrief(store, "b1", { request: "Request 1", analysis: ANALYSIS, edits: EMPTY_EDITS, replies: EMPTY_REPLIES }, at(60));
    expect(reopened.briefs[0].updatedAt).toBe(at(1).toISOString());
    const edited = updateBrief(store, "b1", { request: "Request 1 (edited)" }, at(61));
    expect(edited.briefs[0]).toMatchObject({ request: "Request 1 (edited)", updatedAt: at(61).toISOString() });
    expect(edited.briefs[0].lastReplyAt).toBeUndefined();
    const replied = updateBrief(edited, "b1", { replies: { ...EMPTY_REPLIES, texts: ["15 January works."] } }, at(62));
    expect(replied.briefs[0].lastReplyAt).toBe(at(62).toISOString());
  });

  it("rename: trimmed, never empty", () => {
    const store = storeWith(1);
    expect(renameBrief(store, "b1", "  Bakery   site ", at(5)).briefs[0]).toMatchObject({ title: "Bakery site", updatedAt: at(5).toISOString() });
    expect(renameBrief(store, "b1", "   ")).toBe(store);
  });

  it("duplicate: 'Copy of …' with the same work, first in the list; the original is untouched", () => {
    let store = storeWith(1);
    store = updateBrief(store, "b1", { replies: { ...EMPTY_REPLIES, texts: ["Yes."] } }, at(2));
    const copy = duplicateBrief(store, "b1", at(3), "c1")!;
    expect(copy.briefs.map((b) => [b.id, b.title])).toEqual([
      ["c1", "Copy of Brief 1"],
      ["b1", "Brief 1"],
    ]);
    expect(copy.briefs[0]).toMatchObject({ request: "Request 1", replies: { texts: ["Yes."] }, createdAt: at(3).toISOString() });
    expect(copy.briefs[0].replies).not.toBe(store.briefs[0].replies);
    expect(copy.currentId).toBe(store.currentId);
  });

  it("delete: removes only that brief; deleting the open one closes it", () => {
    const store = storeWith(2);
    expect(store.currentId).toBe("b2");
    expect(deleteBrief(store, "b1")).toMatchObject({ currentId: "b2", briefs: [{ id: "b2" }] });
    expect(deleteBrief(store, "b2")).toMatchObject({ currentId: null, briefs: [{ id: "b1" }] });
  });

  it("sorted by most recently updated", () => {
    const store = updateBrief(storeWith(3), "b1", { request: "touched" }, at(10));
    expect(byUpdated(store.briefs).map((b) => b.id)).toEqual(["b1", "b3", "b2"]);
  });

  it("read-change-write keeps another tab's briefs", () => {
    const storage = memoryStorage();
    writeStore(storage, storeWith(1));
    // Another tab adds a brief meanwhile.
    writeStore(storage, createBrief(readStore(storage), { request: "Other tab", analysis: ANALYSIS }, at(5), "t2").store);
    const { store } = updateStore(storage, (s) => updateBrief(s, "b1", { request: "edited here" }, at(6)));
    expect(store.briefs.map((b) => b.id).sort()).toEqual(["b1", "t2"]);
  });
});

describe("'New request' keeps the old brief", () => {
  it("closes the open brief and empties the box; the brief stays in the list with all its work, then a new analysis adds a second", () => {
    const storage = memoryStorage();
    let { store } = updateStore(storage, () => updateBrief(storeWith(1), "b1", { replies: { ...EMPTY_REPLIES, texts: ["Yes."] } }, at(2)));
    store = updateStore(storage, startNewRequest).store;
    expect([store.currentId, store.pendingRequest]).toEqual([null, ""]);
    expect(readStore(storage).briefs).toEqual(store.briefs);
    expect(store.briefs[0]).toMatchObject({ id: "b1", replies: { texts: ["Yes."] } });
    store = updateStore(storage, (s) => createBrief(s, { request: "Next client", analysis: ANALYSIS }, at(3), "b2").store).store;
    expect(byUpdated(store.briefs).map((b) => b.id)).toEqual(["b2", "b1"]);
  });
});

describe("storage v4: the 20-brief cap and storage errors", () => {
  it("below the cap nothing is at risk; at the cap the longest-untouched brief is named first, then replaced", () => {
    expect(capVictim(storeWith(MAX_BRIEFS - 1))).toBeNull();
    const full = updateBrief(storeWith(MAX_BRIEFS), "b1", { request: "recently edited" }, at(100));
    expect(capVictim(full)?.id).toBe("b2");
    const { store, dropped } = createBrief(full, { request: "New", analysis: ANALYSIS }, at(101), "new");
    expect(dropped?.id).toBe("b2");
    expect(store.briefs).toHaveLength(MAX_BRIEFS);
    expect(store.briefs.map((b) => b.id)).toContain("b1");
    expect(store.briefs[0].id).toBe("new");
  });

  it("duplicating at the cap is refused: it never drops a brief", () => {
    expect(duplicateBrief(storeWith(MAX_BRIEFS), "b3")).toBeNull();
  });

  it("a full storage reports 'quota'; missing or blocked storage reports 'unavailable'; the old draft is kept", () => {
    const full = memoryStorage();
    saveDraft(full, { request: "keep me", analysis: ANALYSIS, edits: EMPTY_EDITS, replies: EMPTY_REPLIES });
    full.setItem = () => {
      throw Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" });
    };
    expect(writeStore(full, storeWith(1))).toEqual({ ok: false, reason: "quota" });
    expect(full.data.has(DRAFT_KEY)).toBe(true);
    expect(writeStore(null, storeWith(1))).toEqual({ ok: false, reason: "unavailable" });
    const blocked = memoryStorage();
    blocked.setItem = () => {
      throw new Error("SecurityError: access denied");
    };
    expect(writeStore(blocked, storeWith(1))).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("dashboard status chip (derived, never stored)", () => {
  const BAKERY = (() => {
    const text = "We need a website for our bakery. It needs a menu page.";
    const sentences = splitSentences(text);
    const brief = buildBrief(text, sentences, {
      candidates: [
        { label: "Bakery website", decision: "project", modality: "required", sentenceId: "S1", quote: "We need a website for our bakery" },
        { label: "Menu page", decision: "pages", modality: "required", sentenceId: "S2", quote: "It needs a menu page" },
      ],
      vagueTerms: [],
    }, new Date(2026, 11, 20));
    return { ...brief, sentences, meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" } } satisfies AnalyzeResponse;
  })();
  const fresh = () => createBrief(EMPTY_STORE, { request: "x", analysis: BAKERY }, T0, "s1").brief;
  const pendingProposal = (id: string) => ({ id, state: "pending" }) as unknown as ReplyState["proposals"][number];

  it("open questions, nothing sent: 'Questions to send'", () => {
    expect(briefStatus(fresh()).label).toBe("Questions to send");
  });

  it("client message copied, no reply since: 'Waiting for reply'", () => {
    expect(briefStatus({ ...fresh(), messageCopiedAt: at(5).toISOString() }).label).toBe("Waiting for reply");
    // A reply came in after the copy, and questions are still open: follow-ups to send.
    const replied = { ...fresh(), replies: { ...EMPTY_REPLIES, texts: ["r"] }, messageCopiedAt: at(5).toISOString(), lastReplyAt: at(9).toISOString() };
    expect(briefStatus(replied).label).toBe("Follow-up questions to send");
  });

  it("pending updates: 'N updates to review' (singular for one), before anything else", () => {
    const replies = (n: number): ReplyState => ({ ...EMPTY_REPLIES, texts: ["r"], proposals: Array.from({ length: n }, (_, i) => pendingProposal(`P${i + 1}`)) });
    expect(briefStatus({ ...fresh(), replies: replies(2), messageCopiedAt: at(1).toISOString() }).label).toBe("2 updates to review");
    expect(briefStatus({ ...fresh(), replies: replies(1) }).label).toBe("1 update to review");
  });

  it("no open question left: 'Brief ready'", () => {
    expect(briefStatus(createBrief(EMPTY_STORE, { request: "x", analysis: ANALYSIS }, T0, "r1").brief).label).toBe("Brief ready");
  });

  it("scores are Addressed and Settled from the analysis with accepted updates", () => {
    expect(briefScores(fresh())).toEqual({ addressed: BAKERY.coverage, settled: BAKERY.resolution });
  });
});

describe("opening the main page (/?new, /?brief=<id>, /?example)", () => {
  const params = (query: string) => new URLSearchParams(query);
  const open = () => updateBrief(storeWith(2), "b1", { request: "edited" }, at(9)); // b2 is open

  it("/?new opens a blank request even with a brief open, like the header's New request; the brief stays saved", () => {
    const store = open();
    expect(store.currentId).toBe("b2");
    expect(openingState(store, params("new"))).toMatchObject({ brief: null, text: "", restored: false, intent: { fresh: true } });
    expect(openingState({ ...store, currentId: null, pendingRequest: "half typed" }, params("new")).text).toBe("");
    // The header's New request leaves the same state behind.
    expect(openingState(startNewRequest(store), params(""))).toMatchObject({ brief: null, text: "" });
  });

  it("/?example starts blank and runs the example; /?brief=<id> opens that brief; a plain visit restores the open one", () => {
    const store = open();
    expect(openingState(store, params("example"))).toMatchObject({ brief: null, text: "", intent: { example: true } });
    expect(openingState(store, params("brief=b1"))).toMatchObject({ brief: { id: "b1" }, text: "edited", restored: false });
    expect(openingState(store, params(""))).toMatchObject({ brief: { id: "b2" }, restored: true });
  });
});

describe("'Try an example' never creates duplicates", () => {
  const runExample = (store: BriefStore, minute: number) =>
    createBrief(store, { request: EXAMPLE_REQUEST, analysis: ANALYSIS }, at(minute), briefIdFor(EXAMPLE_REQUEST)).store;
  const examples = (store: BriefStore) => store.briefs.filter((b) => b.request === EXAMPLE_REQUEST);

  it("run 3× → exactly one example brief, titled 'Example: Website for our bakery', open; other briefs untouched", () => {
    const before = storeWith(2);
    let store = before;
    for (const minute of [10, 20, 30]) store = runExample(store, minute);
    expect(examples(store).map((b) => [b.id, b.title])).toEqual([[EXAMPLE_ID, "Example: Website for our bakery"]]);
    expect(store.currentId).toBe(EXAMPLE_ID);
    expect(store.briefs).toHaveLength(3);
    expect(store.briefs.filter((b) => b.id !== EXAMPLE_ID)).toEqual(before.briefs);
  });

  it("running it again resets the example to a fresh run: no edits, no replies, no copied message", () => {
    let store = runExample(EMPTY_STORE, 1);
    store = updateBrief(store, EXAMPLE_ID, { replies: { ...EMPTY_REPLIES, texts: ["15 January."] }, messageCopiedAt: at(2).toISOString() }, at(3));
    store = runExample(store, 4);
    expect(store.briefs).toHaveLength(1);
    expect(store.briefs[0]).toMatchObject({ id: EXAMPLE_ID, edits: EMPTY_EDITS, replies: EMPTY_REPLIES, updatedAt: at(4).toISOString() });
    expect(store.briefs[0].messageCopiedAt).toBeUndefined();
  });

  it("at the 20-brief cap, re-running the example replaces itself and drops nothing", () => {
    const full = runExample(storeWith(MAX_BRIEFS - 1), 50);
    const again = createBrief(full, { request: EXAMPLE_REQUEST, analysis: ANALYSIS }, at(60), briefIdFor(EXAMPLE_REQUEST));
    expect(again.dropped).toBeNull();
    expect(again.store.briefs).toHaveLength(MAX_BRIEFS);
  });

  it("migration: older example copies merge into the one example brief; untouched ones reset; other briefs and duplicates stay", () => {
    const copy = (id: string, title: string, minute: number, extra: Partial<SavedBrief> = {}): SavedBrief => ({
      id,
      title,
      createdAt: at(minute).toISOString(),
      updatedAt: at(minute).toISOString(),
      request: EXAMPLE_REQUEST,
      analysis: ANALYSIS,
      edits: EMPTY_EDITS,
      replies: EMPTY_REPLIES,
      ...extra,
    });
    const own = storeWith(1).briefs[0];
    const duplicate = copy("dup", "Copy of Example: Website for our bakery", 1);
    const legacy: BriefStore = {
      version: 4,
      currentId: "e2",
      pendingRequest: "",
      briefs: [copy("e1", "Website for bakery", 2), copy("e2", "Example: Website for our bakery", 5), copy("e3", "Example: Website for our bakery", 3), duplicate, own],
    };
    const merged = mergeExampleCopies(legacy);
    expect(examples(merged).map((b) => b.id).sort()).toEqual(["dup", EXAMPLE_ID]);
    expect(merged.briefs.find((b) => b.id === EXAMPLE_ID)).toMatchObject({ title: EXAMPLE_TITLE, updatedAt: at(5).toISOString(), replies: EMPTY_REPLIES });
    expect(merged.currentId).toBe(EXAMPLE_ID);
    expect(merged.briefs).toContainEqual(own);
    expect(merged.briefs).toContainEqual(duplicate);
    // Reading again changes nothing.
    expect(mergeExampleCopies(merged)).toBe(merged);
  });

  it("migration keeps the latest copy's work when the user changed it", () => {
    const storage = memoryStorage();
    let store = createBrief(EMPTY_STORE, { request: EXAMPLE_REQUEST, analysis: ANALYSIS, title: EXAMPLE_TITLE }, at(1), "old").store;
    // An example brief saved before the fixed id existed, with a matched reply.
    store = { ...store, briefs: store.briefs.map((b) => ({ ...b, id: "old-copy" })), currentId: "old-copy" };
    store = updateBrief(store, "old-copy", { replies: { ...EMPTY_REPLIES, texts: ["15 January."] } }, at(2));
    storage.setItem(STORE_KEY, JSON.stringify(store));
    const read = readStore(storage);
    expect(read.briefs.map((b) => [b.id, b.replies.texts])).toEqual([[EXAMPLE_ID, ["15 January."]]]);
    expect(read.currentId).toBe(EXAMPLE_ID);
  });
});

describe("the open brief's header title", () => {
  it("every brief shows its stored title (the Brief tab's heading too), not the model's project name; without one, the project name", () => {
    const doc = { lines: [{ section: "overview", hidden: false, text: "Website for bakery" }], questions: [], notUsed: [] } as unknown as Parameters<typeof headerTitle>[2];
    expect(headerTitle(EXAMPLE_ID, EXAMPLE_TITLE, doc)).toBe("Example: Website for our bakery");
    expect(headerTitle(EXAMPLE_ID, null, doc)).toBe("Example: Website for our bakery");
    expect(headerTitle("b1", "Brief 1", doc)).toBe("Brief 1");
    expect(headerTitle("b1", null, doc)).toBe("Website for bakery");
  });
});
