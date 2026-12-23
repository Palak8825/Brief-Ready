import { describe, expect, it } from "vitest";
import { buildBrief } from "./brief";
import type { Candidate, Decision, Modality, VagueTerm } from "./schema";
import { splitSentences } from "./sentences";
import { reasonLabels } from "./copy";
import { distinctFeature } from "./status";

/** Scenario tests: fixture model outputs through the whole code pipeline. No Gemini calls. */

const REFERENCE_DATE = new Date(2026, 11, 20); // 20 Dec 2026

type Fixture = [label: string, decision: Decision, modality: Modality, sentenceId: string, quote: string];

function brief(text: string, fixtures: Fixture[], vagueTerms: VagueTerm[] = []) {
  const candidates: Candidate[] = fixtures.map(([label, decision, modality, sentenceId, quote]) => ({
    label,
    decision,
    modality,
    sentenceId,
    quote,
  }));
  return buildBrief(text, splitSentences(text), { candidates, vagueTerms }, REFERENCE_DATE);
}

function stateOf(b: ReturnType<typeof brief>, decision: Decision) {
  return b.checklist.find((r) => r.decision === decision)?.state;
}

const BAKERY =
  "We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. " +
  "Maybe a blog later. We don't want online payments, we'll take cash at the counter.";

// Matches what gemini-3.5-flash-lite returned for this text with the 2A prompt.
function bakery() {
  return brief(
    BAKERY,
    [
      ["Website for bakery", "project", "required", "S1", "We need a modern website for our bakery"],
      ["Online cake ordering for pickup", "online_ordering", "required", "S2", "Customers should be able to order cakes online for pickup"],
      ["Blog", "blog", "tentative", "S3", "Maybe a blog later"],
      ["Online payments", "payment", "excluded", "S4", "We don't want online payments"],
      ["Cash payment at the counter", "payment", "required", "S4", "we'll take cash at the counter"],
    ],
    [
      { term: "modern", sentenceId: "S1" },
      { term: "ASAP", sentenceId: "S1" },
    ],
  );
}

describe("bakery example", () => {
  const b = bakery();

  it("puts the project in the overview, not in items or the checklist", () => {
    expect(b.project.map((p) => p.label)).toEqual(["Website for bakery"]);
    expect(b.items.map((i) => i.decision)).not.toContain("project");
    expect(b.checklist.map((r) => r.decision)).not.toContain("project");
  });

  it("assigns item statuses by code", () => {
    expect(b.items.map((i) => [i.label, i.status, i.reasons])).toEqual([
      ["Online cake ordering for pickup", "Confirmed", ["stated as required"]],
      ["Blog", "Unclear", ['deferred: "later"']],
      ["Online payments", "OutOfScope", ["explicit exclusion"]],
      ["Cash payment at the counter", "Confirmed", ["stated as required"]],
      ['Visual style: "modern"', "Unclear", ['vague: "modern"']],
      ['Launch date: "ASAP"', "Unclear", ['vague: "ASAP"']],
    ]);
  });

  it("settles payment from the exclusion plus the cash alternative, with no conflict", () => {
    expect(stateOf(b, "payment")).toBe("Settled");
    expect(b.items.some((i) => i.conflictsWith)).toBe(false);
  });

  it("decision states", () => {
    expect(Object.fromEntries(b.checklist.map((r) => [r.decision, r.state]))).toEqual({
      online_ordering: "Settled",
      order_handling: "Missing",
      payment: "Settled",
      delivery_area: "Dormant",
      pages: "Missing",
      visual_style: "Unclear",
      launch_date: "Unclear",
      content_owner: "Missing",
      domain_hosting: "Missing",
      done_criteria: "Missing",
      blog: "Unclear",
    });
  });

  it("folds pickup into the online_ordering item: fulfilment settled internally, no fulfilment row", () => {
    const ordering = b.items.find((i) => i.decision === "online_ordering");
    expect(ordering?.fulfilment).toEqual(["pickup"]);
    expect(b.checklist.find((r) => r.decision === "online_ordering")?.note).toBe("Fulfilment settled: pickup.");
    expect(b.checklist.map((r) => r.decision)).not.toContain("fulfilment");
  });

  it(
    "10 active = 6 core + online_ordering + 2 ordering children (order_handling, payment) + blog; " +
      "coverage 5/10 = 2 Settled (online_ordering, payment) + 3 Unclear (visual_style, launch_date, blog); " +
      "resolution 2/10; delivery_area Dormant and project not counted",
    () => {
      const active = b.checklist.filter((r) => r.state !== "Dormant");
      const settled = active.filter((r) => r.state === "Settled").map((r) => r.decision);
      const unclear = active.filter((r) => r.state === "Unclear").map((r) => r.decision);
      const dormant = b.checklist.filter((r) => r.state === "Dormant").map((r) => r.decision);

      // The parts of the arithmetic...
      expect(active.map((r) => r.decision).sort()).toEqual(
        [
          "pages", "visual_style", "launch_date", "content_owner", "domain_hosting", "done_criteria", // 6 core
          "online_ordering",
          "order_handling", "payment", // ordering children
          "blog",
        ].sort(),
      );
      expect(settled.sort()).toEqual(["online_ordering", "payment"]);
      expect(unclear.sort()).toEqual(["blog", "launch_date", "visual_style"]);
      expect(dormant).toEqual(["delivery_area"]);

      // ...and the ratios follow from them.
      expect(b.coverage).toEqual({ num: settled.length + unclear.length, den: active.length });
      expect(b.resolution).toEqual({ num: settled.length, den: active.length });
      expect(b.coverage).toEqual({ num: 5, den: 10 });
      expect(b.resolution).toEqual({ num: 2, den: 10 });
    },
  );
});

