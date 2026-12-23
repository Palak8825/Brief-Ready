import { briefMarkdown } from "./brief-document";
import { describe, expect, it, vi } from "vitest";
import { analyzeRequest } from "./analyze";
import { analyzeText } from "./api-client";
import { buildBrief, type Brief } from "./brief";
import { buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { reasonLabels } from "./copy";
import { formatSentences, FREELANCER_NOTE } from "./prompt";
import { formatReviewInput } from "./review";
import type { Candidate } from "./schema";
import { toRequestText } from "./screenshot";
import type { Sentence } from "./sentences";
import { splitRequest } from "./speakers";
import { VISUAL_STYLE_QUESTION } from "./style";
import type { AnalyzeResponse } from "./types";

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
    expect(status("Returns within 7 days")).toBe("Confirmed");
    expect(status("No mobile app")).toBe("OutOfScope");
  });

  // Context-aware questions: uncertainty is not a question. Only an open decision the client
  // hasn't answered, deferred or promised to provide is asked about.
  const item = (quote: string) => brief.items.find((i) => i.quote === quote)!;
  const asksAbout = (id: string) => brief.questions.filter((q) => q.itemIds.includes(id));

  it("A: \"Around 40 products initially\" is a note, never a Confirmed item, and asks nothing", () => {
    expect(brief.items.filter((i) => i.sentenceId === "S2")).toEqual([]);
    expect(brief.notes).toEqual([
      expect.objectContaining({ text: "Approximate quantity ('Around 40 products initially')", sentenceId: "S2", quote: "Around 40 products initially" }),
    ]);
    expect(brief.questions.filter((q) => /40|products/i.test(q.text))).toEqual([]);
    expect(brief.notUsed.map((n) => n.sentenceId)).not.toContain("S2");
  });

  it("F: \"We're deciding between Razorpay and Cashfree\" → Unclear, Undecided between options, asked with the client's own options", () => {
    const gateway = item("We're deciding between Razorpay and Cashfree");
    expect(gateway).toMatchObject({ status: "Unclear", options: ["Razorpay", "Cashfree"] });
    expect(reasonLabels(gateway.reasons)).toEqual(["Undecided between options"]);
    expect(asksAbout(gateway.id)).toEqual([
      expect.objectContaining({ kind: "options", text: "Which payment gateway would you like: Razorpay or Cashfree?", decision: "other", itemIds: [gateway.id] }),
    ]);
  });

  it("B: \"automatic WhatsApp updates can come later\" and \"International shipping maybe next year\" are Deferred, with no question", () => {
    const whatsapp = item("automatic WhatsApp updates can come later");
    const international = item("International shipping maybe next year");
    expect(whatsapp.status).toBe("Unclear");
    expect(reasonLabels(whatsapp.reasons)).toEqual(["Deferred by client ('can come later')"]);
    expect(international.status).toBe("Unclear");
    expect(reasonLabels(international.reasons)).toEqual(["Deferred by client ('maybe next year')"]);
    expect(asksAbout(whatsapp.id)).toEqual([]);
    expect(asksAbout(international.id)).toEqual([]);
  });

  it("C: the refund policy is Awaiting the client, with no question (and none filed under Content owner)", () => {
    const refund = item("I'll send the exact refund policy");
    expect(refund.status).toBe("Unclear");
    expect(reasonLabels(refund.reasons)[0]).toBe("Client will confirm ('after discussing with my accountant')");
    expect(asksAbout(refund.id)).toEqual([]);
    expect(brief.questions.filter((q) => q.decision === "content_owner")).toEqual([]);
  });

  it("the questions: never-mentioned core decisions, the gateway choice and the order-tracking short answer; nothing deferred or awaited", () => {
    expect(brief.questions.map((q) => q.text)).toEqual([
      "When do you need the site to go live?",
      "Which pages should the site have?",
      "Which payment gateway would you like: Razorpay or Cashfree?",
      "Just to confirm: should customers be able to track their orders?",
      VISUAL_STYLE_QUESTION,
      "Do you already have a domain and hosting, or should I set them up?",
      "What would make you consider the site finished?",
    ]);
  });

  it("E/G: no echo question, and every question cites only items of its own decision", () => {
    expectNoEchoAndMatchingCategories(brief);
  });

  it("the brief lists them in Later / future phase, Waiting on the client and Notes", () => {
    const doc = buildBriefDoc(asResponse(brief, sentences), EMPTY_EDITS);
    const md = briefMarkdown(asResponse(brief, sentences), doc);
    expect(doc.lines.filter((l) => l.section === "later").map((l) => l.text)).toEqual(["Automatic WhatsApp order updates", "International shipping"]);
    expect(doc.lines.filter((l) => l.section === "waiting").map((l) => l.text)).toEqual(["Refund policy from the client"]);
    expect(md).toContain("### Later / future phase");
    expect(md).toContain("### Waiting on the client\n- Refund policy from the client — “I'll send the exact refund policy” (S13)");
    expect(md).toContain("### Context from the client\n- Approximate quantity ('Around 40 products initially') — “Around 40 products initially” (S2)");
    // Never "to be confirmed": the client answered for now.
    expect(doc.lines.filter((l) => l.section === "tbc").map((l) => l.text)).not.toContain("Content owner");
  });
});

