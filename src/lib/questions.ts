import type { NotUsedSentence } from "./brief";
import type { ChecklistDecision, ChecklistRow } from "./checklist";
import type { Sentence } from "./sentences";
import { isDelegatedReason, isTentativeReason, isUnknownReason } from "./clause";
import { decisionName } from "./copy";
import type { BriefItem } from "./status";

/**
 * Client questions from deterministic templates: at most one per unresolved
 * decision, plus one per sentence that was not used in the brief.
 */

export type Priority = "High" | "Medium" | "Low";

export type QuestionKind =
  | "launch_vague"
  | "launch_missing"
  | "conflict"
  | "correction_confirm"
  | "fulfilment"
  | "order_handling"
  | "pages"
  | "payment"
  | "visual_vague"
  | "visual_missing"
  | "delivery_area"
  | "weak_negative"
  | "content_owner"
  | "domain_hosting"
  | "done_criteria"
  | "clarify_item"
  | "tentative"
  | "conditional"
  | "not_used";

export interface Question {
  id: string;
  kind: QuestionKind;
  priority: Priority;
  text: string;
  /** Null for questions about a sentence that was not used. */
  decision: ChecklistDecision | null;
  itemIds: string[];
  sentenceId?: string;
  /** Set when an accepted client-reply answer covers it, e.g. "R2". It then leaves the client message. */
  answeredIn?: string;
  /** Overrides the rank-based default for "include in client message" (follow-up questions). */
  defaultIncluded?: boolean;
}

/** Template order: ties within a priority are broken by this, then checklist order. */
const KIND_RANK: readonly QuestionKind[] = [
  "launch_vague",
  "launch_missing",
  "conflict",
  "fulfilment",
  "order_handling",
  "pages",
  "payment",
  "correction_confirm",
  "visual_vague",
  "visual_missing",
  "delivery_area",
  "weak_negative",
  "content_owner",
  "domain_hosting",
  "done_criteria",
  "clarify_item",
  "tentative",
  "conditional",
  "not_used",
];

const PRIORITY_RANK: Record<Priority, number> = { High: 0, Medium: 1, Low: 2 };

const OPTIONAL_DECISIONS = new Set<ChecklistDecision>(["blog", "analytics", "other"]);

const MISSING_TEMPLATES: Partial<Record<ChecklistDecision, [QuestionKind, Priority, string]>> = {
  launch_date: ["launch_missing", "High", "When do you need the site to go live?"],
  order_handling: ["order_handling", "High", "How should new orders reach you, and who will handle them?"],
  pages: ["pages", "High", "Which pages should the site have?"],
  payment: ["payment", "High", "How should customers pay?"],
  visual_style: ["visual_missing", "Medium", "Do you have a look or reference sites in mind?"],
  delivery_area: ["delivery_area", "Medium", "Which areas should delivery cover?"],
  content_owner: ["content_owner", "Medium", "Who will provide the photos, text and prices?"],
  domain_hosting: ["domain_hosting", "Medium", "Do you already have a domain and hosting, or should I set them up?"],
  done_criteria: ["done_criteria", "Medium", "What would make you consider the site finished?"],
};

type Draft = Omit<Question, "id">;

/** "Blog" → "blog", but keeps acronyms like "SEO". */
function inSentence(label: string): string {
  return /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
}

function vagueTerm(item: BriefItem): string | null {
  if (item.derivedFrom) return item.quote;
  for (const r of item.reasons) {
    const m = /^vague: "(.*)"$/.exec(r);
    if (m) return m[1];
  }
  // Not listed as a reason (a hedge covers it), but still vague.
  return item.coveredVague?.[0] ?? null;
}

/** Every distinct vague term on a decision, in the order they appear in the text. */
function vagueTermsOf(own: readonly BriefItem[]): string[] {
  const terms: string[] = [];
  const ordered = [...own].sort((a, b) => (a.offsets?.start ?? 0) - (b.offsets?.start ?? 0));
  for (const item of ordered) {
    const term = vagueTerm(item);
    if (term !== null && !terms.some((t) => t.toLowerCase() === term.toLowerCase())) terms.push(term);
  }
  return terms;
}

/** '"modern"', '"modern" and "minimal"', '"a", "b" and "c"'. */
function quotedList(terms: readonly string[]): string {
  const q = terms.map((t) => `"${t}"`);
  return q.length === 1 ? q[0] : `${q.slice(0, -1).join(", ")} and ${q.at(-1)}`;
}

/** "If budget allows, add a blog." → "if budget allows". */
function conditionOf(item: BriefItem, sentences: readonly Sentence[]): string | null {
  const text = sentences.find((s) => s.id === item.sentenceId)?.text ?? "";
  const m = /\b(if|unless|once|after|when)\s+([^,;.!?]+)/i.exec(text);
  return m ? `${m[1].toLowerCase()} ${m[2].trim()}` : null;
}