describe("edge cases", () => {
  it('"We need the site by 15 January." → launch_date Confirmed with a parsed date', () => {
    const b = brief("We need the site by 15 January.", [
      ["Launch by 15 January", "launch_date", "required", "S1", "We need the site by 15 January"],
    ]);
    expect(b.items[0]).toMatchObject({ status: "Confirmed", parsedDate: "2027-01-15" });
    expect(stateOf(b, "launch_date")).toBe("Settled");
  });

  it('"Payments are not a priority." → Unclear weak negative, not OutOfScope', () => {
    const b = brief("Payments are not a priority.", [
      ["Payments", "payment", "weak_negative", "S1", "Payments are not a priority"],
    ]);
    expect(b.items[0]).toMatchObject({ status: "Unclear", reasons: ["weak negative, not an exclusion"] });
  });

  it('"Add online payments. No online payments." → conflict; positive Unclear, both quotes linked', () => {
    const b = brief("Add online payments. No online payments.", [
      ["Online payments", "payment", "required", "S1", "Add online payments"],
      ["No online payments", "payment", "excluded", "S2", "No online payments"],
    ]);
    const [positive, excluded] = b.items;
    expect(positive).toMatchObject({ status: "Unclear", conflictsWith: [excluded.id] });
    expect(positive.reasons).toContain("conflicting statements");
    expect(excluded).toMatchObject({ status: "OutOfScope", conflictsWith: [positive.id] });
    expect(stateOf(b, "payment")).toBe("Unclear");
  });

  it('"We don\'t want online payments, we\'ll take cash at the counter." → OutOfScope + Confirmed alternative, no conflict', () => {
    const b = brief("We don't want online payments, we'll take cash at the counter.", [
      ["Online payments", "payment", "excluded", "S1", "We don't want online payments"],
      ["Cash payment at the counter", "payment", "required", "S1", "we'll take cash at the counter"],
    ]);
    expect(b.items.map((i) => i.status)).toEqual(["OutOfScope", "Confirmed"]);
    expect(b.items.some((i) => i.conflictsWith)).toBe(false);
    expect(stateOf(b, "payment")).toBe("Settled");
  });

  it('"Once the site launches, add analytics." → Confirmed (milestone condition)', () => {
    const b = brief("Once the site launches, add analytics.", [
      ["Analytics", "analytics", "conditional", "S1", "add analytics"],
    ]);
    expect(b.items[0]).toMatchObject({ status: "Confirmed", reasons: ["milestone condition"] });
  });

  it('"If budget allows, add a blog." → Unclear conditional', () => {
    const b = brief("If budget allows, add a blog.", [["Blog", "blog", "conditional", "S1", "add a blog"]]);
    expect(b.items[0]).toMatchObject({ status: "Unclear", reasons: ["conditional"] });
  });

  it('"Delivery must be no later than Friday." → idiom masked, not a negation', () => {
    const b = brief("Delivery must be no later than Friday.", [
      ["Delivery by Friday", "fulfilment", "required", "S1", "Delivery must be no later than Friday"],
    ]);
    expect(b.items[0].status).toBe("Confirmed");
    expect(b.items[0].reasons).not.toContain("negation in clause");
  });

  it('model says required for "We don\'t want a blog" → Unclear (negation in clause), not Confirmed', () => {
    const b = brief("We don't want a blog.", [["Blog", "blog", "required", "S1", "We don't want a blog"]]);
    expect(b.items[0]).toMatchObject({ status: "Unclear", reasons: ["negation in clause"] });
  });
});

