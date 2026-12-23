import { DECISION_LABELS, EMPTY_EDITS, projectName, type BriefDoc, type BriefEdits, type DocLine, type DocQuestion } from "./brief-doc";
import type { ChecklistDecision, ChecklistRow } from "./checklist";
import { formatIsoDate, primaryReason } from "./copy";
import type { Sentence } from "./sentences";
import { parkedKind, type BriefItem, type FulfilmentMode } from "./status";
import type { AnalyzeResponse } from "./types";

/**
 * The Brief tab as ONE project document. A view over the brief state: the
 * analysis (with accepted replies), the editable brief (BriefDoc) and the
 * edits. Nothing is copied or stored here. The screen renders this structure,
 * and Copy brief, Download .md and Download PDF all come from it, so every
 * section, label and edit is the same in all of them.
 */

/** Where a line or a decision's value comes from. Shown the same on screen and in every export. */
export type Provenance = "Settled" | "Settled by you" | "Set by you" | "Added by you";
export type DecisionStatus = Provenance | "Unclear" | "Missing";
/** The summary's own tag, once you edit it. */
export const SUMMARY_EDITED = "Edited by you";
/** A decision nobody gave a value for: a dash, with the Missing chip beside it. */
export const NO_VALUE = "—";

/** Sections 1–7, in order on screen and in every export (0 is the header). */
export const DOCUMENT_SECTIONS = [
  ["summary", "Summary"],
  ["decisions", "Key decisions"],
  ["deliverables", "Deliverables"],
  ["scope", "Scope and pending items"],
  ["questions", "Questions for the client"],
  ["notes", "Your notes"],
  ["original", "Original request"],
] as const;
export type DocumentSection = (typeof DOCUMENT_SECTIONS)[number][0];
export const SECTION_TITLE = Object.fromEntries(DOCUMENT_SECTIONS) as Record<DocumentSection, string>;

/** The scope section's parts, in order. */
export const SCOPE_PARTS = ["Out of scope", "Later / future phase", "Waiting on the client"] as const;

/** A decision row's key: a checklist decision, or fulfilment (how orders reach the customer). */
export type DecisionKey = ChecklistDecision | "fulfilment";

export interface DecisionRow {
  key: DecisionKey;
  name: string;
  /** What the brief says now: your value when you set one. Null when nothing was said. */
  value: string | null;
  status: DecisionStatus;
  /** S/R ids of the evidence. */
  sources: string[];
  /** Request sentences a reply answer replaced ("replaces S1"). */
  replaces: string[];
  /** Unclear: the one main reason ("Vague: “modern”"). Missing rows have none. */
  reason: string | null;
  /** Set by you: what the client actually said, kept visible ("client said: “modern”"). */
  clientSaid: string[];
  /** The value the brief shows without your edit ("Reset" restores it). */
  original: string | null;
  /** Settled rows: each value the client settled, without the exclusions (the summary's words). */
  settledValues: string[];
  /** Settled rows: the client's words behind the value (the first quote; every source is cited). */
  quote: string | null;
}

export interface DocumentLine {
  line: DocLine;
  /** Deliverables always carry one; a scope line only when you changed or settled it (its quote is the client's evidence). */
  tag: Provenance | null;
  /** The client's words behind the line. */
  quote: string | null;
}

export interface OriginalText {
  id: string;
  text: string;
}

export interface BriefDocument {
  title: string;
  /** YYYY-MM-DD */
  date: string;
  settled: { num: number; den: number };
  openQuestions: number;
  summary: { text: string; generated: string; edited: boolean };
  decisions: DecisionRow[];
  deliverables: DocumentLine[];
  scope: {
    outOfScope: DocumentLine[];
    later: DocumentLine[];
    waiting: DocumentLine[];
    /** Context the client gave (not a deliverable); listed only when there is some. */
    context: DocumentLine[];
    /** "Share some sample designs": for you to do; listed only when there is some. */
    askedYou: OriginalText[];
  };
  /** The ticked questions: what goes into the client message. */
  questions: DocQuestion[];
  /** Open questions not ticked (on Review). */
  unticked: number;
  notes: string;
  original: { request: OriginalText[]; replies: OriginalText[][] };
  /** Lines you hid: on screen only, never exported. */
  hidden: DocLine[];
}

