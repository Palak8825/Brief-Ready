import { describe, expect, it, vi } from "vitest";
import { analyzeRequest } from "./analyze";
import { analyzeText } from "./api-client";
import { buildBrief, type Brief } from "./brief";
import { formatSentences, FREELANCER_NOTE } from "./prompt";
import { formatReviewInput } from "./review";
import type { Candidate } from "./schema";
import { toRequestText } from "./screenshot";
import type { Sentence } from "./sentences";
import { splitRequest } from "./speakers";

/**
 * Speaker-aware input: the freelancer's chat lines are context only, and an
 * answer word alone ("Both", "Yes") is never Confirmed. The model output is
 * scripted, including the mistakes code must catch.
 */

const NOW = new Date("2026-12-21T10:00:00Z");
const OWN_LINE = "Your own line (context only)";

const c = (sentenceId: string, quote: string, label: string, decision: Candidate["decision"], modality: Candidate["modality"] = "required"): Candidate => ({
  label,
  decision,
  modality,
  sentenceId,
  quote,
});

function analyse(text: string, candidates: Candidate[], you: string | null = null): { brief: Brief; sentences: Sentence[] } {
  const { sentences } = splitRequest(text, you);
  return { brief: buildBrief(text, sentences, { candidates, vagueTerms: [] }, NOW), sentences };
}

/** Ids of the freelancer's sentences. */
const freelancerIds = (sentences: readonly Sentence[]) => new Set(sentences.filter((s) => s.speaker === "freelancer").map((s) => s.id));

/** No freelancer line is evidence: not on a kept item, not in "Sentences with no requirement", not cited by a question. */
function expectFreelancerNeverEvidence(brief: Brief, sentences: readonly Sentence[]) {
  const own = freelancerIds(sentences);
  expect(own.size).toBeGreaterThan(0);
  for (const item of brief.items) {
    if (own.has(item.sentenceId)) expect([item.status, item.reasons]).toEqual(["Rejected", [OWN_LINE]]);
  }
  expect(brief.project.filter((p) => own.has(p.sentenceId))).toEqual([]);
  expect(brief.notUsed.filter((n) => own.has(n.sentenceId))).toEqual([]);
  const evidence = new Map(brief.items.map((i) => [i.id, i]));
  for (const q of brief.questions) {
    for (const id of q.itemIds) expect(own.has(evidence.get(id)?.sentenceId ?? "")).toBe(false);
  }
}

describe("the freelancer's lines are context only", () => {
  it("a requirement quoting the freelancer's line is Rejected (\"Your own line (context only)\"), even with a verbatim quote", () => {
    const text = "Rahul: We need a site for our gym.\nYou: Should I host it on Vercel?\nRahul: Ok.\nYou: Great?";
    const { brief, sentences } = analyse(text, [
      c("S1", "We need a site for our gym", "Gym website", "project"),
      c("S2", "host it on Vercel", "Hosting on Vercel", "domain_hosting"),
    ]);
    expect(brief.items.find((i) => i.label === "Hosting on Vercel")).toMatchObject({ status: "Rejected", reasons: [OWN_LINE] });
    expectFreelancerNeverEvidence(brief, sentences);
  });

  it("\"I'll host it on Vercel\" (the freelancer) is never Confirmed", () => {
    const text = "Rahul: We need a site for our gym. Domain is ours already.\nYou: I'll host it on Vercel.\nRahul: Perfect.\nYou: Next week then.";
    const { brief, sentences } = analyse(text, [
      c("S1", "We need a site for our gym", "Gym website", "project"),
      c("S3", "I'll host it on Vercel", "Hosting on Vercel", "domain_hosting"),
    ]);
    expect(brief.items.filter((i) => i.status === "Confirmed" && freelancerIds(sentences).has(i.sentenceId))).toEqual([]);
    expect(brief.items.find((i) => i.quote === "I'll host it on Vercel")?.status).toBe("Rejected");
    expectFreelancerNeverEvidence(brief, sentences);
  });

  it("vague words in the freelancer's line are ignored", () => {
    const text = "Rahul: We need a site for our gym.\nYou: Something modern, ASAP?\nRahul: Ok.\nYou: Noted?";
    const { sentences } = splitRequest(text);
    const brief = buildBrief(text, sentences, { candidates: [], vagueTerms: [{ term: "ASAP", sentenceId: "S2" }] }, NOW);
    expect(brief.vagueTerms).toEqual([]);
  });

  it("the prompt marks them \"[freelancer, context]\" after a note; the review sees the same; a plain message's prompt is unchanged", () => {
    const text = "Neha: Online store please.\nYou: Online payments and COD?\nNeha: Both.";
    const { sentences } = splitRequest(text);
    expect(formatSentences(sentences)).toBe(`${FREELANCER_NOTE}\nS1: Online store please.\nS2 [freelancer, context]: Online payments and COD?\nS3: Both.`);
    expect(formatReviewInput(sentences, [])).toContain("S2 [freelancer, context]: Online payments and COD?");
    const plain = splitRequest("We need a website. Pages: home, menu.").sentences;
    expect(formatSentences(plain)).toBe("S1: We need a website.\nS2: Pages: home, menu.");
  });
});