describe("exclusion alone", () => {
  const rowOf = (b: ReturnType<typeof brief>, decision: Decision) => b.checklist.find((r) => r.decision === decision);

  it("an excluded blog alone → Settled, Not wanted, and counts towards resolution", () => {
    const b = brief("We don't want a blog.", [["Blog", "blog", "excluded", "S1", "We don't want a blog"]]);
    expect(b.items[0].status).toBe("OutOfScope");
    expect(rowOf(b, "blog")).toMatchObject({ state: "Settled", note: "Not wanted" });
    // 6 always-on (Missing) + blog (Settled) = 7 active.
    expect(b.resolution).toEqual({ num: 1, den: 7 });
    expect(b.coverage).toEqual({ num: 1, den: 7 });
  });

  it("an excluded analytics item alone → Settled, Not wanted", () => {
    const b = brief("No analytics please.", [["Analytics", "analytics", "excluded", "S1", "No analytics"]]);
    expect(rowOf(b, "analytics")).toMatchObject({ state: "Settled", note: "Not wanted" });
  });

  it("an excluded payment alone stays Unclear (core decision)", () => {
    const b = brief("We don't want online payments.", [
      ["Online payments", "payment", "excluded", "S1", "We don't want online payments"],
    ]);
    expect(b.items[0].status).toBe("OutOfScope");
    expect(rowOf(b, "payment")).toMatchObject({ state: "Unclear", note: "Excluded, but no alternative stated." });
  });

  it("an excluded pages item alone stays Unclear (core decision)", () => {
    const b = brief("No gallery page.", [["Gallery page", "pages", "excluded", "S1", "No gallery page"]]);
    expect(rowOf(b, "pages")).toMatchObject({ state: "Unclear", note: "Excluded, but no alternative stated." });
  });

  it("an excluded blog plus a positive blog request → conflict, blog Unclear", () => {
    const b = brief("Add a blog. We don't want a blog.", [
      ["Blog", "blog", "required", "S1", "Add a blog"],
      ["No blog", "blog", "excluded", "S2", "We don't want a blog"],
    ]);
    const [positive, excluded] = b.items;
    expect(positive).toMatchObject({ status: "Unclear", conflictsWith: [excluded.id] });
    expect(positive.reasons).toContain("conflicting statements");
    expect(excluded).toMatchObject({ status: "OutOfScope", conflictsWith: [positive.id] });
    expect(rowOf(b, "blog")?.state).toBe("Unclear");
    expect(rowOf(b, "blog")?.note).toBeUndefined();
  });
});

const YOGA =
  "We need a simple site for our yoga studio by 15 January. Add online payments. " +
  "Actually, no online payments please. Payments are not a priority anyway. " +
  "Once the site launches, add analytics. If budget allows, add a blog. We don't want a newsletter.";

/** What gemini-3.5-flash-lite returned live for YOGA before the 2B prompt fix: nothing for S2. */
const YOGA_LIVE: Fixture[] = [
  ["Website for yoga studio", "project", "required", "S1", "We need a simple site for our yoga studio"],
  ["Launch by 15 January", "launch_date", "required", "S1", "by 15 January"],
  ["No online payments", "payment", "excluded", "S3", "no online payments please"],
  ["Payments", "payment", "weak_negative", "S4", "Payments are not a priority anyway"],
  ["Analytics", "analytics", "conditional", "S5", "add analytics"],
  ["Blog", "blog", "conditional", "S6", "add a blog"],
  ["Newsletter", "other", "excluded", "S7", "We don't want a newsletter"],
];
const YOGA_VAGUE: VagueTerm[] = [{ term: "simple", sentenceId: "S1" }];
const YOGA_S2: Fixture = ["Online payments", "payment", "required", "S2", "Add online payments"];

describe("F1: nothing from the request silently disappears", () => {
  it("lists a sentence with no verified item and no vague term under 'Not used in the brief'", () => {
    const b = brief(YOGA, YOGA_LIVE, YOGA_VAGUE);
    expect(b.notUsed).toEqual([
      {
        sentenceId: "S2",
        text: "Add online payments.",
        note: "No requirement was extracted from this sentence — check it manually",
      },
    ]);
  });

  it("a sentence whose only candidate was rejected is also not used", () => {
    const b = brief("Add a gallery page.", [["Gallery", "pages", "required", "S1", "Add a photo gallery"]]);
    expect(b.notUsed.map((n) => n.sentenceId)).toEqual(["S1"]);
  });

  it("a sentence with only a vague term counts as used", () => {
    const b = brief("Make it nice.", [], [{ term: "nice", sentenceId: "S1" }]);
    expect(b.notUsed).toEqual([]);
  });

  it("is empty once every sentence is extracted", () => {
    expect(brief(YOGA, [...YOGA_LIVE, YOGA_S2], YOGA_VAGUE).notUsed).toEqual([]);
  });
});

