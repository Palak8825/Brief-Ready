import { FULFILMENT_NOT_STATED, type ChecklistDecision, type ChecklistRow } from "./checklist";
import type { Sentence } from "./sentences";
import { confirmQuestion } from "./speakers";
import { isApproximateDateReason, isDelegatedReason, isTentativeReason, isUnknownReason } from "./clause";
import { decisionName } from "./copy";
import { STYLE_OPTIONS_FOLLOW_UP, VISUAL_STYLE_QUESTION } from "./style";
import { DECISION_PARTS, isParked, PART_NAMES, PAYMENT_METHOD_MISSING, type BriefItem, type DecisionPart } from "./status";

/**
 * Client questions from deterministic templates: at most one per unresolved
 * checklist decision (Missing, Unclear or in conflict). Never from sentences
 * with no requirement: those are listed for the freelancer, not asked about.
 */

export type Priority = "High" | "Medium" | "Low";

export type QuestionKind =
  | "launch_vague"
  | "launch_missing"
  | "conflict"
  | "correction_confirm"
  /** A chat's short answer ("Both") to the freelancer's question: "Just to confirm: …?". */
  | "short_answer"
  | "fulfilment"
  | "order_handling"
  | "pages"
  | "payment"
  /** "Which payment gateway would you like: Razorpay or Cashfree?": the client's own options. */
  | "options"
  /** "Shall I lock in 28 January?": a date the client softly agreed to. */
  | "launch_lock_in"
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
  /** No longer built (questions never come from unused sentences); kept so older saved drafts type-check. */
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
  "launch_lock_in",
  "launch_missing",
  "conflict",
  "fulfilment",
  "order_handling",
  "pages",
  "payment",
  "options",
  "correction_confirm",
  "short_answer",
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

/** Features the client may simply not want: undecided means "do you want it?", never "shall I recommend one?". */
const OPTIONAL_DECISIONS = new Set<ChecklistDecision>(["online_ordering", "blog", "analytics", "other"]);

const MISSING_TEMPLATES: Partial<Record<ChecklistDecision, [QuestionKind, Priority, string]>> = {
  launch_date: ["launch_missing", "High", "When do you need the site to go live?"],
  order_handling: ["order_handling", "High", "Should the site take orders, or just send customers to call/WhatsApp you?"],
  pages: ["pages", "High", "Which pages should the site have?"],
  payment: ["payment", "High", "How should customers pay?"],
  visual_style: ["visual_missing", "Medium", VISUAL_STYLE_QUESTION],
  delivery_area: ["delivery_area", "Medium", "Which areas should delivery cover?"],
  content_owner: ["content_owner", "Medium", "Who will provide the photos, text and prices?"],
  domain_hosting: ["domain_hosting", "Medium", "Do you already have a domain and hosting, or should I set them up?"],
  done_criteria: ["done_criteria", "Medium", "What would make you consider the site finished?"],
};

type Draft = Omit<Question, "id">;

const ORDER_NOTIFY = "When someone places an order, how should you be notified: email, WhatsApp, or an admin page?";

/**
 * Order handling asks how the client hears about orders once online ordering
 * is confirmed, and otherwise whether the site takes orders at all. Never who
 * handles them (staffing), never payment or delivery.
 */
function orderHandlingQuestion(rows: readonly ChecklistRow[], items: readonly BriefItem[]): string {
  const ordering = rows.find((r) => r.decision === "online_ordering");
  const confirmed =
    ordering?.state === "Settled" &&
    items.some((i) => ordering.itemIds.includes(i.id) && i.status === "Confirmed");
  return confirmed ? ORDER_NOTIFY : MISSING_TEMPLATES.order_handling![2];
}

/** The question for a decision nothing settles yet ("Which pages should the site have?"), or null. */
export function templateQuestion(decision: ChecklistDecision): string | null {
  return MISSING_TEMPLATES[decision]?.[2] ?? null;
}