export interface DocumentInput {
  /** The stored brief title. */
  title: string;
  date: Date;
  /** The analysis with accepted reply answers applied. */
  analysis: AnalyzeResponse;
  doc: BriefDoc;
  edits: BriefEdits;
  /** Matched replies, as pasted, and their sentences R1…. */
  replies: { texts: readonly string[]; sentences: readonly Sentence[] };
}

/** The decisions every website needs, then the ones a feature triggers, in document order. */
const KEY_DECISIONS: readonly DecisionKey[] = [
  "pages",
  "visual_style",
  "launch_date",
  "content_owner",
  "domain_hosting",
  "payment",
  "order_handling",
  "fulfilment",
  "delivery_area",
  "done_criteria",
];
/** Features: a deliverable when settled; a decision row only while still open. */
const FEATURES = new Set<ChecklistDecision>(["online_ordering", "blog", "analytics", "other"]);
/** Confirmed items listed as deliverables: features and pages. */
const DELIVERABLE_DECISIONS = new Set<string>([...FEATURES, "pages"]);

const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const unique = <T,>(xs: readonly T[]) => [...new Set(xs)];

/**
 * What an item says, as a value: its date; its words when the label only
 * names the decision ("Pages"); else its label without the decision's name
 * ('Visual style: "modern"' → modern).
 */
export function itemValue(i: Pick<BriefItem, "label" | "quote" | "parsedDate" | "decision">): string {
  if (i.parsedDate) return formatIsoDate(i.parsedDate);
  const name = i.decision in DECISION_LABELS ? DECISION_LABELS[i.decision as ChecklistDecision] : null;
  if (name && norm(i.label) === norm(name)) return i.quote;
  const bare = name && i.label.toLowerCase().startsWith(`${name.toLowerCase()}:`) ? i.label.slice(name.length + 1).trim() : i.label;
  return bare.replace(/^["“](.*)["”]$/, "$1") || i.quote;
}

function decisionName(key: DecisionKey, items: readonly BriefItem[]): string {
  if (key === "fulfilment") return "Fulfilment";
  if (key === "other") return items.map((i) => i.label).join(", ") || DECISION_LABELS.other;
  return DECISION_LABELS[key];
}

/** "Settled" as the client stated it, or "Settled by you" when every settling item was your Accept anyway. */
function settledTag(items: readonly BriefItem[]): Provenance {
  const confirmed = items.filter((i) => i.status === "Confirmed");
  return confirmed.length > 0 && confirmed.every((i) => i.settledByYou) ? "Settled by you" : "Settled";
}

function replacedSentences(items: readonly BriefItem[], all: ReadonlyMap<string, BriefItem>): string[] {
  return unique(
    items.filter((i) => i.fromReply).flatMap((i) => (i.supersedes ?? []).map((id) => all.get(id)?.sentenceId).filter((s): s is string => !!s)),
  ).filter((s) => !items.some((i) => i.sentenceId === s));
}

function rowValue(
  items: readonly BriefItem[],
  state: ChecklistRow["state"],
): { value: string | null; settledValues: string[]; quote: string | null } {
  const confirmed = items.filter((i) => i.status === "Confirmed");
  const shown = state === "Settled" && confirmed.length ? confirmed : items.filter((i) => i.status !== "OutOfScope");
  const values = unique(shown.map(itemValue));
  const kept = values.join(", ");
  const excluded = unique(items.filter((i) => i.status === "OutOfScope").map((i) => i.label));
  const not = excluded.length ? `not wanted: ${excluded.join(", ")}` : "";
  const settled = state === "Settled";
  return {
    value: (kept && not ? `${kept} (${not})` : kept || not) || null,
    settledValues: settled ? values : [],
    // The client's words behind a settled value: the first quote (all sources are cited).
    quote: settled ? ((confirmed[0] ?? items[0])?.quote ?? null) : null,
  };
}