describe("F2: vague terms attach only to the item whose quote contains them", () => {
  const b = brief(YOGA, YOGA_LIVE, YOGA_VAGUE);

  it('"simple" in the project wording does not lower launch_date: Confirmed with 2027-01-15', () => {
    const launch = b.items.find((i) => i.decision === "launch_date" && i.modality !== null);
    expect(launch).toMatchObject({ status: "Confirmed", parsedDate: "2027-01-15", reasons: ["stated as required"] });
    expect(stateOf(b, "launch_date")).toBe("Settled");
  });

  it('"simple" spawns a visual_style Unclear item from the project', () => {
    const visual = b.items.filter((i) => i.decision === "visual_style");
    expect(visual).toMatchObject([{ status: "Unclear", quote: "simple", reasons: ['vague: "simple"'] }]);
    expect(stateOf(b, "visual_style")).toBe("Unclear");
  });

  it("clean and professional also map to visual_style", () => {
    for (const word of ["clean", "professional"]) {
      const text = `We need a ${word} website for our studio.`;
      const out = brief(text, [["Website", "project", "required", "S1", `We need a ${word} website for our studio`]], [
        { term: word, sentenceId: "S1" },
      ]);
      expect(out.items.map((i) => [i.decision, i.quote])).toEqual([["visual_style", word]]);
    }
  });

  it("a vague word inside another item's quote belongs to that item, not the project", () => {
    const text = "We need a website for our cafe with a modern menu page.";
    const out = brief(
      text,
      [
        ["Website", "project", "required", "S1", "We need a website for our cafe"],
        ["Menu page", "pages", "required", "S1", "a modern menu page"],
      ],
      [{ term: "modern", sentenceId: "S1" }],
    );
    expect(out.items.map((i) => [i.decision, i.status, i.reasons])).toEqual([
      ["pages", "Unclear", ["stated as required", 'vague: "modern"']],
    ]);
  });

  it("a vague word in the same clause but outside the item's quote does not lower it", () => {
    const text = "Add a simple contact form.";
    const out = brief(text, [["Contact form", "pages", "required", "S1", "contact form"]], [
      { term: "simple", sentenceId: "S1" },
    ]);
    expect(out.items[0]).toMatchObject({ status: "Confirmed" });
  });
});

describe("F3: conflicts need a positive item against an OutOfScope item", () => {
  // YOGA's S3 says "Actually", which is a correction since 2C; without the marker it is a conflict.
  const text = YOGA.replace("Actually, no online payments please.", "No online payments please.");
  const fixtures: Fixture[] = [...YOGA_LIVE, YOGA_S2].map((f) =>
    f[4] === "no online payments please" ? [f[0], f[1], f[2], f[3], "No online payments please"] : f,
  );
  const b = brief(text, fixtures, YOGA_VAGUE);
  const byQuote = (q: string) => b.items.find((i) => i.quote === q)!;

  it('"Add online payments" (S2) is Unclear, conflicting with S3, linked both ways', () => {
    const add = byQuote("Add online payments");
    const no = byQuote("No online payments please");
    expect(add).toMatchObject({ status: "Unclear", conflictsWith: [no.id] });
    expect(add.reasons).toContain("conflicting statements");
    expect(no.conflictsWith).toEqual([add.id]);
  });

  it('"Payments are not a priority" is Unclear weak negative with no conflict link', () => {
    const weak = byQuote("Payments are not a priority anyway");
    expect(weak).toMatchObject({ status: "Unclear", reasons: ["weak negative, not an exclusion"] });
    expect(weak.conflictsWith).toBeUndefined();
  });

  it("without S2 there is no conflict at all (the live failure case)", () => {
    expect(brief(YOGA, YOGA_LIVE, YOGA_VAGUE).items.some((i) => i.conflictsWith)).toBe(false);
  });

  it("a negated item the model called required is not positive", () => {
    const out = brief("We don't want a blog. No blog.", [
      ["Blog", "blog", "required", "S1", "We don't want a blog"],
      ["No blog", "blog", "excluded", "S2", "No blog"],
    ]);
    expect(out.items.some((i) => i.conflictsWith)).toBe(false);
  });

  it("a conditional request still conflicts with an exclusion", () => {
    const out = brief("If budget allows, add a blog. We don't want a blog.", [
      ["Blog", "blog", "conditional", "S1", "add a blog"],
      ["No blog", "blog", "excluded", "S2", "We don't want a blog"],
    ]);
    expect(out.items[0].reasons).toEqual(["conditional", "conflicting statements"]);
  });
});