/** Payment timing given, method missing: ask for the method, keeping the timing they gave. */
export function paymentMethodQuestion(quote: string): string {
  const delivery = /\b(?:on|upon|at)\s+delivery\b|\bwhen\s+(?:it'?s\s+|they'?re\s+|orders?\s+(?:are|is)\s+)?deliver/i.test(quote);
  const collection = /\b(?:on|upon|at)\s+(?:collection|pick[\s-]?up)\b|\b(?:when|once|after)\s+(?:they\s+|customers\s+)?(?:collect|pick)/i.test(quote);
  const when = delivery ? "on delivery" : collection ? "on collection" : null;
  return when
    ? `For payment ${when}, should customers pay by cash, card/UPI, or both?`
    : "Should customers pay by cash, card/UPI, or both?";
}

/** One statement the follow-up is about: its words, why it is open, and the part it answers. */
export interface FollowUpSource {
  quote: string;
  reasons: readonly string[];
  part?: DecisionPart;
  /** launch_date: the date the words name (YYYY-MM-DD). */
  parsedDate?: string;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2027-01-28" → "28 January". */
const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTH_NAMES[Number(iso.slice(5, 7)) - 1]}`;

/**
 * The narrower question a partial answer leaves: it asks for what is missing,
 * never "What does that depend on?" or "What else should we know…?".
 */
export function followUpQuestion(decision: ChecklistDecision, label: string | undefined, s: FollowUpSource): string {
  if (s.reasons.includes("reopened")) return reopenQuestion(s.reasons);
  const said = `You said “${s.quote}”.`;
  const topic = s.part ? PART_NAMES[s.part].toLowerCase() : decisionName(decision, label).toLowerCase();
  // "You decide" / "not sure" on the look: send options, never a blank recommendation.
  if (decision === "visual_style" && s.reasons.some((r) => isDelegatedReason(r) || isUnknownReason(r))) return STYLE_OPTIONS_FOLLOW_UP;
  if (s.reasons.some(isDelegatedReason)) return `For ${topic}, I'd recommend ___. Shall I go ahead and set it up?`;
  if (s.reasons.some(isUnknownReason)) return `${said} Shall I recommend an option for ${topic} and set it up?`;
  if (s.reasons.includes("no concrete date")) return `${said} Which exact date should we plan for?`;
  if (s.reasons.includes(PAYMENT_METHOD_MISSING)) return paymentMethodQuestion(s.quote);
  // "In about 10 days": a day counted from today, said loosely. Ask to lock it in.
  if (decision === "launch_date" && s.parsedDate && s.reasons.some(isApproximateDateReason)) return `Shall I lock in ${dayMonth(s.parsedDate)}?`;
  // "January 28th should work": a date, softly agreed. Ask to lock it in.
  if (decision === "launch_date" && s.parsedDate && s.reasons.some(isTentativeReason)) return `Shall I lock in ${dayMonth(s.parsedDate)} as the launch date?`;
  if (s.reasons.some(isTentativeReason)) return `${said} Is that a firm yes for this project?`;
  const fallback = s.reasons.map((r) => /^fallback: "(.+)"$/.exec(r)?.[1]).find(Boolean);
  if (label && s.reasons.some((r) => r.startsWith("condition: "))) {
    const what = inSentence(label);
    return fallback ? `Shall I build ${what}? If not, I'll keep ${fallback}.` : `Shall I build ${what} now, or wait until that's settled?`;
  }
  if (s.reasons.includes("conditional")) return `${said} Shall I include it now, or wait until that's settled?`;
  if (s.reasons.includes("weak negative, not an exclusion")) return `${said} Should we include it, or leave it out?`;
  return templateQuestion(decision) ?? `Could you tell me a bit more about ${topic}?`;
}

const ACCOUNTS = /\baccounts?\b|\bregist(?:er|ration)\b|\bsign[\s-]?(?:up|in)\b|\blog[\s-]?in\b/i;

/**
 * A settled decision the client is reconsidering (D7). Customer accounts
 * reconsidered for order tracking: offer both ways, without assuming tracking
 * needs an account. Otherwise: keep the earlier decision, or change it?
 */
