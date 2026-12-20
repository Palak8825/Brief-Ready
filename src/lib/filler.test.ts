import { describe, expect, it } from "vitest";
import { buildBrief, findNotUsed } from "./brief";
import { loadDraft } from "./draft";
import { isFiller } from "./filler";
import { splitSentences } from "./sentences";

describe("conversational filler", () => {
  it.each([
    ["greeting", ["Hi!", "Hello Priya,", "Hey there!", "Dear team,", "Good morning.", "Hi :)"]],
    ["thanks", ["Thanks!", "Thank you so much for your help.", "Many thanks.", "Thanks again, Meera!", "Cheers", "Much appreciated."]],
    ["apology", ["Sorry for the late reply.", "Apologies for the delay!", "Sorry!"]],
    ["hope you're well", ["Hope you're well.", "I hope you’re doing well!", "Hope this helps."]],
    ["looking forward", ["Looking forward to working with you.", "We're looking forward to it!"]],
    ["let me know", ["Let me know if you need anything else.", "Please let us know what you think."]],
    ["that's great", ["That's great!", "Sounds good.", "Perfect.", "Okay."]],
    ["sign-off", ["Best regards, Meera", "Kind regards", "Warm wishes."]],
    ["context", ["I saw the first design.", "We got your email.", "I've reviewed the draft.", "We have gone through the questions."]],
  ])("%s is filler", (_, sentences) => {
    for (const s of sentences) expect(isFiller(s), s).toBe(true);
  });

  it.each([
    "No online payments",
    "No blog.",
    "No delivery.",
    "Cash only.",
    "15 January.",
    "Thanks, and we also need a blog.",
    "Hi, we need a bakery website.",
    "Hi we need site",
    "Let me know the price.",
    "Sorry, no blog.",
    "Great photos are important.",
    "I saw the first design and want it darker.",
    "We saw your design for the bakery next door and want ours similar.",
  ])("%j is not filler: a real (or partly real) sentence is never suppressed", (s) => {
    expect(isFiller(s)).toBe(false);
  });

  it("is never listed under 'Sentences with no requirement' (short real decisions still are)", () => {
    const text = "Hi! We need a bakery website. No blog. Thanks so much!";
    const sentences = splitSentences(text);
    expect(sentences.map((s) => s.text)).toEqual(["Hi!", "We need a bakery website.", "No blog.", "Thanks so much!"]);
    expect(findNotUsed(sentences, new Set(["S2"])).map((n) => n.text)).toEqual(["No blog."]);
  });

  it("an analysis with a greeting lists no greeting and asks no question about it", () => {
    const text = "Hi! We need a bakery website. Customers can pay when they collect their orders.";
    const sentences = splitSentences(text);
    const brief = buildBrief(
      text,
      sentences,
      {
        candidates: [
          { label: "Bakery website", decision: "project", modality: "required", sentenceId: "S2", quote: "We need a bakery website" },
        ],
        vagueTerms: [],
      },
      new Date(2026, 11, 20),
    );
    expect(brief.notUsed.map((n) => n.sentenceId)).toEqual(["S3"]);
    expect(brief.questions.map((q) => q.text).join(" ")).not.toMatch(/Hi!|Could you clarify/);
  });

  it("drafts saved with old 'Could you clarify' questions drop them on load", () => {
    const text = "We need a site. Something else.";
    const sentences = splitSentences(text);
    const brief = buildBrief(text, sentences, { candidates: [], vagueTerms: [] }, new Date(2026, 11, 20));
    const old = {
      ...brief,
      sentences,
      meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" },
      questions: [
        ...brief.questions,
        { id: "Q99", kind: "not_used", priority: "Low", text: 'Could you clarify: "Something else."?', decision: null, itemIds: [], sentenceId: "S2" },
      ],
    };
    const stored = JSON.stringify({ version: 3, request: text, analysis: old, edits: undefined, replies: undefined });
    const draft = loadDraft({ getItem: () => stored, setItem: () => {}, removeItem: () => {} });
    expect(draft?.analysis?.questions.map((q) => q.id)).toEqual(brief.questions.map((q) => q.id));
  });
});
