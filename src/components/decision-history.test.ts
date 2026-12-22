import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BriefScreen, briefDocumentOf, type BriefScreenProps } from "@/components/BriefScreen";
import { buildBriefDoc, clientMessage, EMPTY_EDITS, projectName } from "@/lib/brief-doc";
import { documentToMarkdown } from "@/lib/brief-document";
import { buildDecisionHistory } from "@/lib/decision-history";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "@/lib/example";
import { precomputedAnalysis, precomputedMatch } from "@/lib/example-precomputed";
import { guidedSteps } from "@/lib/guided-tour";
import { addMatchResult, applyReplyAction, EMPTY_REPLIES, matchContext, withReplies, type ReplyState } from "@/lib/reply";

// The Decision history section on the Brief tab: read-only, collapsed, and never part of an export.

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const TIMES = { createdAt: "2026-12-20T09:00:00.000Z", messageCopiedAt: "2026-12-20T09:05:00.000Z", lastReplyAt: "2026-12-21T10:00:00.000Z" };

/** The example after "Accept all clear" and "Use the reply" on online payments. */
function decidedExample(): { props: BriefScreenProps; state: ReplyState } {
  const analysis = precomputedAnalysis(EXAMPLE_REQUEST)!;
  const doc0 = buildBriefDoc(analysis, EMPTY_EDITS);
  const shown = new Map(doc0.questions.map((q) => [q.id, q.text]));
  const match = precomputedMatch(SAMPLE_REPLY, matchContext(analysis, (id) => shown.get(id)), 1)!;
  let state = addMatchResult(EMPTY_REPLIES, analysis, SAMPLE_REPLY, match);
  state = applyReplyAction(state, analysis, { type: "acceptClear" });
  const payment = state.proposals.find((p) => p.decision === "payment" && /online payments/.test(p.quote))!;
  state = applyReplyAction(state, analysis, { type: "useReply", id: payment.id });
  const result = withReplies(analysis, state);
  const doc = buildBriefDoc(result, EMPTY_EDITS);
  const props: BriefScreenProps = {
    result,
    doc,
    edits: EMPTY_EDITS,
    dispatch: () => {},
    title: projectName(doc),
    date: new Date(2026, 11, 22),
    replies: state,
  };
  return { props, state };
}

function render(props: BriefScreenProps): string {
  return renderToStaticMarkup(createElement(BriefScreen, props));
}

const sectionOf = (html: string) => html.match(/<section data-decision-history[\s\S]*?<\/section>/)?.[0] ?? "";
const articleOf = (html: string) => html.match(/<article data-print-brief[\s\S]*<\/article>/)?.[0] ?? "";

describe("Decision history on the Brief tab", () => {
  it("collapsed by default: the heading with the count; the list is in the page but hidden", () => {
    const { props, state } = decidedExample();
    const html = render({ ...props, history: buildDecisionHistory(TIMES, state) });
    const section = sectionOf(html);
    expect(section).toMatch(/<button type="button"[^>]*aria-expanded="false"[^>]*aria-controls="decision-history-list"/);
    expect(textOf(section)).toMatch(/^\s*▸ Decision history \(6\)/);
    expect(section).toMatch(/<div id="decision-history-list" class="hidden">/);
    expect(section).not.toMatch(/<(input|textarea)\b/);
  });

  it("the example after Accept all clear + Use the reply on online payments", () => {
    const { props, state } = decidedExample();
    const text = textOf(sectionOf(render({ ...props, history: buildDecisionHistory(TIMES, state) })));
    expect(text).toContain("Request analysed 20 Dec 2026");
    expect(text).toContain("Questions copied for the client 20 Dec 2026");
    expect(text).toContain("Reply 1 matched 21 Dec 2026");
    expect(text).toMatch(/Accepted Launch date · “live by 15 January” \(R1\) Order handling · “Orders can come on WhatsApp” \(R2\) Pages · “home, menu, contact” \(R3\)/);
    expect(text).toMatch(/Conflicts resolved Payment · “we do want online payments after all” \(R5\) · used the reply/);
    expect(text).toMatch(/Confirms the brief Payment · “cash at the counter is right” \(R6\)/);
    expect(text).toMatch(/Still pending Visual style · “Something modern I guess” \(R4\)/);
    expect(text).not.toContain("No client replies yet.");
  });

  it("no replies: the empty state under the analysis", () => {
    const { props } = decidedExample();
    const text = textOf(sectionOf(render({ ...props, history: buildDecisionHistory({ createdAt: TIMES.createdAt }, EMPTY_REPLIES) })));
    expect(text).toMatch(/Decision history \(0\) .*Request analysed 20 Dec 2026 No client replies yet\./);
    expect(text).not.toContain("Questions copied");
  });

  it("is outside the printed document and hidden in print; without the data it isn't shown", () => {
    const { props, state } = decidedExample();
    const html = render({ ...props, history: buildDecisionHistory(TIMES, state) });
    expect(html.indexOf("data-decision-history")).toBeGreaterThan(html.indexOf("</article>"));
    expect(sectionOf(html)).toMatch(/^<section data-decision-history="true"[^>]*class="[^"]*print:hidden/);
    expect(render(props)).not.toContain("data-decision-history");
  });

  it("exports are byte-identical with and without it: Copy brief / .md, the printed document, the client message", () => {
    const { props, state } = decidedExample();
    const withHistory = { ...props, history: buildDecisionHistory(TIMES, state) };
    expect(documentToMarkdown(briefDocumentOf(withHistory))).toBe(documentToMarkdown(briefDocumentOf(props)));
    expect(articleOf(render(withHistory))).toBe(articleOf(render(props)));
    expect(articleOf(render(props)).length).toBeGreaterThan(1000);
    expect(clientMessage(withHistory.doc)).toBe(clientMessage(props.doc));
    expect(documentToMarkdown(briefDocumentOf(withHistory))).not.toContain("Decision history");
  });

  it("the tour's Brief steps still find their element, once each, with the history shown", () => {
    const { props, state } = decidedExample();
    const html = render({ ...props, history: buildDecisionHistory(TIMES, state) });
    const anchors = guidedSteps({ sampleAvailable: true, hasReply: true, isExample: true }).filter((s) => s.tab === "brief").map((s) => s.anchor);
    expect(anchors).toEqual(["brief-summary", "brief-decisions", "brief-deliverables", "brief-questions", "brief-send"]);
    for (const anchor of anchors) expect(html.match(new RegExp(`data-tour="${anchor}"`, "g")), anchor).toHaveLength(1);
    expect(sectionOf(html)).not.toContain("data-tour");
  });
});