function reopenQuestion(reasons: readonly string[]): string {
  const quoted = (key: string) => reasons.map((r) => new RegExp(`^${key}: "(.+)" \\(`).exec(r)?.[1]).find(Boolean);
  const earlier = quoted("earlier");
  const reconsider = quoted("reconsidering");
  const words = `${earlier ?? ""} ${reconsider ?? ""}`;
  if (ACCOUNTS.test(words)) {
    return /\btrack/i.test(words)
      ? "Would you prefer guest checkout with an order-tracking link, or optional customer accounts for order tracking?"
      : "Would you prefer guest checkout, or optional customer accounts?";
  }
  if (earlier && reconsider) return `Earlier you said “${earlier}”, and now “${reconsider}”. Should we keep it as it was, or change it?`;
  return "Should we keep this decision as it was, or change it?";
}

const PART_ASK: Record<DecisionPart, string> = { domain: "a domain", hosting: "hosting" };

/**
 * The follow-up for a decision answered by these reply items (all on one
 * decision), or null when nothing is left open. Parts: a recommendation
 * request gets "I'd recommend ___"; one part settled and another open or
 * unmentioned gets "Your domain's sorted. Do you also have hosting, or should
 * I set it up?".
 */
export function followUpForItems(decision: ChecklistDecision, label: string | undefined, items: readonly BriefItem[]): string | null {
  const open = items.filter((i) => i.status === "Unclear");
  const parts = DECISION_PARTS[decision] ?? [];
  const partsUsed = items.some((i) => i.part);
  const unsettled = partsUsed ? parts.filter((p) => !items.some((i) => i.part === p && i.status === "Confirmed")) : [];
  if (open.length === 0 && unsettled.length === 0) return null;
  const delegated = open.find((i) => i.reasons.some(isDelegatedReason));
  if (delegated) return followUpQuestion(decision, label, { quote: delegated.quote, reasons: delegated.reasons, ...(delegated.part && { part: delegated.part }) });
  if (partsUsed) {
    const settled = parts.filter((p) => !unsettled.includes(p));
    if (settled.length > 0 && unsettled.length > 0) {
      const missing = unsettled[0];
      return `Your ${PART_NAMES[settled[0]].toLowerCase()}'s sorted. Do you also have ${PART_ASK[missing]}, or should I set ${missing === "domain" ? "one" : "it"} up?`;
    }
  }
  const pick = open.find((i) => i.reasons.some(isUnknownReason)) ?? open[0];
  if (!pick) return templateQuestion(decision);
  return followUpQuestion(decision, label, {
    quote: pick.quote,
    reasons: pick.reasons,
    ...(pick.part && { part: pick.part }),
    ...(pick.parsedDate && { parsedDate: pick.parsedDate }),
  });
}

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