type BaseRow = Omit<DecisionRow, "original">;
const openCodes = (items: readonly BriefItem[]) => items.flatMap((i) => i.reasons).filter((c) => !c.startsWith("stated as "));

function fulfilmentRow(analysis: AnalyzeResponse, byId: ReadonlyMap<string, BriefItem>): BaseRow | null {
  const ordering = analysis.checklist.find((r) => r.decision === "online_ordering");
  if (!ordering || ordering.state === "Dormant" || ordering.note === "Not wanted") return null;
  const items = ordering.itemIds.map((id) => byId.get(id)).filter((i): i is BriefItem => !!i && i.status !== "OutOfScope" && !parkedKind(i));
  const withModes = items.filter((i) => (i.fulfilment ?? []).length > 0);
  const modes = (xs: readonly BriefItem[]) => unique(xs.flatMap((i) => i.fulfilment ?? [])) as FulfilmentMode[];
  const settled = modes(withModes.filter((i) => i.status === "Confirmed"));
  const stated = modes(withModes);
  const evidence = settled.length ? withModes.filter((i) => i.status === "Confirmed") : withModes;
  const status: DecisionStatus = settled.length ? settledTag(evidence) : stated.length ? "Unclear" : "Missing";
  return {
    key: "fulfilment",
    name: "Fulfilment",
    value: (settled.length ? settled : stated).join(", ") || null,
    settledValues: settled,
    quote: settled.length ? (evidence[0]?.quote ?? null) : null,
    status,
    sources: unique(evidence.map((i) => i.sentenceId)),
    replaces: [],
    reason: status === "Unclear" ? (primaryReason(openCodes(evidence)) ?? "Not stated clearly") : null,
    clientSaid: [],
  };
}

/** One row per decision: the core ones, the triggered ones, and any feature still open. */
export function decisionRows(analysis: AnalyzeResponse, edits: Pick<BriefEdits, "decisions">): DecisionRow[] {
  const byId = new Map(analysis.items.map((i) => [i.id, i]));
  const rows: BaseRow[] = [];
  const fromChecklist = (row: ChecklistRow): BaseRow => {
    const items = row.itemIds.map((id) => byId.get(id)).filter((i): i is BriefItem => !!i);
    const evidence = row.state === "Settled" ? items.filter((i) => i.status !== "Unclear") : items;
    // Missing needs no reason: the "—" and the Missing chip say it.
    const reason = row.state === "Unclear" ? (primaryReason([...openCodes(items), ...(row.note ? [row.note] : [])]) ?? "Not stated clearly") : null;
    const status: DecisionStatus =
      row.state === "Settled" ? (row.note === "Not wanted" ? "Settled" : settledTag(evidence)) : row.state === "Unclear" ? "Unclear" : "Missing";
    // Still open after a reply answer: cite the reply only; the request sentences show as "replaces S1".
    const answers = row.state === "Unclear" ? evidence.filter((i) => i.fromReply) : [];
    const cited = answers.length ? answers : evidence;
    const replaced = answers.length
      ? unique([...evidence.filter((i) => !i.fromReply).map((i) => i.sentenceId), ...replacedSentences(answers, byId)]).filter((s) => !answers.some((a) => a.sentenceId === s))
      : replacedSentences(evidence, byId);
    return {
      key: row.decision,
      name: decisionName(row.decision, items),
      ...rowValue(evidence, row.state),
      status,
      sources: unique(cited.map((i) => i.sentenceId)),
      replaces: replaced,
      reason,
      // Settled by you: the client's unclear words stay the evidence.
      clientSaid: status === "Settled by you" ? unique(evidence.filter((i) => i.settledByYou).map((i) => i.quote)) : [],
    };
  };
  for (const key of KEY_DECISIONS) {
    if (key === "fulfilment") {
      const f = fulfilmentRow(analysis, byId);
      if (f) rows.push(f);
      continue;
    }
    const row = analysis.checklist.find((r) => r.decision === key);
    if (row && row.state !== "Dormant") rows.push(fromChecklist(row));
  }
  // An open feature ("Maybe online ordering?") is an outstanding decision; once settled it is a deliverable.
  for (const row of analysis.checklist) {
    if (!FEATURES.has(row.decision) || row.state !== "Unclear") continue;
    const items = row.itemIds.map((id) => byId.get(id)).filter((i): i is BriefItem => !!i);
    if (items.every((i) => parkedKind(i))) continue; // listed under Later or Waiting on the client
    rows.push(fromChecklist(row));
  }
  // Your value replaces what the brief shows, and is never presented as the client's: "Set by you", their words kept.
  return rows.map((r) => {
    const mine = edits.decisions?.[r.key]?.trim();
    if (!mine) return { ...r, original: r.value };
    const ids = r.key === "fulfilment" ? [] : (analysis.checklist.find((c) => c.decision === r.key)?.itemIds ?? []);
    const said = ids.map((id) => byId.get(id)?.quote).filter((q): q is string => !!q);
    return { ...r, value: mine, status: "Set by you", reason: null, clientSaid: unique(said), original: r.value, settledValues: [], quote: null };
  });
}