describe("F4: standalone fulfilment", () => {
  it('"Delivery must be no later than Friday." with no ordering → filed as other, no online_ordering row', () => {
    const b = brief("Delivery must be no later than Friday.", [
      ["Delivery by Friday", "fulfilment", "required", "S1", "Delivery must be no later than Friday"],
    ]);
    expect(b.items[0]).toMatchObject({ decision: "other", status: "Confirmed" });
    expect(b.items[0].fulfilment).toBeUndefined();
    expect(b.checklist.map((r) => r.decision)).not.toContain("online_ordering");
    expect(stateOf(b, "delivery_area")).toBeUndefined(); // hidden: ordering never mentioned (B3)
    expect(stateOf(b, "other")).toBe("Settled");
  });

  it("with an ordering item, a fulfilment item still attaches to online_ordering", () => {
    const b = brief("Customers can order cakes online. We also deliver locally.", [
      ["Online ordering", "online_ordering", "required", "S1", "Customers can order cakes online"],
      ["Local delivery", "fulfilment", "required", "S2", "We also deliver locally"],
    ]);
    expect(b.items[1]).toMatchObject({ decision: "fulfilment", fulfilment: ["delivery"] });
    expect(b.checklist.find((r) => r.decision === "online_ordering")?.note).toBe("Fulfilment settled: delivery.");
    expect(stateOf(b, "delivery_area")).toBe("Missing");
  });
});

describe("client questions", () => {
  const list = (b: ReturnType<typeof brief>) => b.questions.map((q) => [q.priority, q.text]);
  const sourcesOf = (b: ReturnType<typeof brief>, q: ReturnType<typeof brief>["questions"][number]) =>
    [...new Set(q.itemIds.map((id) => b.items.find((i) => i.id === id)?.sentenceId))].sort();

  it("several vague words on one decision: one question names them all, sources stay with each", () => {
    const text =
      "We need a modern website for our bakery. We sell cakes. We open at 8. We are in Leeds. The design should be minimal.";
    const b = brief(
      text,
      [
        ["Website for bakery", "project", "required", "S1", "We need a modern website for our bakery"],
        ["Minimal design", "visual_style", "preferred", "S5", "The design should be minimal"],
      ],
      [
        { term: "modern", sentenceId: "S1" },
        { term: "minimal", sentenceId: "S5" },
      ],
    );
    const visual = b.questions.filter((q) => q.decision === "visual_style");
    expect(visual).toHaveLength(1);
    expect(visual[0].text).toBe('You said "modern" and "minimal". What do these mean to you? Are there sites you like?');
    expect(sourcesOf(b, visual[0])).toEqual(["S1", "S5"]);
  });

  it("the same vague word twice is named once; one word keeps the short question", () => {
    const text = "We need a modern website for our bakery. Make the menu modern.";
    const b = brief(
      text,
      [
        ["Website for bakery", "project", "required", "S1", "We need a modern website for our bakery"],
        ["Modern menu", "visual_style", "preferred", "S2", "Make the menu modern"],
      ],
      [
        { term: "modern", sentenceId: "S1" },
        { term: "Modern", sentenceId: "S2" },
      ],
    );
    expect(b.questions.find((q) => q.decision === "visual_style")?.text).toBe(
      'What does "modern" mean to you? Are there sites you like?',
    );
  });

  it("several vague launch words: 'You said \"ASAP\" and \"soon\". What date do these mean for you?'", () => {
    const text = "We need a website ASAP. Launch soon.";
    const b = brief(
      text,
      [
        ["Website", "project", "required", "S1", "We need a website ASAP"],
        ["Launch soon", "launch_date", "required", "S2", "Launch soon"],
      ],
      [
        { term: "ASAP", sentenceId: "S1" },
        { term: "soon", sentenceId: "S2" },
      ],
    );
    const launch = b.questions.find((q) => q.decision === "launch_date");
    expect(launch?.text).toBe('You said "ASAP" and "soon". What date do these mean for you?');
    expect(sourcesOf(b, launch!)).toEqual(["S1", "S2"]);
  });

  it("bakery: the actual ranked list (7 questions, done criteria last as it was never stated; the deferred blog is not asked about)", () => {
    expect(list(bakery())).toEqual([
      ["High", 'What date does "ASAP" mean for you?'],
      ["High", "When someone places an order, how should you be notified: email, WhatsApp, or an admin page?"],
      ["High", "Which pages should the site have?"],
      ["Medium", 'What does "modern" mean to you? Are there sites you like?'],
      ["Medium", "Who will provide the photos, text and prices?"],
      ["Medium", "Do you already have a domain and hosting, or should I set them up?"],
      ["Medium", "What would make you consider the site finished?"],
    ]);
  });

  it("each question links to its decision and source items", () => {
    const b = bakery();
    const asap = b.questions[0];
    const asapItem = b.items.find((i) => i.quote === "ASAP")!;
    expect(asap).toMatchObject({ id: "Q1", decision: "launch_date", itemIds: [asapItem.id] });
    expect(b.questions[2]).toMatchObject({ decision: "pages", itemIds: [] });
  });

  it("yoga (with S2): the 'Actually' correction gives a Low confirm (unticked by default), not a conflict", () => {
    expect(list(brief(YOGA, [...YOGA_LIVE, YOGA_S2], YOGA_VAGUE))).toEqual([
      ["High", "Which pages should the site have?"],
      ["Medium", 'What does "simple" mean to you? Are there sites you like?'],
      ["Medium", "Who will provide the photos, text and prices?"],
      ["Medium", "Do you already have a domain and hosting, or should I set them up?"],
      ["Medium", "What would make you consider the site finished?"],
      ["Low", "Just to confirm: no online payments please?"],
      ["Low", "Should we include blog now, or only if budget allows?"],
    ]);
  });

  it("yoga as returned live (S2 dropped): payment question; S2 is listed as unused but never asked about", () => {
    const b = brief(YOGA, YOGA_LIVE, YOGA_VAGUE);
    expect(b.questions.find((q) => q.decision === "payment")).toMatchObject({ priority: "High", text: "How should customers pay?" });
    expect(b.notUsed.map((n) => n.sentenceId)).toEqual(["S2"]);
    expect(b.questions.every((q) => q.decision !== null)).toBe(true);
    expect(b.questions.map((q) => q.text).join(" ")).not.toContain("Could you clarify");
  });

  it("launch date missing, fulfilment not stated, weak negative", () => {
    const b = brief("Customers can order cakes online. Analytics are not a priority.", [
      ["Online ordering", "online_ordering", "required", "S1", "Customers can order cakes online"],
      ["Analytics", "analytics", "weak_negative", "S2", "Analytics are not a priority"],
    ]);
    const texts = b.questions.map((q) => q.text);
    expect(texts).toContain("When do you need the site to go live?");
    expect(texts).toContain("Should customers pick up their orders, get them delivered, or both?");
    expect(texts).toContain("Should we include analytics, or leave it out for now?");
    expect(texts).toContain("How should customers pay?");
    expect(b.questions.findIndex((q) => q.kind === "fulfilment")).toBeLessThan(
      b.questions.findIndex((q) => q.kind === "order_handling"),
    );
  });

  it("no question for Settled or Not wanted decisions", () => {
    const b = brief("We need the site by 15 January. We don't want a blog.", [
      ["Launch", "launch_date", "required", "S1", "We need the site by 15 January"],
      ["No blog", "blog", "excluded", "S2", "We don't want a blog"],
    ]);
    expect(b.questions.map((q) => q.decision)).not.toContain("launch_date");
    expect(b.questions.map((q) => q.decision)).not.toContain("blog");
  });
});

