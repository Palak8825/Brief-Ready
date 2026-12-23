import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ClientMessage, proposalCardId, TONE_CLASS } from "@/components/ClientMessage";
import { SourceProvider } from "@/components/SourceHighlight";
import { analyzeText, matchText } from "@/lib/api-client";
import { buildBriefDoc, EMPTY_EDITS } from "@/lib/brief-doc";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "@/lib/example";
import { replyToneSpans, toneSpans } from "@/lib/highlight";
import { addMatchResult, applyReplyAction, EMPTY_REPLIES, matchContext, tourConflictAction, withReplies } from "@/lib/reply";

/** The example after "Accept all clear" and "Use the reply", from the committed fixture (no network). */
async function exampleAfterReply() {
  const fetcher = vi.fn<typeof fetch>(async () => {
    throw new Error("the example must not call the network");
  });
  const analysis = await analyzeText(EXAMPLE_REQUEST, fetcher);
  const doc = buildBriefDoc(analysis, EMPTY_EDITS);
  const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
  const matched = await matchText(SAMPLE_REPLY, matchContext(analysis, (id) => shown.get(id)), 1, fetcher);
  let replies = addMatchResult(EMPTY_REPLIES, analysis, SAMPLE_REPLY, matched);
  replies = applyReplyAction(replies, analysis, { type: "acceptClear" });
  const conflict = tourConflictAction(replies, withReplies(analysis, replies));
  expect(conflict?.type).toBe("useReply");
  replies = applyReplyAction(replies, analysis, conflict!);
  const effective = withReplies(analysis, replies);
  const sentences = [...effective.sentences, ...replies.sentences];
  const spans = replyToneSpans(sentences, replies.proposals, effective.items);
  const text = (id: string) => sentences.find((s) => s.id === id)!;
  const inLine = (id: string) => spans.filter((x) => x.start >= text(id).start && x.end <= text(id).end);
  const words = (x: { start: number; end: number }) => fullText(sentences, x);
  return { analysis, replies, effective, sentences, spans, inLine, words };
}

function fullText(sentences: readonly { start: number; end: number; text: string }[], x: { start: number; end: number }) {
  const s = sentences.find((y) => y.start <= x.start && x.end <= y.end)!;
  return s.text.slice(x.start - s.start, x.end - s.start);
}