/** The quote behind a line: its item's, or the one in its detail (a client note). */
function lineQuote(line: DocLine, item: BriefItem | undefined): string | null {
  return item?.quote ?? line.detail?.match(/^"(.*)"$/)?.[1] ?? null;
}

function documentLine(line: DocLine, byId: ReadonlyMap<string, BriefItem>, settled: boolean): DocumentLine {
  const item = byId.get(line.id.replace(/^item:/, ""));
  if (line.userAdded) return { line, tag: "Added by you", quote: null };
  if (line.edited) return { line, tag: "Set by you", quote: lineQuote(line, item) };
  if (item?.settledByYou) return { line, tag: "Settled by you", quote: item.quote };
  return { line, tag: settled ? "Settled" : null, quote: lineQuote(line, item) };
}

const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const listOf = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

const upperFirst = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Verbs a feature label can start with ("Order cakes online…"): such a label reads as what customers can do. */
const CUSTOMER_VERBS = new Set(
  "order book buy pay browse view see sign register subscribe contact download upload track reserve search read leave write chat apply join donate shop schedule request submit find compare check rate review share log create manage place pick choose select watch listen get send message call enquire inquire".split(" "),
);

/** "Order cakes online for pickup" → "Customers can order cakes online for pickup"; any other label as it is. */
export function featurePhrase(label: string): string {
  const text = label.trim().replace(/\.$/, "");
  const first = text.split(/\s+/)[0]?.toLowerCase() ?? "";
  return CUSTOMER_VERBS.has(first) ? `Customers can ${lowerFirst(text)}` : text;
}

/** "Website for our bakery" → "a bakery"; "Yoga studio website" → "a yoga studio". Null when it names no business. */
export function projectNoun(label: string): string | null {
  const text = label.trim().replace(/\.$/, "");
  const after = text.match(/^(?:an?\s+|the\s+)?(?:new\s+|modern\s+|simple\s+)*(?:web\s*site|site)\s+(?:for|of)\s+(.+)$/i)?.[1];
  const before = text.match(/^(.+?)\s+(?:web\s*site|site)$/i)?.[1];
  const noun = (after ?? before ?? text).replace(/^(?:our|my|their|the|a|an)\s+/i, "").trim();
  if (!noun || /^(?:web\s*site|site)$/i.test(noun)) return null;
  const lower = lowerFirst(noun);
  return `${/^[aeiou]/i.test(lower) ? "an" : "a"} ${lower}`;
}