/** The first applicable template for one decision, or null when it needs no question. */
function questionFor(
  row: ChecklistRow,
  items: readonly BriefItem[],
  byId: ReadonlyMap<string, BriefItem>,
  sentences: readonly Sentence[],
): Draft | null {
  const { decision, state } = row;
  const own = items.filter((i) => row.itemIds.includes(i.id));
  const base = { decision, itemIds: row.itemIds };

  // A client correction replaces the conflict question with a gentle check.
  const corrected = items.find(
    (i) => i.status === "Superseded" && (i.decision === decision || (decision === "online_ordering" && i.decision === "fulfilment")),
  );
  const correction = corrected && byId.get(corrected.supersededBy ?? "");
  if (correction && corrected) {
    return {
      ...base,
      kind: "correction_confirm",
      priority: "Low",
      text: `Just to confirm: ${correction.quote}?`,
      itemIds: [correction.id, corrected.id],
    };
  }

  if (state === "Settled") {
    if (decision === "online_ordering" && row.note === "Fulfilment not stated.") {
      return { ...base, kind: "fulfilment", priority: "High", text: "Should customers pick up orders, get them delivered, or both?" };
    }
    return null;
  }
  if (state === "Dormant") return null;

  const conflicted = own.find((i) => i.conflictsWith?.length && i.status !== "OutOfScope");
  if (conflicted) {
    const other = byId.get(conflicted.conflictsWith![0]);
    return {
      ...base,
      kind: "conflict",
      priority: "High",
      text: `You mentioned both "${conflicted.quote}" and "${other?.quote}". Which should we go with?`,
      itemIds: [conflicted.id, ...(other ? [other.id] : [])],
    };
  }

  if (state === "Missing") {
    const template = MISSING_TEMPLATES[decision];
    if (!template) return null;
    const [kind, priority, text] = template;
    return { ...base, kind, priority, text };
  }

  // Unclear.
  // Several vague words on one decision (S1 "modern", S5 "minimal"): one question names them all.
  const vague = vagueTermsOf(own);
  if (decision === "launch_date") {
    if (vague.length === 1) {
      return { ...base, kind: "launch_vague", priority: "High", text: `What date does "${vague[0]}" mean for you?` };
    }
    if (vague.length > 1) {
      return {
        ...base,
        kind: "launch_vague",
        priority: "High",
        text: `You said ${quotedList(vague)}. What date do these mean for you?`,
      };
    }
    return { ...base, kind: "launch_missing", priority: "High", text: "When do you need the site to go live?" };
  }
  if (decision === "payment") return { ...base, kind: "payment", priority: "High", text: "How should customers pay?" };
  if (decision === "visual_style" && vague.length > 0) {
    return {
      ...base,
      kind: "visual_vague",
      priority: "Medium",
      text:
        vague.length === 1
          ? `What does "${vague[0]}" mean to you? Are there sites you like?`
          : `You said ${quotedList(vague)}. What do these mean to you? Are there sites you like?`,
    };
  }

  const positive = own.filter((i) => i.status === "Unclear");
  const weak = positive.find((i) => i.reasons.includes("weak negative, not an exclusion"));
  if (weak) {
    return {
      ...base,
      kind: "weak_negative",
      priority: "Medium",
      text: `Should we include ${inSentence(weak.label)}, or leave it out for now?`,
    };
  }
  // "You can suggest what's best": the client wants a recommendation, not a yes/no.
  if (positive.some((i) => i.reasons.some(isDelegatedReason))) {
    return {
      ...base,
      kind: "clarify_item",
      priority: "Medium",
      text: `For ${decisionName(decision).toLowerCase()}, I'd recommend ___. Shall I go ahead and set it up?`,
    };
  }
  // "I don't know about hosting": undecided. Optional features ask if they're wanted; core decisions offer a recommendation.
  const undecided = positive.find((i) => i.reasons.some(isUnknownReason));
  if (undecided && !OPTIONAL_DECISIONS.has(decision)) {
    return {
      ...base,
      kind: "clarify_item",
      priority: "Medium",
      text: `Would you like me to recommend an option for ${decisionName(decision, undecided.label).toLowerCase()}?`,
    };
  }
  const tentative = positive.find((i) => i.reasons.some(isTentativeReason) || i.reasons.some(isUnknownReason));
  if (tentative) {
    return {
      ...base,
      kind: "tentative",
      priority: "Low",
      text: `Should ${inSentence(tentative.label)} be part of this project, or later?`,
    };
  }
  const conditional = positive.find((i) => i.reasons.includes("conditional"));
  if (conditional) {
    const condition = conditionOf(conditional, sentences);
    const label = inSentence(conditional.label);
    return {
      ...base,
      kind: "conditional",
      priority: "Low",
      text: condition
        ? `Should we include ${label} now, or only ${condition}?`
        : `Should we include ${label} now, or later?`,
    };
  }

  // Any other Unclear reason (negation the model missed, an exclusion with no alternative, …).
  const first = own[0];
  return first
    ? { ...base, kind: "clarify_item", priority: "Medium", text: `Could you clarify: "${first.quote}"?` }
    : null;
}

export function buildQuestions(
  items: readonly BriefItem[],
  rows: readonly ChecklistRow[],
  notUsed: readonly NotUsedSentence[],
  sentences: readonly Sentence[],
): Question[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  // Drafts are pushed in checklist order (then not-used sentences), and sort is stable.
  const drafts: Draft[] = [];
  for (const row of rows) {
    const q = questionFor(row, items, byId, sentences);
    if (q) drafts.push(q);
  }
  for (const n of notUsed) {
    drafts.push({
      kind: "not_used",
      priority: "Low",
      text: `Could you clarify: "${n.text}"?`,
      decision: null,
      itemIds: [],
      sentenceId: n.sentenceId,
    });
  }

  drafts.sort(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || KIND_RANK.indexOf(a.kind) - KIND_RANK.indexOf(b.kind),
  );
  return drafts.map((q, i) => ({ id: `Q${i + 1}`, ...q }));
}