describe("corrections v1", () => {
  const byQuote = (b: ReturnType<typeof brief>, q: string) => b.items.find((i) => i.quote === q)!;

  it('"Add online payments. Actually, no online payments please." → S1 Superseded, S2 OutOfScope, no conflict', () => {
    const b = brief("Add online payments. Actually, no online payments please.", [
      ["Online payments", "payment", "required", "S1", "Add online payments"],
      ["No online payments", "payment", "excluded", "S2", "no online payments please"],
    ]);
    const earlier = byQuote(b, "Add online payments");
    const later = byQuote(b, "no online payments please");
    expect(earlier).toMatchObject({ status: "Superseded", supersededBy: later.id, correctionMarker: "Actually" });
    expect(earlier.reasons).toContain("corrected by the client in S2");
    expect(later).toMatchObject({ status: "OutOfScope", supersedes: [earlier.id] });
    expect(b.items.some((i) => i.conflictsWith)).toBe(false);

    const row = b.checklist.find((r) => r.decision === "payment")!;
    expect(row.itemIds).toEqual([later.id]); // Superseded items are not counted
    expect(row.note).toContain("Corrected in S2 (“Actually…”)");
    expect(b.questions.find((q) => q.decision === "payment")).toMatchObject({
      kind: "correction_confirm",
      priority: "Low",
      text: "Just to confirm: no online payments please?",
      itemIds: [later.id, earlier.id],
    });
    expect(b.questions.some((q) => q.kind === "conflict")).toBe(false);
  });

  it('"Add a blog. We don\'t want a blog." (no marker) → still a conflict', () => {
    const b = brief("Add a blog. We don't want a blog.", [
      ["Blog", "blog", "required", "S1", "Add a blog"],
      ["No blog", "blog", "excluded", "S2", "We don't want a blog"],
    ]);
    expect(b.items.some((i) => i.status === "Superseded")).toBe(false);
    expect(byQuote(b, "Add a blog").conflictsWith).toBeDefined();
    expect(b.questions.find((q) => q.decision === "blog")?.kind).toBe("conflict");
  });

  it("the later item is evaluated by the normal rules: exclusion → positive", () => {
    const b = brief("No blog. On second thought, add a blog.", [
      ["No blog", "blog", "excluded", "S1", "No blog"],
      ["Blog", "blog", "required", "S2", "add a blog"],
    ]);
    expect(byQuote(b, "No blog")).toMatchObject({ status: "Superseded", correctionMarker: "On second thought" });
    expect(byQuote(b, "add a blog").status).toBe("Confirmed");
    expect(b.checklist.find((r) => r.decision === "blog")).toMatchObject({ state: "Settled" });
  });

  it("different values: a corrected launch date", () => {
    const b = brief("We need the site by 15 January. Change of plan, we need it by 1 February.", [
      ["Launch", "launch_date", "required", "S1", "We need the site by 15 January"],
      ["Launch", "launch_date", "required", "S2", "we need it by 1 February"],
    ]);
    expect(b.items.map((i) => [i.status, i.parsedDate])).toEqual([
      ["Superseded", "2027-01-15"],
      ["Confirmed", "2027-02-01"],
    ]);
  });

  it("two positive items without differing values are not a correction", () => {
    const b = brief("Add a gallery page. Actually, also add a contact page.", [
      ["Gallery", "pages", "required", "S1", "Add a gallery page"],
      ["Contact", "pages", "required", "S2", "also add a contact page"],
    ]);
    expect(b.items.map((i) => i.status)).toEqual(["Confirmed", "Confirmed"]);
  });

  it('"instead" replaces an earlier positive item', () => {
    const b = brief("Add a gallery page. Add a contact page instead.", [
      ["Gallery", "pages", "required", "S1", "Add a gallery page"],
      ["Contact", "pages", "required", "S2", "Add a contact page instead"],
    ]);
    expect(b.items.map((i) => i.status)).toEqual(["Superseded", "Confirmed"]);
  });
});