/** "Cash payment at the counter" → "cash at the counter": the row already says Payment. */
const paymentPhrase = (value: string) => lowerFirst(value.replace(/\s+payments?\b(?=\s)/i, ""));

/** One short sentence per settled decision: "Launch: 15 Jan 2027." "Payment: cash at the counter." "Pickup only." */
function decisionSentence(d: DecisionRow): string {
  const values = d.settledValues;
  switch (d.key) {
    case "launch_date":
      return `Launch: ${listOf(values)}.`;
    case "payment":
      return `Payment: ${listOf(values.map(paymentPhrase))}.`;
    case "fulfilment":
      return values.length === 1 ? `${upperFirst(values[0])} only.` : `${upperFirst(listOf(values))}.`;
    default:
      return `${d.name}: ${listOf(values.map(lowerFirst))}.`;
  }
}

/**
 * The summary, built by code from settled facts only, in short plain
 * sentences: what is being built, up to 3 settled deliverables, one sentence
 * per settled decision, then what is excluded and what comes later. Nothing
 * Unclear or Missing is mentioned, and nothing you set yourself is
 * presented as the client's.
 */
export function generateSummary(analysis: AnalyzeResponse, decisions: readonly DecisionRow[]): string {
  const project = analysis.project[0]?.label;
  const noun = project ? projectNoun(project) : null;
  const sentences = [noun ? `A website for ${noun}.` : "A website project."];
  // Pages are a decision sentence ("Pages: home, menu, contact."), not a feature.
  const features = unique(
    analysis.items.filter((i) => i.status === "Confirmed" && FEATURES.has(i.decision as ChecklistDecision)).map((i) => featurePhrase(i.label)),
  ).slice(0, 3);
  if (features.length) sentences.push(`${upperFirst(listOf(features.map((f, i) => (i === 0 ? f : lowerFirst(f)))))}.`);
  const said = features.join(" ").toLowerCase();
  for (const d of decisions) {
    if ((d.status !== "Settled" && d.status !== "Settled by you") || d.settledValues.length === 0) continue;
    // "Customers can order cakes online for pickup" already says pickup.
    if (d.key === "fulfilment" && d.settledValues.every((m) => said.includes(m.toLowerCase()))) continue;
    sentences.push(decisionSentence(d));
  }
  const excluded = unique(analysis.items.filter((i) => i.status === "OutOfScope").map((i) => lowerFirst(i.label)));
  const later = unique(analysis.items.filter((i) => parkedKind(i) === "deferred").map((i) => lowerFirst(i.label)));
  if (excluded.length) sentences.push(`Not included: ${listOf(excluded)}.`);
  if (later.length) sentences.push(`Later: ${listOf(later)}.`);
  return sentences.join(" ");
}

/** The client's request (S1…), then each reply (R1…), split back into the replies as pasted. */
function originalText(analysis: AnalyzeResponse, replies: DocumentInput["replies"]): BriefDocument["original"] {
  const request = analysis.sentences.map((s) => ({ id: s.id, text: s.text }));
  const grouped: OriginalText[][] = replies.texts.map(() => []);
  let reply = 0;
  let cursor = 0;
  for (const s of replies.sentences) {
    // Each reply's sentences come in order; one not found in this reply starts the next reply.
    while (reply < replies.texts.length - 1 && replies.texts[reply].indexOf(s.text, cursor) === -1) {
      reply++;
      cursor = 0;
    }
    const at = replies.texts[reply]?.indexOf(s.text, cursor) ?? -1;
    if (at >= 0) cursor = at + s.text.length;
    grouped[reply]?.push({ id: s.id, text: s.text });
  }
  return { request, replies: grouped };
}

