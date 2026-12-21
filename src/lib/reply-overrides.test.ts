import { briefMarkdown } from "./brief-document";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ReplyScreen, type ReplyProps } from "@/components/ReplyScreen";
import { ReviewScreen } from "@/components/ReviewScreen";
import { buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { asksYou } from "./clause";
import { buildBrief } from "./brief";
import { retryTiming } from "./gemini";
import { parseRelativeLaunch } from "./launch";
import { addMatchResult, applyReplyAction, EMPTY_REPLIES, followUpFor, matchContext, withReplies, type ReplyState } from "./reply";
import { matchReply, type MatchOutput } from "./reply-match";
import type { Candidate } from "./schema";
import { splitSentences } from "./sentences";
import type { AnalyzeResponse } from "./types";

const TODAY = new Date(2026, 11, 21); // 21 Dec 2026

function analysisOf(text: string, rows: [string, Candidate["decision"], Candidate["modality"], string, string][], vague: [string, string][] = []): AnalyzeResponse {
  const sentences = splitSentences(text);
  const candidates = rows.map(([label, decision, modality, sentenceId, quote]) => ({ label, decision, modality, sentenceId, quote }));
  const brief = buildBrief(text, sentences, { candidates, vagueTerms: vague.map(([term, sentenceId]) => ({ term, sentenceId })) }, TODAY);
  return { ...brief, sentences, meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" } };
}

const BAKERY = analysisOf("We need a website for our bakery. Customers should see our menu. It should look cutesy.", [
  ["Bakery website", "project", "required", "S1", "We need a website for our bakery"],
  ["Menu page", "pages", "required", "S2", "Customers should see our menu"],
  ["Cutesy look", "visual_style", "required", "S3", "It should look cutesy"],
], [["cutesy", "S3"]]);

type Match = MatchOutput["matches"][number];

/** One reply, with what the model says about it, through the real checks. */
async function reply(text: string, matches: (Partial<Match> & { decision: string; quote: string })[], state: ReplyState = EMPTY_REPLIES, base = BAKERY) {
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
  const questions = matchContext(base, () => undefined);
  const first = state.sentences.length + 1;
  const sentences = splitSentences(text);
  const out: Match[] = matches.map(({ decision, quote, ...m }) => ({
    questionId: questions.find((q) => q.decision === decision && !q.isNew)!.id,
    sentenceId: `R${first + sentences.findIndex((s) => s.text.includes(quote))}`,
    quote,
    answer: quote,
    label: quote,
    modality: "required",
    status: "clear",
    contradicts: false,
    vagueTerms: [],
    ...m,
  }));
  const result = await matchReply(text, questions, vi.fn(async () => JSON.stringify({ matches: out })), "m", first, TODAY);
  return { result, state: addMatchResult(state, base, text, result) };
}

describe("A. relative launch dates", () => {
  it.each([
    ["in about 10 days", "2026-12-31", true, "point"],
    ["about 10 days", "2026-12-31", true, "point"],
    ["in 10 days", "2026-12-31", false, "point"],
    ["within 2 weeks", "2027-01-04", false, "deadline"],
    ["in a month", "2027-01-21", true, "point"],
    ["next week", "2026-12-28", true, "point"],
    ["in a couple of weeks", "2027-01-04", true, "point"],
    ["in 3 weeks or so", "2027-01-11", true, "point"],
    ["10 din mein", "2026-12-31", false, "point"],
    ["lagbhag ek mahine mein", "2027-01-21", true, "point"],
    ["do hafte tak", "2027-01-04", false, "deadline"],
  ] as const)("%s → %s", (text, date, approximate, kind) => {
    const r = parseRelativeLaunch(`We'd like to go live ${text}.`, TODAY);
    expect(r).toMatchObject({ date, approximate, range: { latest: date, kind } });
  });

  it.each(["soon", "ASAP", "in a few weeks", "in the coming days", "on 31 December"])("no number of days, weeks or months: %s → none", (text) => {
    expect(parseRelativeLaunch(`We'd like to go live ${text}.`, TODAY)).toBeNull();
  });

  it("'about 10 days' from 21 Dec 2026 → 31 Dec, Partial (even when the model says ambiguous), with a lock-in question", async () => {
    const { state } = await reply("We can launch in about 10 days.", [
      { decision: "launch_date", quote: "We can launch in about 10 days", status: "ambiguous", vagueTerms: ["about 10 days"] },
    ]);
    const p = state.proposals[0];
    expect([p.status, p.parsedDate]).toEqual(["Partial", "2026-12-31"]);
    expect(p.label).toBe("Launch around 31 Dec 2026 ('about 10 days')");
    expect(p.reasons).toContain('approximate date: "in about 10 days"');
    expect(p.reasons.some((r) => r.startsWith("vague: "))).toBe(false);
    expect(followUpFor(p)).toBe("Shall I lock in 31 December?");
  });

  it("'in 10 days' with no approximation is a date to build to: Clear", async () => {
    const { state } = await reply("We can launch in 10 days.", [{ decision: "launch_date", quote: "We can launch in 10 days" }]);
    expect([state.proposals[0].status, state.proposals[0].parsedDate]).toEqual(["Clear", "2026-12-31"]);
  });

  it("'soon' has no number: it stays Ambiguous", async () => {
    const { state } = await reply("We want to launch soon.", [{ decision: "launch_date", quote: "We want to launch soon", status: "ambiguous", vagueTerms: ["soon"] }]);
    expect(state.proposals[0].status).toBe("Ambiguous");
    expect(state.proposals[0].parsedDate).toBeUndefined();
  });

  it("the same rule in the first analysis: Unclear (approximate), and the question asks to lock in the day", () => {
    const a = analysisOf("We need a website for our bakery. We want to go live in about 10 days.", [
      ["Bakery website", "project", "required", "S1", "We need a website for our bakery"],
      ["Launch in about 10 days", "launch_date", "required", "S2", "We want to go live in about 10 days"],
    ], [["about 10 days", "S2"]]);
    const item = a.items.find((i) => i.decision === "launch_date")!;
    expect([item.status, item.parsedDate]).toEqual(["Unclear", "2026-12-31"]);
    expect(item.reasons).toContain('approximate date: "in about 10 days"');
    expect(a.questions.find((q) => q.decision === "launch_date")?.text).toBe("Shall I lock in 31 December?");
  });
});

function views(base: AnalyzeResponse, s: ReplyState) {
  const effective = withReplies(base, s);
  const doc = buildBriefDoc(effective, EMPTY_EDITS);
  const text = (html: string) =>
    html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const review = text(renderToStaticMarkup(createElement(ReviewScreen, { result: effective, doc, dispatch: () => {} })));
  const replyProps: ReplyProps = { replies: s, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} };
  const replyTab = text(renderToStaticMarkup(createElement(ReplyScreen, { result: effective, reply: replyProps })));
  return { effective, doc, markdown: briefMarkdown(effective, doc), review, replyTab };
}

describe("B. Accept anyway", () => {
  const cutesy = () =>
    reply("Something with a cutesy theme.", [{ decision: "visual_style", quote: "Something with a cutesy theme", status: "ambiguous", vagueTerms: ["cutesy"] }]);

  it("an Ambiguous answer is never settled by code: Accept does nothing, the card offers Accept anyway", async () => {
    const { state } = await cutesy();
    const p = state.proposals[0];
    expect([p.status, p.state, p.settledByYou]).toEqual(["Ambiguous", "pending", undefined]);
    expect(applyReplyAction(state, BAKERY, { type: "accept", id: p.id })).toBe(state);
    expect(views(BAKERY, state).replyTab).toContain("Accept anyway");
  });

  it("Accept anyway on the Ambiguous 'cutesy theme' → Settled by you, the client's quote kept, in Review, the Brief and the export", async () => {
    const { state } = await cutesy();
    const s = applyReplyAction(state, BAKERY, { type: "acceptAnyway", id: state.proposals[0].id });
    expect([s.proposals[0].state, s.proposals[0].settledByYou]).toEqual(["accepted", true]);
    const v = views(BAKERY, s);
    const item = v.effective.items.find((i) => i.id === "RP1")!;
    expect([item.status, item.settledByYou, item.quote, item.reasons[0]]).toEqual(["Confirmed", true, "Something with a cutesy theme", "settled by you"]);
    expect(v.effective.checklist.find((r) => r.decision === "visual_style")?.state).toBe("Settled");
    const line = v.doc.lines.find((l) => l.id === "item:RP1")!;
    expect([line.section, line.detail]).toEqual(["deliverables", 'settled by you, client said: "Something with a cutesy theme"']);
    // A decision: its row in Key decisions, with the client's words kept.
    expect(v.markdown).toMatch(/- Visual style: .* — Settled by you · client said: “Something with a cutesy theme” \(R1; replaces S3\)/);
    expect(v.review).toContain("FROM CLIENT REPLY · R1 · SETTLED BY YOU");
    expect(v.review).toContain("settled by you (the client's answer was not clear)");
    expect(v.replyTab).toContain("Settled by you · applied to the brief");
  });

  it("Undo puts it back, like any accept: the brief is as before", async () => {
    const { state } = await cutesy();
    const before = views(BAKERY, state).markdown;
    const settled = applyReplyAction(state, BAKERY, { type: "acceptAnyway", id: "P1" });
    expect(views(BAKERY, settled).replyTab).toContain("Undo");
    const undone = applyReplyAction(settled, BAKERY, { type: "undo", id: "P1" });
    expect([undone.proposals[0].state, undone.proposals[0].settledByYou]).toEqual(["pending", undefined]);
    expect(views(BAKERY, undone).markdown).toBe(before);
    // A plain accept undoes the same way.
    const { state: owner } = await reply("My sister will write the text.", [{ decision: "content_owner", quote: "My sister will write the text" }]);
    const accepted = applyReplyAction(owner, BAKERY, { type: "accept", id: "P1" });
    expect(accepted.proposals[0].state).toBe("accepted");
    expect(applyReplyAction(accepted, BAKERY, { type: "undo", id: "P1" }).proposals[0].state).toBe("pending");
  });

  it("on a Partial answer too: 'about 10 days' settled as 31 Dec, no lock-in question left", async () => {
    const { state } = await reply("We can launch in about 10 days.", [{ decision: "launch_date", quote: "We can launch in about 10 days" }]);
    expect(state.proposals[0].status).toBe("Partial");
    const s = applyReplyAction(state, BAKERY, { type: "acceptAnyway", id: "P1" });
    const v = views(BAKERY, s);
    expect(v.effective.items.find((i) => i.id === "RP1")).toMatchObject({ status: "Confirmed", parsedDate: "2026-12-31", settledByYou: true });
    expect(v.effective.questions.filter((q) => q.decision === "launch_date" && !q.answeredIn)).toEqual([]);
  });

  it("a Clear answer has nothing to accept anyway", async () => {
    const { state } = await reply("My sister will write the text.", [{ decision: "content_owner", quote: "My sister will write the text" }]);
    expect(state.proposals[0].status).toBe("Clear");
    expect(applyReplyAction(state, BAKERY, { type: "acceptAnyway", id: "P1" })).toBe(state);
  });
});

describe("C. Client asked you to", () => {
  it.each([
    ["Share some sample designs.", true],
    ["Can you send me a quote?", true],
    ["Please show us a few examples of your work.", true],
    ["Sample designs bhej do.", true],
    ["Can you show the prices on the menu page?", false],
    ["Share buttons for Instagram would be nice.", false],
    ["Send order confirmations to customers.", false],
    ["We need a gallery page.", false],
  ])("%s → %s", (text, asked) => {
    expect(asksYou(text)).toBe(asked);
  });

  it("'Share some sample designs' in a reply → Client asked you to, not Not matched; nothing in the brief changes", async () => {
    // Even when the model tries to make it an answer about the look.
    const { state } = await reply("Share some sample designs. My sister will write the text.", [
      { decision: "visual_style", quote: "Share some sample designs", status: "partial" },
      { decision: "content_owner", quote: "My sister will write the text" },
    ]);
    expect(state.proposals.map((p) => p.decision)).toEqual(["content_owner"]);
    expect(state.last?.askedYou).toEqual(["R1"]);
    expect(state.last?.unused).toEqual([]);
    const v = views(BAKERY, state);
    expect(v.replyTab).toContain("Client asked you to (1)");
    expect(v.replyTab).toContain("R1 “Share some sample designs.”");
    expect(v.replyTab).not.toContain("Not matched to an open question");
  });

  it("the same in the first analysis: its own list in Review and the export, apart from sentences with no requirement", () => {
    const a = analysisOf("We need a website for our bakery. Please send me a quote. Our cat is called Biscuit.", [
      ["Bakery website", "project", "required", "S1", "We need a website for our bakery"],
    ]);
    expect(a.notUsed.map((n) => [n.sentenceId, Boolean(n.askedYou)])).toEqual([["S2", true], ["S3", false]]);
    const v = views(a, EMPTY_REPLIES);
    expect(v.review).toContain("Client asked you to (1)");
    expect(v.markdown).toContain("### Client asked you to\n- “Please send me a quote.” (S2)");
    // Not a requirement: no list of its own, but the whole request is in the document, word for word.
    expect(v.markdown).toContain("## Original request\nS1 We need a website for our bakery.\nS2 Please send me a quote.\nS3 Our cat is called Biscuit.");
  });
});