describe("newsletter is other, not pages (2D)", () => {
  it('"We don\'t want a newsletter." settles other as Not wanted and still asks about pages', () => {
    const b = brief("We need a website for our yoga studio. We don't want a newsletter.", [
      ["Yoga studio website", "project", "required", "S1", "We need a website for our yoga studio"],
      ["Newsletter", "other", "excluded", "S2", "We don't want a newsletter"],
    ]);
    expect(b.items.find((i) => i.label === "Newsletter")).toMatchObject({ decision: "other", status: "OutOfScope" });
    expect(b.checklist.find((r) => r.decision === "other")).toMatchObject({ state: "Settled", note: "Not wanted" });
    expect(stateOf(b, "pages")).toBe("Missing");
    expect(b.questions.some((q) => q.decision === "pages")).toBe(true);
  });
});

describe("B5: how orders arrive settles order handling", () => {
  it.each([
    ["online_ordering", "Customers should call us to place orders.", "Customers should call us to place orders", "phone"],
    ["other", "Orders come in on WhatsApp.", "Orders come in on WhatsApp", "WhatsApp"],
    ["order_handling", "Customers email their orders to us.", "Customers email their orders to us", "email"],
  ])("filed as %s: %j → order_handling Settled (by %s), no order-handling question", (decision, text, quote, channel) => {
    const b = brief(text, [["Orders", decision as Decision, "required", "S1", quote]]);
    expect(b.items[0]).toMatchObject({ decision: "order_handling", status: "Confirmed" });
    expect(b.items[0].reasons).toContain(`order channel: ${channel}`);
    expect(stateOf(b, "order_handling")).toBe("Settled");
    expect(b.questions.some((q) => q.decision === "order_handling")).toBe(false);
  });

  it("ordering on the website is still online ordering", () => {
    const b = brief("Customers can order online and pay by card.", [
      ["Online ordering", "online_ordering", "required", "S1", "Customers can order online"],
    ]);
    expect(b.items[0].decision).toBe("online_ordering");
  });
});