/** The one document builder: the screen, Copy brief, Download .md and Download PDF all use it. */
export function buildBriefDocument(input: DocumentInput): BriefDocument {
  const { analysis, doc, edits } = input;
  const byId = new Map(analysis.items.map((i) => [i.id, i]));
  const visible = (section: DocLine["section"]) => doc.lines.filter((l) => l.section === section && !l.hidden);
  const decisions = decisionRows(analysis, edits);
  const generated = generateSummary(analysis, decisions);
  const mine = edits.summary?.trim();
  const deliverables = visible("deliverables")
    .filter((l) => {
      const item = byId.get(l.id.replace(/^item:/, ""));
      // Features and pages; or what "Use the reply" brought into scope (online payments), from the structured flag.
      return !!item && (DELIVERABLE_DECISIONS.has(item.decision) || !!item.intoScope);
    })
    .concat(visible("added"))
    .map((l) => documentLine(l, byId, true));
  const scopeLines = (section: DocLine["section"]) => visible(section).map((l) => documentLine(l, byId, false));
  const open = doc.questions.filter((q) => !q.answeredIn);
  const questions = doc.questions.filter((q) => q.included);
  return {
    title: input.title,
    date: isoDate(input.date),
    settled: { num: analysis.resolution.num, den: analysis.resolution.den },
    openQuestions: open.length,
    summary: { text: mine || generated, generated, edited: !!mine },
    decisions,
    deliverables,
    scope: {
      outOfScope: scopeLines("outOfScope"),
      later: scopeLines("later"),
      waiting: scopeLines("waiting"),
      context: scopeLines("notes"),
      askedYou: doc.notUsed.filter((n) => n.askedYou).map((n) => ({ id: n.sentenceId, text: n.text })),
    },
    questions,
    unticked: open.length - questions.length,
    notes: edits.notes ?? "",
    original: originalText(analysis, input.replies),
    // Only lines this document would otherwise show.
    hidden: doc.lines.filter((l) => l.hidden && (l.section === "deliverables" || l.section === "outOfScope" || l.section === "later" || l.section === "waiting" || l.section === "notes")),
  };
}

/** "21 Dec 2026 · 3 of 9 decisions settled · 4 questions open". */
export function headerLine(d: Pick<BriefDocument, "date" | "settled" | "openQuestions">): string {
  const q = d.openQuestions;
  return `${formatIsoDate(d.date)} · ${d.settled.num} of ${d.settled.den} decisions settled · ${q} ${q === 1 ? "question" : "questions"} open`;
}

/** A decision row's status and evidence, after its value: the same on screen and in exports. */
export function decisionDetail(r: DecisionRow): string {
  const parts: string[] = [r.status];
  if (r.reason) parts.push(r.reason);
  if (r.status === "Settled" && r.quote) parts.push(`“${r.quote}”`);
  const said = r.clientSaid.map((q) => `“${q}”`).join(", ");
  if (r.status === "Set by you") parts.push(said ? `client said: ${said}` : "the client said nothing about this");
  if (r.status === "Settled by you" && said) parts.push(`client said: ${said}`);
  return parts.join(" · ");
}

export const sourceText = (sources: readonly string[], replaces: readonly string[] = []) =>
  sources.length ? `${sources.join(", ")}${replaces.length ? `; replaces ${replaces.join(", ")}` : ""}` : "";

/** A line's evidence: the client's quote; "client said" beside your own value; nothing for your own line. */
export function lineEvidence(l: DocumentLine): string | null {
  if (l.tag === "Added by you" || !l.quote) return null;
  if (l.tag === "Set by you") return `client said: “${l.quote}”`;
  if (l.tag === "Settled by you") return `settled by you, client said: “${l.quote}”`;
  return `“${l.quote}”`;
}