describe("short answers to the freelancer's question", () => {
  const ORDERING = "Priya: We need a website for our bakery with online ordering.\nYou: Pickup or delivery?\nPriya: Both\nYou: How should customers pay?\nPriya: Only COD";

  it("\"Pickup or delivery?\" → \"Both\": Unclear, with \"Just to confirm: pickup or delivery?\"", () => {
    const { brief, sentences } = analyse(ORDERING, [
      c("S1", "We need a website for our bakery", "Bakery website", "project"),
      c("S1", "online ordering", "Online ordering", "online_ordering"),
      c("S3", "Both", "Pickup and delivery", "fulfilment"),
      c("S5", "Only COD", "Cash on delivery", "payment"),
    ]);
    const both = brief.items.find((i) => i.quote === "Both");
    expect(both).toMatchObject({
      status: "Unclear",
      reasons: ["Short answer to your question (S2): couldn't confirm which option"],
      shortAnswer: { questionSentenceId: "S2", question: "Pickup or delivery?" },
    });
    const confirm = brief.questions.find((q) => q.kind === "short_answer");
    expect(confirm).toMatchObject({ text: "Just to confirm: pickup or delivery?", itemIds: [both!.id], sentenceId: "S3" });
    // Asked once: not also as the generic "pick up … or both?" fulfilment question.
    expect(brief.questions.filter((q) => /pick ?up|deliver/i.test(q.text)).map((q) => q.text)).toEqual(["Just to confirm: pickup or delivery?"]);
    expectFreelancerNeverEvidence(brief, sentences);
  });

  it("\"Only COD\" has its own meaning: it goes through the normal pipeline and is Confirmed", () => {
    const { brief } = analyse(ORDERING, [c("S5", "Only COD", "Cash on delivery", "payment")]);
    expect(brief.items.find((i) => i.quote === "Only COD")).toMatchObject({ status: "Confirmed" });
    expect(brief.items.some((i) => i.shortAnswer)).toBe(false);
  });

  it("an answer word is never Confirmed or ruled out, whatever the model said", () => {
    const text = "Priya: Bakery site please.\nYou: Do you need a blog?\nPriya: No\nYou: And a gallery?\nPriya: Yes!";
    const { brief } = analyse(text, [c("S3", "No", "Blog", "blog", "excluded"), c("S5", "Yes", "Gallery page", "pages")]);
    expect(brief.items.map((i) => [i.quote, i.status])).toEqual([
      ["No", "Unclear"],
      ["Yes", "Unclear"],
    ]);
    expect(brief.questions.filter((q) => q.kind === "short_answer").map((q) => q.text)).toEqual([
      "Just to confirm: do you need a blog?",
      "Just to confirm: and a gallery?",
    ]);
  });

  it("outside a chat an answer word is read as before", () => {
    const text = "We need a bakery site. Delivery or pickup? Both.";
    const { sentences } = splitRequest(text);
    const brief = buildBrief(text, sentences, { candidates: [c("S3", "Both", "Pickup and delivery", "fulfilment")] , vagueTerms: [] }, NOW);
    expect(brief.items[0].shortAnswer).toBeUndefined();
    expect(brief.items[0].reasons).not.toContain("Short answer to your question (S2): couldn't confirm which option");
  });
});

