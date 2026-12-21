import { briefMarkdown } from "./brief-document";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ReplyScreen, type ReplyProps } from "@/components/ReplyScreen";
import { analyzeText, matchText } from "./api-client";
import { buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { briefStatus, createBrief, EMPTY_STORE, readStore, updateBrief, updateStore, writeStore } from "./briefs";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "./example";
import { retryTiming } from "./gemini";
import { addMatchResult, applyReplyAction, EMPTY_REPLIES, matchContext, withReplies, type ReplyState } from "./reply";
import { matchReply, type MatchOutput } from "./reply-match";
import type { AnalyzeResponse } from "./types";

/**
 * Three client replies on one brief, each matched and accepted, the way
 * BriefApp does it: match against the effective brief (accepted answers
 * included), add the result, then Accept (or "Use the reply" on a conflict).
 */

type Match = MatchOutput["matches"][number];
type Answer = { decision: string; quote: string; label: string; contradicts?: boolean };

const DAY = new Date(2026, 11, 20);

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

function contextOf(base: AnalyzeResponse, replies: ReplyState) {
  const effective = withReplies(base, replies);
  const doc = buildBriefDoc(effective, EMPTY_EDITS);
  const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
  return { effective, questions: matchContext(effective, (id) => shown.get(id)) };
}

/** A reply the model answers as given (sentence by sentence), checked by the real pipeline. */
async function matchAnswers(base: AnalyzeResponse, replies: ReplyState, reply: string, answers: Answer[]): Promise<ReplyState> {
  const { effective, questions } = contextOf(base, replies);
  const first = replies.sentences.length + 1;
  const sentences = reply.split(/(?<=\.)\s+/);
  const matches: Match[] = answers.map((a) => ({
    questionId: questions.find((q) => q.decision === a.decision && !q.isNew)!.id,
    sentenceId: `R${first + sentences.findIndex((s) => s.includes(a.quote))}`,
    quote: a.quote,
    answer: a.label,
    label: a.label,
    modality: "required",
    status: "clear",
    contradicts: a.contradicts ?? false,
    vagueTerms: [],
  }));
  const result = await matchReply(reply, questions, vi.fn(async () => JSON.stringify({ matches })), "m", first, DAY);
  return addMatchResult(replies, effective, reply, result);
}

/** Accept every pending update that can be accepted; a conflict takes "Use the reply". */
function acceptAll(base: AnalyzeResponse, replies: ReplyState): ReplyState {
  let s = replies;
  for (const p of s.proposals.filter((x) => x.state === "pending")) {
    const accepted = applyReplyAction(s, base, { type: "accept", id: p.id });
    s = accepted !== s ? accepted : applyReplyAction(s, base, { type: "useReply", id: p.id });
  }
  return s;
}

function briefOf(base: AnalyzeResponse, replies: ReplyState) {
  const effective = withReplies(base, replies);
  const doc = buildBriefDoc(effective, EMPTY_EDITS);
  const deliverables = doc.lines.filter((l) => l.section === "deliverables").map((l) => `${l.text} [${l.sources.join(", ")}]`);
  return { effective, doc, deliverables, markdown: briefMarkdown(effective, doc) };
}

const REPLY_2 = "We already own sweetcrumbs.in. My nephew will write the text.";
const REPLY_3 = "Actually, launch on 1 February instead. Pages: home, menu, contact and a gallery.";

async function example() {
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
  const fetcher = vi.fn<typeof fetch>();
  const base = await analyzeText(EXAMPLE_REQUEST, fetcher);
  return { base, fetcher };
}

async function reply1(base: AnalyzeResponse, fetcher: typeof fetch) {
  const { effective, questions } = contextOf(base, EMPTY_REPLIES);
  return addMatchResult(EMPTY_REPLIES, effective, SAMPLE_REPLY, await matchText(SAMPLE_REPLY, questions, 1, fetcher));
}

const reply2 = (base: AnalyzeResponse, s: ReplyState) =>
  matchAnswers(base, s, REPLY_2, [
    { decision: "domain_hosting", quote: "We already own sweetcrumbs.in", label: "Domain: sweetcrumbs.in" },
    { decision: "content_owner", quote: "My nephew will write the text", label: "Nephew writes the text" },
  ]);

const reply3 = (base: AnalyzeResponse, s: ReplyState) =>
  matchAnswers(base, s, REPLY_3, [
    { decision: "launch_date", quote: "launch on 1 February instead", label: "Launch on 1 February", contradicts: true },
    { decision: "pages", quote: "Pages: home, menu, contact and a gallery", label: "Pages: home, menu, contact, gallery" },
  ]);

it("every accepted update from replies 1, 2 and 3 reaches the brief, Review and the export; a later reply overrides an earlier one", async () => {
  const { base, fetcher } = await example();

  let s = acceptAll(base, await reply1(base, fetcher));
  const one = briefOf(base, s);
  expect(one.deliverables).toEqual(expect.arrayContaining(["Launch date (15 Jan 2027) [R1]", "Pages [R3]"]));

  s = acceptAll(base, await reply2(base, s));
  const two = briefOf(base, s);
  expect(s.proposals.filter((p) => p.round === 2).map((p) => p.state)).toEqual(["accepted", "accepted"]);
  // Reply 1's updates stay, reply 2's are added.
  expect(two.deliverables).toEqual(expect.arrayContaining(["Launch date (15 Jan 2027) [R1]", "Pages [R3]", "Nephew writes the text [R9]"]));
  expect(two.deliverables.some((l) => l.endsWith("[R8]"))).toBe(true);
  expect(two.effective.resolution.num).toBeGreaterThan(one.effective.resolution.num);

  s = await reply3(base, s);
  // "…contact and a gallery" repeats reply 1's pages and adds to them: an update to accept, not "Confirms".
  const pages = s.proposals.find((p) => p.round === 3 && p.decision === "pages")!;
  expect([pages.state, pages.kind]).toEqual(["pending", "refines"]);
  expect(pages.extends).toEqual(["RP3"]);
  s = acceptAll(base, s);
  const three = briefOf(base, s);
  expect(s.proposals.filter((p) => p.round === 3).map((p) => p.state)).toEqual(["accepted", "accepted"]);
  // Later replies win for the same decision; the earlier answers stay as evidence, marked replaced.
  expect(three.deliverables).toContain("Launch on 1 February (1 Feb 2027) [R10]");
  expect(three.deliverables).toContain("Pages: home, menu, contact, gallery [R11]");
  expect(three.deliverables.join("\n")).not.toMatch(/15 Jan 2027|2027-01-15|Pages \[R3\]/);
  expect(three.effective.items.find((i) => i.id === "RP3")?.status).toBe("Superseded");
  expect(three.effective.items.find((i) => i.id === "RP1")?.status).toBe("Superseded");
  // Every reply's accepted updates are still there, in reply order.
  const order = three.deliverables.filter((l) => / \[R\d+\]$/.test(l)).map((l) => Number(l.match(/\[R(\d+)\]$/)![1]));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order).toEqual(expect.arrayContaining([2, 5, 8, 9, 10, 11]));
  // Copy / download / print all come from the same document.
  for (const text of ["Launch date: 1 Feb 2027 — Settled · “launch on 1 February instead” (R10", "home, menu, contact, gallery", "Nephew writes the text", "R2", "R5"]) expect(three.markdown).toContain(text);
  expect(fetcher).not.toHaveBeenCalled();
});