function lineMarkdown(l: DocumentLine, box: boolean): string {
  const check = box ? (l.line.checked ? "[x] " : "[ ] ") : "";
  const evidence = lineEvidence(l);
  const src = sourceText(l.line.sources, l.line.replaces);
  return `- ${check}${l.line.text}${evidence ? ` — ${evidence}` : ""}${src ? ` (${src})` : ""}${l.tag ? ` [${l.tag}]` : ""}`;
}

/** The question's label: your wording, or your question. */
export const questionTag = (q: Pick<DocQuestion, "edited" | "userAdded">): Provenance | null => (q.userAdded ? "Added by you" : q.edited ? "Set by you" : null);

/** Why the header's open count is higher than the questions listed ("+2 more open questions, not included in this brief."); null when they match. Screen, print, Copy and .md all use it. */
export function untickedLine(unticked: number): string | null {
  if (unticked <= 0) return null;
  return `+${unticked} more open question${unticked === 1 ? "" : "s"}, not included in this brief.`;
}

/** Copy brief and Download .md: the document as Markdown, section by section. */
export function documentToMarkdown(d: BriefDocument): string {
  const out = [`# ${d.title}`, "", headerLine(d)];
  const section = (key: DocumentSection) => out.push("", `## ${SECTION_TITLE[key]}`);
  const none = (xs: readonly unknown[]) => (xs.length ? [] : ["- None"]);

  section("summary");
  out.push(d.summary.edited ? `${d.summary.text} [${SUMMARY_EDITED}]` : d.summary.text);

  section("decisions");
  for (const r of d.decisions) {
    const src = sourceText(r.sources, r.replaces);
    // "- Pages: — Missing": the dash is the value, so no second dash before the status.
    const value = r.value === null ? NO_VALUE : `${r.value} —`;
    out.push(`- ${r.name}: ${value} ${decisionDetail(r)}${src ? ` (${src})` : ""}`);
  }
  out.push(...none(d.decisions));

  section("deliverables");
  out.push(...d.deliverables.map((l) => lineMarkdown(l, true)), ...none(d.deliverables));

  section("scope");
  const parts = [d.scope.outOfScope, d.scope.later, d.scope.waiting];
  SCOPE_PARTS.forEach((title, i) => out.push("", `### ${title}`, ...parts[i].map((l) => lineMarkdown(l, false)), ...none(parts[i])));
  if (d.scope.context.length) out.push("", "### Context from the client", ...d.scope.context.map((l) => lineMarkdown(l, false)));
  if (d.scope.askedYou.length) out.push("", "### Client asked you to", ...d.scope.askedYou.map((n) => `- “${n.text}” (${n.id})`));

  section("questions");
  out.push(
    ...d.questions.map((q, i) => {
      const tag = questionTag(q);
      return `${i + 1}. ${q.text}${tag ? ` [${tag}]` : ""}`;
    }),
    ...none(d.questions),
  );
  const unticked = untickedLine(d.unticked);
  if (unticked) out.push("", unticked);

  // Empty notes are left out of every export (Copy, .md, PDF).
  if (d.notes.trim()) {
    section("notes");
    out.push(`${d.notes.trim()} [Added by you]`);
  }

  section("original");
  out.push(...d.original.request.map((s) => `${s.id} ${s.text}`));
  d.original.replies.forEach((r, i) => out.push("", `### Client reply ${i + 1}`, ...r.map((s) => `${s.id} ${s.text}`)));
  return out.join("\n");
}

/** The document as Markdown straight from a brief state: exactly what Copy brief gives. */
export function briefMarkdown(
  analysis: AnalyzeResponse,
  doc: BriefDoc,
  opts: { edits?: BriefEdits; title?: string; date?: Date; replies?: DocumentInput["replies"] } = {},
): string {
  return documentToMarkdown(
    buildBriefDocument({
      analysis,
      doc,
      edits: opts.edits ?? EMPTY_EDITS,
      title: opts.title ?? projectName(doc),
      date: opts.date ?? new Date(),
      replies: opts.replies ?? { texts: [], sentences: [] },
    }),
  );
}