describe("golden chat N (online clothing store)", () => {
  const TEXT = [
    "Neha: I want an online store for my clothing brand. Around 40 products initially",
    "You: Online payments and COD?",
    "Neha: Both. UPI, cards and cash on delivery. We're deciding between Razorpay and Cashfree. Need size and colour filters, wishlist and an admin panel to manage stock",
    "You: Should customers be able to track their orders?",
    "Neha: Yes, but automatic WhatsApp updates can come later. Free shipping above ₹2,000. That's confirmed.",
    "Neha: Returns within 7 days. I'll send the exact refund policy after discussing with my accountant. No mobile app. Website only. International shipping maybe next year.",
  ].join("\n");

  // S1 store · S2 products · S3 (You) payments? · S4 Both. · S5 UPI… · S6 Razorpay… · S7 filters… · S8 (You) tracking?
  // S9 Yes, but… · S10 free shipping · S11 That's confirmed. · S12 returns · S13 refund policy · S14 no app · S15 website only · S16 international
  const CANDIDATES: Candidate[] = [
    c("S1", "I want an online store for my clothing brand", "Online clothing store", "project"),
    c("S2", "Around 40 products initially", "Around 40 products", "other"),
    // The model's mistakes: quoting the freelancer, and reading "Both" / "Yes" from context.
    c("S3", "Online payments and COD", "Online payments and COD", "payment"),
    c("S4", "Both", "Online payments and COD", "payment"),
    c("S5", "UPI", "UPI", "payment"),
    c("S5", "cards", "Cards", "payment"),
    c("S5", "cash on delivery", "Cash on delivery", "payment"),
    c("S6", "We're deciding between Razorpay and Cashfree", "Payment gateway (Razorpay or Cashfree)", "other", "tentative"),
    c("S7", "Need size and colour filters", "Size and colour filters", "other"),
    c("S7", "wishlist", "Wishlist", "other"),
    c("S7", "an admin panel to manage stock", "Admin panel for stock", "other"),
    c("S8", "track their orders", "Order tracking", "other"),
    c("S9", "Yes", "Order tracking", "other"),
    c("S9", "automatic WhatsApp updates can come later", "Automatic WhatsApp order updates", "other", "tentative"),
    c("S10", "Free shipping above ₹2,000", "Free shipping above ₹2,000", "other"),
    c("S12", "Returns within 7 days", "Returns within 7 days", "other"),
    c("S13", "I'll send the exact refund policy", "Refund policy from the client", "content_owner"),
    c("S14", "No mobile app", "Mobile app", "other", "excluded"),
    c("S16", "International shipping maybe next year", "International shipping", "other", "tentative"),
  ];

  const { brief, sentences } = analyse(TEXT, CANDIDATES);

  it("reads the chat: Neha is the client, You the freelancer", () => {
    expect(splitRequest(TEXT).chat).toEqual({ names: ["Neha", "You"], you: "You", auto: true });
    expect(sentences.filter((s) => s.speaker === "freelancer").map((s) => s.text)).toEqual([
      "Online payments and COD?",
      "Should customers be able to track their orders?",
    ]);
  });

  it("UPI, cards and cash on delivery are Confirmed from the explicit sentence (S5)", () => {
    const pay = brief.items.filter((i) => i.decision === "payment" && i.status !== "Rejected");
    expect(pay.map((i) => [i.quote, i.sentenceId, i.status])).toEqual([
      ["UPI", "S5", "Confirmed"],
      ["cards", "S5", "Confirmed"],
      ["cash on delivery", "S5", "Confirmed"],
    ]);
  });

  it("\"Both.\" gives no item, no question and no \"Sentences with no requirement\" entry", () => {
    expect(brief.items.filter((i) => i.sentenceId === "S4")).toEqual([]);
    expect(brief.questions.filter((q) => q.sentenceId === "S4" || /online payments and COD/i.test(q.text))).toEqual([]);
    expect(brief.notUsed.map((n) => n.sentenceId)).not.toContain("S4");
  });

  it("no Confirmed item quotes only \"Yes\": order tracking is Unclear, with a confirm question", () => {
    expect(brief.items.filter((i) => i.status === "Confirmed" && /^yes$/i.test(i.quote))).toEqual([]);
    const tracking = brief.items.find((i) => i.sentenceId === "S9" && i.quote === "Yes");
    expect(tracking).toMatchObject({ status: "Unclear", reasons: ["Short answer to your question (S8): couldn't confirm which option"] });
    expect(brief.questions.find((q) => q.kind === "short_answer")).toMatchObject({
      text: "Just to confirm: should customers be able to track their orders?",
      itemIds: [tracking!.id],
    });
  });

  it("the freelancer's lines are never evidence", () => {
    expectFreelancerNeverEvidence(brief, sentences);
    expect(brief.items.filter((i) => i.sentenceId === "S3" || i.sentenceId === "S8").map((i) => i.status)).toEqual(["Rejected", "Rejected"]);
  });

  it("the rest of the chat goes through the normal pipeline", () => {
    const status = (quote: string) => brief.items.find((i) => i.quote === quote)?.status;
    expect(status("Free shipping above ₹2,000")).toBe("Confirmed");
    expect(status("No mobile app")).toBe("OutOfScope");
    expect(status("International shipping maybe next year")).toBe("Unclear");
    expect(status("automatic WhatsApp updates can come later")).toBe("Unclear");
  });
});