it("reloading the page between replies loses nothing: the saved brief gives the same result", async () => {
  const { base, fetcher } = await example();
  const storage = memoryStorage();
  writeStore(storage, createBrief(EMPTY_STORE, { request: EXAMPLE_REQUEST, analysis: base }).store);
  const id = readStore(storage).briefs[0].id;
  const save = (replies: ReplyState) => updateStore(storage, (st) => updateBrief(st, id, { replies }));
  const load = () => readStore(storage).briefs.find((b) => b.id === id)!.replies;

  let live = acceptAll(base, await reply1(base, fetcher));
  save(live);
  let reloaded = acceptAll(base, await reply2(base, load()));
  live = acceptAll(base, await reply2(base, live));
  save(reloaded);
  reloaded = acceptAll(base, await reply3(base, load()));
  live = acceptAll(base, await reply3(base, live));
  save(reloaded);

  expect(load()).toEqual(live);
  expect(briefOf(base, load()).markdown).toBe(briefOf(base, live).markdown);
});

it("'N updates to review' and My briefs' status follow every reply", async () => {
  const { base, fetcher } = await example();
  const brief = createBrief(EMPTY_STORE, { request: EXAMPLE_REQUEST, analysis: base }).brief;
  const status = (replies: ReplyState) => briefStatus({ ...brief, replies });

  let s = await reply1(base, fetcher);
  const pending1 = s.proposals.filter((p) => p.state === "pending").length;
  expect(status(s)).toMatchObject({ kind: "review", pending: pending1 });
  s = acceptAll(base, s);
  // One update stays open (ambiguous wording): it still counts.
  const left = s.proposals.filter((p) => p.state === "pending").length;
  s = await reply2(base, s);
  expect(status(s)).toMatchObject({ kind: "review", pending: left + 2 });
  s = acceptAll(base, s);
  s = await reply3(base, s);
  expect(status(s)).toMatchObject({ kind: "review", pending: left + 2 });
  s = acceptAll(base, s);
  expect(status(s)).toMatchObject({ kind: "review", pending: left, label: `${left} update${left === 1 ? "" : "s"} to review` });
  // Settled after three replies: the open ones are follow-ups.
  for (const p of s.proposals.filter((x) => x.state === "pending")) s = applyReplyAction(s, base, { type: "keepOpen", id: p.id });
  expect(status(s).kind).not.toBe("review");
  expect(["Follow-up questions to send", "Brief ready"]).toContain(status(s).label);
});

it("a later reply that only repeats an earlier answer still just confirms it (nothing to accept, nothing duplicated)", async () => {
  const { base, fetcher } = await example();
  let s = acceptAll(base, await reply1(base, fetcher));
  s = await matchAnswers(base, s, "Yes, home, menu and contact.", [{ decision: "pages", quote: "Yes, home, menu and contact", label: "Pages: home, menu, contact" }]);
  const again = s.proposals.find((p) => p.round === 2)!;
  expect([again.state, again.kind, again.extends]).toEqual(["confirms", "confirms", undefined]);
  expect(briefOf(base, s).deliverables.filter((l) => l.startsWith("Pages"))).toEqual(["Pages [R3]"]);
});

it("the update's card says what it replaces: 'Updated · …', the earlier wording as evidence, and Accept", async () => {
  const { base, fetcher } = await example();
  let s = acceptAll(base, await reply1(base, fetcher));
  s = acceptAll(base, await reply2(base, s));
  s = await reply3(base, s);
  const reply: ReplyProps = { replies: s, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} };
  const html = renderToStaticMarkup(createElement(ReplyScreen, { result: withReplies(base, s), reply }));
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain("UPDATES AN EARLIER ITEM");
  expect(text).toContain("Updated · Pages: home, menu, contact, gallery");
  expect(text).toContain("Replaces the earlier wording (R3), which stays as evidence, marked updated.");
  expect(text).toMatch(/Updates .*Pages: home, menu, contact/);
});