describe("B6: one exclusion, human titles", () => {
  it("a restated exclusion is one Out-of-scope item that records the restatement", () => {
    const b = brief("We don't want online ordering. Customers should call us. We still don't want online ordering.", [
      ["Online ordering", "online_ordering", "excluded", "S1", "We don't want online ordering"],
      ["Online ordering", "online_ordering", "excluded", "S3", "We still don't want online ordering"],
    ]);
    const out = b.items.filter((i) => i.status === "OutOfScope");
    expect(out).toHaveLength(1);
    expect(out[0].reasons).toContain("restated in S3");
    expect(stateOf(b, "online_ordering")).toBe("Settled");
    expect(b.checklist.find((r) => r.decision === "online_ordering")?.note).toBe("Not wanted");
    expect(b.notUsed.map((n) => n.sentenceId)).toEqual(["S2"]);
  });

  it.each([["online_ordering"], ["online ordering"], ["payment"], ["domain and hosting"]])(
    "a label like %j is a code, never a title",
    (label) => {
      const decision = label.includes("payment") ? "payment" : label.includes("domain") ? "domain_hosting" : "online_ordering";
      const b = brief("Customers can order cakes online. Pay by card. We have a domain.", [
        [label, decision as Decision, "required", decision === "payment" ? "S2" : decision === "online_ordering" ? "S1" : "S3",
          decision === "payment" ? "Pay by card" : decision === "online_ordering" ? "Customers can order cakes online" : "We have a domain"],
      ]);
      expect(b.items[0].label).toBe({ online_ordering: "Online ordering", payment: "Payment", domain_hosting: "Domain and hosting" }[decision]);
    },
  );
});

describe("C4: order-handling question wording", () => {
  const orderQ = (b: ReturnType<typeof brief>) => b.questions.find((q) => q.decision === "order_handling")?.text;

  it("online ordering confirmed: asks how the client is notified", () => {
    expect(orderQ(bakery())).toBe("When someone places an order, how should you be notified: email, WhatsApp, or an admin page?");
  });

  it("ordering not confirmed: asks whether the site takes orders at all", () => {
    const text = "We need a website for our bakery. Maybe customers could order cakes.";
    const b = brief(text, [
      ["Website for bakery", "project", "required", "S1", "We need a website for our bakery"],
      ["Cake orders", "online_ordering", "tentative", "S2", "Maybe customers could order cakes"],
    ]);
    expect(orderQ(b)).toBe("Should the site take orders, or just send customers to call/WhatsApp you?");
  });

  it("never asks about staffing, payment or delivery, and never assumes an admin dashboard", () => {
    for (const b of [bakery()]) {
      const q = orderQ(b)!;
      expect(q).not.toMatch(/who will handle|staff|pay|deliver|dashboard/i);
    }
  });
});

describe("D4: 'Actually … too' adds an option, it doesn't correct", () => {
  it("'Actually, delivery too.' keeps pickup; 'Actually, delivery instead.' still corrects it", () => {
    const too = "Customers can order cakes online for pickup. Actually, delivery too.";
    const b = brief(too, [
      ["Online ordering for pickup", "online_ordering", "required", "S1", "Customers can order cakes online for pickup"],
      ["Delivery", "online_ordering", "required", "S2", "Actually, delivery too"],
    ]);
    expect(b.items.map((i) => [i.label, i.status])).toEqual([
      ["Online ordering for pickup", "Confirmed"],
      ["Delivery", "Confirmed"],
    ]);

    const instead = "Customers can order cakes online for pickup. Actually, delivery instead.";
    const c = brief(instead, [
      ["Online ordering for pickup", "online_ordering", "required", "S1", "Customers can order cakes online for pickup"],
      ["Delivery", "online_ordering", "required", "S2", "Actually, delivery instead"],
    ]);
    expect(c.items.find((i) => i.label === "Online ordering for pickup")?.status).toBe("Superseded");
  });
});

describe("D5: distinct features stay distinct", () => {
  it("reservations and registration filed as online ordering become their own features, with the reason shown", () => {
    const text = "We need a restaurant website. Customers should be able to reserve tables online. Students can register online.";
    const b = brief(text, [
      ["Restaurant website", "project", "required", "S1", "We need a restaurant website"],
      ["Online table reservations", "online_ordering", "required", "S2", "Customers should be able to reserve tables online"],
      ["Online registration", "online_ordering", "required", "S3", "Students can register online"],
    ]);
    expect(b.items.map((i) => [i.label, i.decision])).toEqual([
      ["Online table reservations", "other"],
      ["Online registration", "other"],
    ]);
    expect(reasonLabels(b.items[0].reasons)).toContain("A separate feature (table reservations), not online ordering");
    expect(b.checklist.map((r) => r.decision)).not.toContain("online_ordering");
    expect(b.questions.map((q) => q.decision)).not.toContain("order_handling");
  });

  it("ordering stays ordering, even next to a booking word", () => {
    expect(distinctFeature("Customers can order cakes online for pickup")).toBeNull();
    expect(distinctFeature("Customers can buy tickets and reserve seats")).toBeNull();
    expect(distinctFeature("We have already registered the domain")).toBeNull();
    expect(distinctFeature("it would be nice if they could reserve tables online")).toBe("table reservations");
  });
});