describe("golden chat S (bakery screenshot)", () => {
  // What the screenshot model returns: sides but no names, a date chip, read ticks, an "Edited" label,
  // and the client's reply bubble with its quoted preview of the freelancer's question.
  const MESSAGES = [
    { sender: "", side: "unknown" as const, quoted: "", text: "Today" },
    { sender: "", side: "left" as const, quoted: "", text: "Hi! We need a website for our bakery. Customers should see our menu." },
    { sender: "", side: "right" as const, quoted: "", text: "Sure! Do you need online ordering as well? ✓✓" },
    {
      sender: "",
      side: "left" as const,
      quoted: "You · Do you need online ordering as well?",
      text: "You · Do you need online ordering as well?\nYes, for cake orders with pickup. Edited",
    },
  ];
  const { text } = toRequestText(MESSAGES);

  it("the request text: Client/You from the sides; no preview, \"Edited\", ticks or date chip", () => {
    expect(text).toBe(
      "Client: Hi! We need a website for our bakery. Customers should see our menu.\n" +
        "You: Sure! Do you need online ordering as well?\n" +
        "Client: Yes, for cake orders with pickup.",
    );
  });

  it("\"Sure! Do you need online ordering as well?\" (You) is never evidence", () => {
    const { brief, sentences } = analyse(text, [
      c("S2", "We need a website for our bakery", "Bakery website", "project"),
      c("S3", "Customers should see our menu", "Menu page", "pages"),
      c("S5", "online ordering", "Online ordering", "online_ordering"),
      c("S6", "Yes, for cake orders with pickup", "Online cake orders for pickup", "online_ordering"),
    ]);
    expect(sentences.filter((s) => s.speaker === "freelancer").map((s) => s.text)).toEqual(["Sure!", "Do you need online ordering as well?"]);
    expect(brief.items.find((i) => i.sentenceId === "S5")).toMatchObject({ status: "Rejected", reasons: [OWN_LINE] });
    expect(brief.items.find((i) => i.sentenceId === "S6")).toMatchObject({ status: "Confirmed", fulfilment: ["pickup"] });
    expectFreelancerNeverEvidence(brief, sentences);
  });
});

describe("\"Which one is you?\"", () => {
  const TEXT = "Neha: I want an online store.\nRahul: Online payments and COD?\nNeha: Both\nRahul: Noted, thanks?";
  const extraction = vi.fn(async () =>
    JSON.stringify({ candidates: [c("S2", "Online payments and COD", "Online payments and COD", "payment")], vagueTerms: [] }),
  );

  it("before the choice: a chat with no freelancer, every line the client's (as before)", async () => {
    const result = await analyzeRequest(TEXT, extraction, "m", NOW);
    expect(result.chat).toEqual({ names: ["Neha", "Rahul"], you: null, auto: false });
    expect(result.items[0].status).not.toBe("Rejected");
  });

  it("after picking Rahul: his lines are context only and the answer to his question is guarded", async () => {
    const result = await analyzeRequest(TEXT, extraction, "m", NOW, null, "Rahul");
    expect(result.chat).toEqual({ names: ["Neha", "Rahul"], you: "Rahul", auto: false });
    expect(result.sentences.map((s) => s.speaker)).toEqual(["client", "freelancer", "client", "freelancer"]);
    expect(result.items[0]).toMatchObject({ status: "Rejected", reasons: [OWN_LINE] });
  });

  it("a plain message has no chat field", async () => {
    const result = await analyzeRequest("We need a website for our bakery.", vi.fn(async () => JSON.stringify({ candidates: [], vagueTerms: [] })), "m", NOW);
    expect(result).not.toHaveProperty("chat");
  });

  it("the browser sends the choice as \"you\"; without one the body is unchanged", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({}));
    await analyzeText(TEXT, fetcher, "Rahul");
    await analyzeText(TEXT, fetcher);
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([{ text: TEXT, you: "Rahul" }, { text: TEXT }]);
  });
});