describe("01 / Client's message after a reply (display only)", () => {
  it("1. a reply line whose proposal is pending or kept open is amber and leads to its proposal", async () => {
    const { replies, analysis, inLine, words } = await exampleAfterReply();
    const r4 = inLine("R4");
    expect(r4).toHaveLength(1);
    const p = replies.proposals.find((x) => x.id === (r4[0].link as { id: string }).id)!;
    expect(r4[0]).toMatchObject({ tone: "unclear", link: { kind: "proposal" } });
    expect(["pending", "kept_open"]).toContain(p.state);
    expect(words(r4[0])).toContain("modern");
    // Kept open stays amber too; accepted answers are not drawn twice (their items colour them).
    const kept = applyReplyAction(replies, analysis, { type: "keepOpen", id: p.id });
    const after = withReplies(analysis, kept);
    const again = replyToneSpans([...after.sentences, ...kept.sentences], kept.proposals, after.items);
    expect(kept.proposals.find((x) => x.id === p.id)!.state).toBe("kept_open");
    expect(again.find((x) => x.link?.kind === "proposal" && x.link.id === p.id)?.tone).toBe("unclear");
    const accepted = new Set(replies.proposals.filter((y) => y.state === "accepted").map((y) => y.id));
    expect(again.some((x) => x.link?.kind === "proposal" && accepted.has(x.link.id))).toBe(false);
  });

  it("2. a reply line that confirms an existing decision is green and leads to that item", async () => {
    const { effective, inLine, words } = await exampleAfterReply();
    const r6 = inLine("R6");
    expect(r6).toHaveLength(1);
    expect(r6[0].tone).toBe("confirmed");
    expect(words(r6[0])).toContain("cash at the counter");
    const link = r6[0].link!;
    expect(link.kind).toBe("item");
    const item = effective.items.find((i) => link.kind === "item" && i.id === link.id)!;
    expect(item.status).toBe("Confirmed");
    expect(item.quote).toBe("we'll take cash at the counter");
  });

  it("3. original quotes the reply replaced stay visible, struck, and lead to the replacing line", async () => {
    const { effective, spans, words } = await exampleAfterReply();
    const replaced = spans.filter((x) => x.tone === "replaced");
    const byLine = new Map(replaced.map((x) => [words(x), x.link]));
    expect(byLine.get("ASAP")).toMatchObject({ kind: "line", sentenceId: "R1" });
    expect([...byLine.entries()].find(([w]) => w.includes("We don't want online payments"))?.[1]).toMatchObject({ kind: "line", sentenceId: "R5" });
    // Each points at the exact words of the reply item that replaced it.
    for (const x of replaced) {
      const item = effective.items.find((i) => i.id === x.itemId)!;
      const by = effective.items.find((i) => i.id === item.supersededBy)!;
      expect(item.status).toBe("Superseded");
      expect(by.fromReply).toBe(true);
      expect(x.link).toEqual({ kind: "line", span: by.offsets, sentenceId: by.sentenceId });
    }
    expect(TONE_CLASS.replaced).toContain("line-through");
    expect(TONE_CLASS.replaced).toContain("text-muted");
  });

  it("4. lines matched to nothing stay plain; statuses are unchanged", async () => {
    const { effective, inLine, spans, sentences } = await exampleAfterReply();
    expect(inLine("R7")).toEqual([]);
    const items = toneSpans(sentences, effective.items);
    expect(items.some((x) => x.start >= sentences.find((s) => s.id === "R7")!.start)).toBe(false);
    const before = JSON.stringify(effective.items);
    replyToneSpans(sentences, [], effective.items);
    expect(JSON.stringify(effective.items)).toBe(before);
    // No span from the reply overlaps an accepted item's own colour.
    for (const x of spans.filter((y) => y.tone !== "replaced")) expect(items.some((y) => y.start < x.end && x.start < y.end)).toBe(false);
  });

  it("never colours a quote whose offsets don't match its text, nor a freelancer line", () => {
    const sentences = [{ id: "R1", message: 1, start: 0, end: 20, text: "Something modern yes" }];
    const p = { id: "P1", state: "pending", quote: "Something modern", offsets: { start: 1, end: 17 } };
    expect(replyToneSpans(sentences, [p], [])).toEqual([]);
    expect(replyToneSpans(sentences, [{ ...p, offsets: { start: 0, end: 16 } }], [])).toHaveLength(1);
    expect(replyToneSpans(sentences, [{ ...p, state: "rejected", offsets: { start: 0, end: 16 } }], [])).toEqual([]);
  });

  it("renders: amber R4 opening its proposal, green R6, struck S1 'ASAP' with 'replaced by R1', plain R7", async () => {
    const { effective, replies } = await exampleAfterReply();
    const html = renderToStaticMarkup(
      createElement(SourceProvider, null, createElement(ClientMessage, { sentences: effective.sentences, replySentences: replies.sentences, items: effective.items, proposals: replies.proposals })),
    );
    const sentence = (id: string) => html.slice(html.indexOf(`data-sentence="${id}"`), html.indexOf("data-sentence=", html.indexOf(`data-sentence="${id}"`) + 5));
    expect(sentence("R4")).toMatch(/data-tone="unclear" data-link="proposal"/);
    expect(sentence("R6")).toMatch(/data-tone="confirmed" data-link="item"/);
    expect(sentence("S1")).toMatch(/data-tone="replaced" data-link="line" aria-label="Replaced by R1: “ASAP”/);
    expect(sentence("S1")).toContain('data-replaced-by="R1"');
    expect(sentence("S4")).toContain('data-replaced-by="R5"');
    expect(sentence("R7")).not.toContain("data-tone");
    expect(proposalCardId("7")).toBe("proposal-7");
  });
});