/** "Payment gateway (Razorpay or Cashfree)" → "payment gateway"; nothing left → the decision's name, or "option". */
function optionsTopic(item: BriefItem): string {
  const options = item.options ?? [];
  let topic = item.label.replace(/\([^)]*\)/g, " ");
  for (const o of options) topic = topic.replace(new RegExp(o.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
  topic = topic
    .replace(/\b(?:or|and|vs\.?|versus|between|choice|choosing|deciding)\b/gi, " ")
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (topic) return topic.toLowerCase();
  return item.decision === "other" ? "option" : decisionName(item.decision).toLowerCase();
}

/** "Which payment gateway would you like: Razorpay or Cashfree?" — the options exactly as the client wrote them. */
export function optionsQuestion(item: BriefItem): string {
  const options = item.options ?? [];
  const list = options.length > 2 ? `${options.slice(0, -1).join(", ")} or ${options.at(-1)}` : options.join(" or ");
  return `Which ${optionsTopic(item)} would you like: ${list}?`;
}

/** An open launch date the client softly agreed to ("January 28th should work, I think"). */
function lockInCandidate(own: readonly BriefItem[]): BriefItem | undefined {
  return own.find(
    // A reply's soft date gets the reply's own follow-up ("… as the launch date?").
    // "In about 10 days" in the request: the day it counts to, to lock in.
    (i) =>
      i.decision === "launch_date" &&
      i.status === "Unclear" &&
      !i.fromReply &&
      !isParked(i) &&
      i.parsedDate &&
      i.reasons.some((r) => isTentativeReason(r) || isApproximateDateReason(r)),
  );
}

const lockIn = (decision: ChecklistDecision, item: BriefItem): Draft => ({
  decision,
  kind: "launch_lock_in",
  priority: "High",
  text: `Shall I lock in ${dayMonth(item.parsedDate!)}?`,
  itemIds: [item.id],
});

/** The first applicable template for one decision, or null when it needs no question. */
function questionFor(
  row: ChecklistRow,
  rows: readonly ChecklistRow[],
  items: readonly BriefItem[],
  byId: ReadonlyMap<string, BriefItem>,
  sentences: readonly Sentence[],
): Draft | null {
  const { decision, state } = row;
  // A short answer ("Both") gets its own "Just to confirm" question (buildQuestions), never this decision's template.
  const all = items.filter((i) => row.itemIds.includes(i.id));
  // Deferred ("can come later") and awaited ("I'll confirm") items are never asked about.
  const parked = all.filter(isParked);
  const own = all.filter((i) => !i.shortAnswer && !isParked(i));
  /** Only short answers leave this decision open: their own question covers it. */
  const onlyShortAnswersOpen = all.some((i) => i.shortAnswer) && !own.some((i) => i.status === "Unclear");
  /** Only parked items leave this decision open: the client has answered for now. */
  const onlyParkedOpen = parked.length > 0 && !own.some((i) => i.status === "Unclear");
  const base = { decision, itemIds: row.itemIds.filter((id) => !parked.some((p) => p.id === id)) };

  // A client correction replaces the conflict question with a gentle check.
  const corrected = items.find(
    (i) => i.status === "Superseded" && (i.decision === decision || (decision === "online_ordering" && i.decision === "fulfilment")),
  );
  // Only a correction in the request itself; an accepted reply answer is never re-asked.
  const correction = corrected && byId.get(corrected.supersededBy ?? "");
  if (correction && corrected && !correction.fromReply) {
    return {
      ...base,
      kind: "correction_confirm",
      priority: "Low",
      text: `Just to confirm: ${correction.quote}?`,
      itemIds: [correction.id, corrected.id],
    };
  }

  if (state === "Settled") {
    // The note can carry more ("Corrected in R1 …") once a reply confirms ordering.
    // A chat's short answer to "Pickup or delivery?" already gets "Just to confirm: pickup or delivery?".
    if (decision === "online_ordering" && row.note?.startsWith(FULFILMENT_NOT_STATED) && !all.some((i) => i.shortAnswer)) {
      return { ...base, kind: "fulfilment", priority: "High", text: "Should customers pick up their orders, get them delivered, or both?" };
    }
    // "End of January. January 28th should work, I think.": the deadline is settled; the day is only softly agreed.
    const soft = lockInCandidate(own);
    if (soft) return lockIn(decision, soft);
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

  // An accepted reply answer that leaves something open: ask for exactly that.
  const fromReply = own.filter((i) => i.fromReply && i.status !== "Superseded" && i.status !== "Rejected");
  if (fromReply.length > 0) {
    const text = followUpForItems(decision, fromReply[0].label, fromReply);
    if (text) {
      const open = fromReply.filter((i) => i.status === "Unclear");
      return { ...base, kind: "clarify_item", priority: "Medium", text, itemIds: (open.length ? open : fromReply).map((i) => i.id) };
    }
  }

  if (state === "Missing") {
    const template = MISSING_TEMPLATES[decision];
    if (!template) return null;
    const [kind, priority, text] = template;
    return { ...base, kind, priority, text: decision === "order_handling" ? orderHandlingQuestion(rows, items) : text };
  }

  // Unclear.
  if (onlyShortAnswersOpen || onlyParkedOpen) return null;
  // "We're deciding between Razorpay and Cashfree": ask with their options, before any generic template.
  const choosing = own.find((i) => i.status === "Unclear" && i.options?.length);
  if (choosing) return { ...base, kind: "options", priority: "Medium", text: optionsQuestion(choosing), itemIds: [choosing.id] };
  // Several vague words on one decision (S1 "modern", S5 "minimal"): one question names them all.
  const vague = vagueTermsOf(own);
  if (decision === "launch_date") {
    const soft = vague.length === 0 ? lockInCandidate(own) : undefined;
    if (soft) return lockIn(decision, soft);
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
  // The look left to you: options to pick from, not a blank recommendation.
  if (decision === "visual_style" && positive.some((i) => i.reasons.some((r) => isDelegatedReason(r) || isUnknownReason(r)))) {
    return { ...base, kind: "clarify_item", priority: "Medium", text: STYLE_OPTIONS_FOLLOW_UP };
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

  if (decision === "order_handling") {
    return { ...base, kind: "order_handling", priority: "High", text: orderHandlingQuestion(rows, items) };
  }
  // The model flagged it but no wording says why: ask whether it is wanted, never echo the quote back.
  const flagged = positive.find((i) => i.reasons.some((r) => /^model marked [a-z_]+, no supporting wording$/.test(r)));
  if (flagged && OPTIONAL_DECISIONS.has(decision)) {
    return { ...base, kind: "tentative", priority: "Low", text: `Should ${inSentence(flagged.label)} be part of this project?`, itemIds: [flagged.id] };
  }
  // Any other Unclear reason (negation the model missed, an exclusion with no alternative, …): this
  // decision's own question when it has one. Never "Could you clarify: <quote>?": no template, no question.
  const template = MISSING_TEMPLATES[decision];
  return template ? { ...base, kind: template[0], priority: template[1], text: template[2] } : null;
}

export function buildQuestions(
  items: readonly BriefItem[],
  rows: readonly ChecklistRow[],
  sentences: readonly Sentence[],
): Question[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  // Drafts are pushed in checklist order, and sort is stable.
  const drafts: Draft[] = [];
  for (const row of rows) {
    const q = questionFor(row, rows, items, byId, sentences);
    if (q) drafts.push(q);
  }
  // "Deciding between Razorpay and Cashfree" on a decision another statement settles (a grab-bag "other" row,
  // payment methods already given): the choice is still open, so it is asked on its own.
  const cited = new Set(drafts.flatMap((d) => d.itemIds));
  for (const item of items) {
    if (item.status !== "Unclear" || !item.options?.length || cited.has(item.id) || item.decision === "project") continue;
    drafts.push({
      kind: "options",
      priority: "Medium",
      text: optionsQuestion(item),
      decision: item.decision === "fulfilment" ? "online_ordering" : item.decision,
      itemIds: [item.id],
      sentenceId: item.sentenceId,
    });
  }
  // Chat short answers: the freelancer's own question, asked again. Its words appear only here, never as evidence.
  const byQuestion = new Map<string, Draft>();
  for (const item of items) {
    if (!item.shortAnswer || item.status !== "Unclear" || item.decision === "project") continue;
    const asked = byQuestion.get(item.shortAnswer.questionSentenceId);
    if (asked) {
      asked.itemIds.push(item.id);
      continue;
    }
    const draft: Draft = {
      kind: "short_answer",
      priority: "Medium",
      text: confirmQuestion(item.shortAnswer.question),
      decision: item.decision === "fulfilment" ? "online_ordering" : item.decision,
      itemIds: [item.id],
      sentenceId: item.sentenceId,
    };
    byQuestion.set(item.shortAnswer.questionSentenceId, draft);
    drafts.push(draft);
  }

  drafts.sort(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || KIND_RANK.indexOf(a.kind) - KIND_RANK.indexOf(b.kind),
  );
  return drafts.map((q, i) => ({ id: `Q${i + 1}`, ...q }));
}