/** No "Could you clarify: …" echo; a question's items are all on its decision (fulfilment counts as online ordering). */
function expectNoEchoAndMatchingCategories(brief: Brief) {
  const byId = new Map(brief.items.map((i) => [i.id, i]));
  for (const q of brief.questions) {
    expect(q.text).not.toMatch(/could you clarify/i);
    for (const id of q.itemIds) {
      const d = byId.get(id)!.decision;
      expect(d === "fulfilment" ? "online_ordering" : d, q.text).toBe(q.decision);
    }
  }
}

const asResponse = (brief: Brief, sentences: Sentence[]): AnalyzeResponse => ({
  ...brief,
  sentences,
  meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "done" },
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

describe("golden chat S, continued (bakery): deferred, awaited and approximate answers", () => {
  const TEXT = [
    "Client: Hi! We need a website for our bakery. Customers should see our menu.",
    "You: Do you need online ordering as well?",
    "Client: Maybe later. For now, customers should be able to contact us through WhatsApp.",
    "You: How many pages?",
    "Client: We need around 5 pages. Home, About, Menu, Gallery and Contact.",
    "You: Do you want a blog?",
    "Client: Blog nahi chahiye. We don't need that.",
    "You: When should it go live?",
    "Client: End of January. January 28th should work, I think.",
    "You: And the budget?",
    "Client: Budget abhi final nahi hai. I'll confirm after discussing with my partner.",
  ].join("\n");

  const CANDIDATES: Candidate[] = [
    c("S2", "We need a website for our bakery", "Bakery website", "project"),
    c("S3", "Customers should see our menu", "Menu page", "pages"),
    c("S5", "Maybe later", "Online ordering", "online_ordering", "tentative"),
    c("S6", "customers should be able to contact us through WhatsApp", "WhatsApp contact", "other"),
    c("S8", "We need around 5 pages", "Around 5 pages", "pages"),
    c("S9", "Home", "Home page", "pages"),
    c("S9", "About", "About page", "pages"),
    c("S9", "Menu", "Menu page", "pages"),
    c("S9", "Gallery", "Gallery page", "pages"),
    c("S9", "Contact", "Contact page", "pages"),
    c("S11", "Blog nahi chahiye", "Blog", "blog", "excluded"),
    c("S12", "We don't need that", "Blog", "blog", "excluded"),
    c("S14", "End of January", "Launch by end of January", "launch_date"),
    c("S15", "January 28th should work, I think", "Launch on 28 January", "launch_date", "tentative"),
    c("S17", "Budget abhi final nahi hai", "Budget", "other", "tentative"),
  ];

  const { brief, sentences } = analyse(TEXT, CANDIDATES);
  const at = (sentenceId: string, quote: string) => brief.items.find((i) => i.sentenceId === sentenceId && i.quote === quote)!;
  const questionsOn = (decision: string) => brief.questions.filter((q) => q.decision === decision).map((q) => q.text);

  it("splits the chat as expected", () => {
    expect(["S5", "S8", "S9", "S11", "S14", "S15", "S17", "S18"].map((id) => sentences.find((s) => s.id === id)?.text)).toEqual([
      "Maybe later.",
      "We need around 5 pages.",
      "Home, About, Menu, Gallery and Contact.",
      "Blog nahi chahiye.",
      "End of January.",
      "January 28th should work, I think.",
      "Budget abhi final nahi hai.",
      "I'll confirm after discussing with my partner.",
    ]);
  });

  it("\"Maybe later. For now, … WhatsApp.\": online ordering Deferred, WhatsApp contact Confirmed", () => {
    const ordering = at("S5", "Maybe later");
    expect(ordering.status).toBe("Unclear");
    expect(reasonLabels(ordering.reasons)).toEqual(["Deferred by client ('Maybe later')"]);
    expect(at("S6", "customers should be able to contact us through WhatsApp").status).toBe("Confirmed");
    expect(questionsOn("online_ordering")).toEqual([]);
    // Deferred ordering activates nothing: no payment or order-handling questions.
    expect(questionsOn("payment")).toEqual([]);
    expect(questionsOn("order_handling")).toEqual([]);
    expect(brief.checklist.find((r) => r.decision === "online_ordering")?.state).toBe("Unclear");
    expect(brief.checklist.filter((r) => r.decision === "payment" || r.decision === "order_handling").map((r) => r.state)).toEqual(["Dormant", "Dormant"]);
  });

  it("A: \"around 5 pages. Home, About, Menu, Gallery and Contact\": each named page Confirmed, the count a note, no question", () => {
    const pages = brief.items.filter((i) => i.sentenceId === "S9");
    expect(pages.map((i) => [i.quote, i.status])).toEqual([
      ["Home", "Confirmed"],
      ["About", "Confirmed"],
      ["Menu", "Confirmed"],
      ["Gallery", "Confirmed"],
      ["Contact", "Confirmed"],
    ]);
    expect(brief.items.filter((i) => i.sentenceId === "S8")).toEqual([]);
    expect(brief.notes).toEqual([expect.objectContaining({ text: "Total page count approximate ('around 5')", sentenceId: "S8" })]);
    expect(brief.checklist.find((r) => r.decision === "pages")?.state).toBe("Settled");
    expect(questionsOn("pages")).toEqual([]);
  });

  it("\"Blog nahi chahiye. We don't need that.\": blog Out of scope", () => {
    expect(at("S11", "Blog nahi chahiye").status).toBe("OutOfScope");
    expect(brief.checklist.find((r) => r.decision === "blog")).toMatchObject({ state: "Settled", note: "Not wanted" });
  });

  it("\"End of January. January 28th should work, I think.\": the date refined, Unclear (hedged), \"Shall I lock in 28 January?\"", () => {
    const soft = at("S15", "January 28th should work, I think");
    expect(soft).toMatchObject({ status: "Unclear", parsedDate: "2027-01-28" });
    expect(reasonLabels(soft.reasons)).toContain('Tentative ("should work")');
    expect(questionsOn("launch_date")).toEqual(["Shall I lock in 28 January?"]);
    expect(brief.questions.find((q) => q.decision === "launch_date")?.itemIds).toEqual([soft.id]);
  });

  it("\"Budget abhi final nahi hai. I'll confirm after discussing with my partner.\": Awaiting the client, no question", () => {
    const budget = at("S17", "Budget abhi final nahi hai");
    expect(budget.status).toBe("Unclear");
    // Shown alone: the promise explains why it's open.
    expect(reasonLabels(budget.reasons)).toEqual(["Client will confirm ('I'll confirm')"]);
    expect(brief.questions.filter((q) => q.itemIds.includes(budget.id))).toEqual([]);
  });

  it("asks only what is still open, with no echo and every question on its own decision", () => {
    expectNoEchoAndMatchingCategories(brief);
    expectFreelancerNeverEvidence(brief, sentences);
    expect(brief.questions.map((q) => q.text)).toEqual([
      "Shall I lock in 28 January?",
      VISUAL_STYLE_QUESTION,
      "Who will provide the photos, text and prices?",
      "Do you already have a domain and hosting, or should I set them up?",
      "What would make you consider the site finished?",
    ]);
  });

  it("the Brief renders Later / future phase, Waiting on the client and Notes", () => {
    const doc = buildBriefDoc(asResponse(brief, sentences), EMPTY_EDITS);
    const section = (s: string) => doc.lines.filter((l) => l.section === s).map((l) => l.text);
    expect(section("later")).toEqual(["Online ordering"]);
    expect(section("waiting")).toEqual(["Budget"]);
    expect(section("notes")).toEqual(["Total page count approximate ('around 5')"]);
    expect(section("tbc")).not.toContain("Online ordering");
    const md = briefMarkdown(asResponse(brief, sentences), doc);
    expect(md.indexOf("## Key decisions")).toBeLessThan(md.indexOf("### Later / future phase"));
    expect(md).toContain("### Later / future phase\n- Online ordering — “Maybe later” (S5)");
    expect(md).toContain("### Waiting on the client\n- Budget — “Budget abhi final nahi hai” (S17)");
    expect(md).toContain("### Context from the client\n- Total page count approximate ('around 5') — “We need around 5 pages” (S8)");
  });
});

describe("genuine uncertainty is still asked; parking needs the client's words", () => {
  it("D: \"We haven't decided whether we want online ordering.\" → Unclear + a question", () => {
    const text = "We need a website for our bakery. We haven't decided whether we want online ordering.";
    const { brief } = analyse(text, [c("S2", "We haven't decided whether we want online ordering", "Online ordering", "online_ordering", "tentative")]);
    expect(brief.items[0].status).toBe("Unclear");
    expect(reasonLabels(brief.items[0].reasons)).toEqual(['Not decided yet ("haven\'t decided")']);
    expect(brief.questions.filter((q) => q.decision === "online_ordering").map((q) => q.text)).toEqual([
      "Should online ordering be part of this project, or later?",
    ]);
  });

  it("F: \"X or Y, not sure\" is the same pattern", () => {
    const { brief } = analyse("Shopify or WooCommerce, not sure yet.", [c("S1", "Shopify or WooCommerce, not sure yet", "Store platform", "other", "tentative")]);
    expect(brief.items[0]).toMatchObject({ status: "Unclear", options: ["Shopify", "WooCommerce"] });
    expect(brief.questions.map((q) => q.text)).toContain("Which store platform would you like: Shopify or WooCommerce?");
  });

  it("the model's timing hint counts only when the clause has a word that supports it", () => {
    const one = (text: string, quote: string, timing?: Candidate["timing"], decision: Candidate["decision"] = "other") =>
      analyse(text, [{ ...c("S1", quote, "Item", decision), ...(timing && { timing }) }]).brief.items[0];
    // "eventually" alone is a hedge; with the model's "later" it is a deferral.
    expect(one("We'll add reviews eventually.", "We'll add reviews eventually").reasons).toEqual(['tentative wording: "eventually"']);
    expect(one("We'll add reviews eventually.", "We'll add reviews eventually", "later").reasons).toEqual(['deferred: "eventually"']);
    // No supporting word: the hint is ignored.
    expect(one("We need a menu page.", "We need a menu page", "later", "pages").status).toBe("Confirmed");
    expect(one("We need a menu page.", "We need a menu page", "client_will_provide", "pages").status).toBe("Confirmed");
    // "I'll send the photos" answers who provides the content: never parked.
    expect(one("I'll send the photos.", "I'll send the photos", "client_will_provide", "content_owner").status).toBe("Confirmed");
    // With the hint, a plain "I'll send" elsewhere is a promise.
    expect(one("I'll send the brand colours.", "I'll send the brand colours", "client_will_provide", "visual_style").reasons[0]).toBe('awaiting: "I\'ll send"');
  });

  it("\"for now\" defers only with a negation; \"For now, X\" stays Confirmed", () => {
    const blog = analyse("We don't need a blog for now.", [c("S1", "We don't need a blog for now", "Blog", "blog", "excluded")]).brief.items[0];
    expect(blog.status).toBe("Unclear");
    expect(reasonLabels(blog.reasons)).toEqual(["Deferred by client ('for now')"]);
    const contact = analyse("For now, a contact form is enough.", [c("S1", "a contact form is enough", "Contact form", "pages")]).brief.items[0];
    expect(contact.status).toBe("Confirmed");
  });
});

describe("deferral needs a postponement, not a time word", () => {
  it("\"Customers can pay later at pickup\" is not a deferred payment", () => {
    const item = analyse("Customers can pay later at pickup.", [c("S1", "Customers can pay later at pickup", "Pay at pickup", "payment")]).brief.items[0];
    expect(item.reasons.some((r) => r.startsWith("deferred: "))).toBe(false);
  });

  it("a launch date \"later this month\" is a date question, never Deferred", () => {
    const item = analyse("Launch later this month.", [c("S1", "Launch later this month", "Launch", "launch_date")]).brief.items[0];
    expect(item.reasons.some((r) => r.startsWith("deferred: "))).toBe(false);
  });
});
