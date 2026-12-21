import { formatIsoDate, reasonLabel } from "./copy";
import type { NotUsedSentence } from "./brief";
import type { Span } from "./clause";
import type { ChecklistDecision } from "./checklist";
import type { Priority } from "./questions";
import type { AnalyzeResponse } from "./types";
import { parkedKind } from "./status";

/**
 * The editable brief. The analysis is never mutated: the document is rebuilt
 * from (analysis, edits), so every line keeps its provenance.
 */

/** later: deferred by the client; waiting: the client will confirm; notes: context, never a deliverable. */
export type Section = "overview" | "deliverables" | "tbc" | "later" | "waiting" | "outOfScope" | "notes" | "added";

export interface DocLine {
  /** Stable across rebuilds, e.g. "item:I2", "tbc:pages", "user:U1". */
  id: string;
  section: Section;
  text: string;
  /** What the analysis produced. Null for lines the user added. */
  originalText: string | null;
  /** The quote or reason; not editable. */
  detail?: string;
  /** Sentence ids, e.g. ["S2"]. Empty for user lines and Missing decisions. */
  sources: string[];
  /** Quote spans in the original request, for the Source panel. Empty when nothing supports the line. */
  spans: Span[];
  checkable: boolean;
  checked: boolean;
  edited: boolean;
  hidden: boolean;
  userAdded: boolean;
  /** Comes from an accepted client-reply answer. */
  clarified: boolean;
  /** Request sentences whose statement an accepted reply answer replaced ("replaces S4"). Never sources. */
  replaces?: string[];
}

export interface DocQuestion {
  id: string;
  text: string;
  originalText: string | null;
  /** Null for questions the user added. */
  priority: Priority | null;
  /** Quote spans behind the question (a whole sentence for "not used" ones). */
  spans: Span[];
  edited: boolean;
  userAdded: boolean;
  /** Sent in "Copy client message". Always false once answered. */
  included: boolean;
  /** The reply sentence that answered it, e.g. "R2"; null while open. */
  answeredIn: string | null;
}

/** Generated questions included in the client message by default, by rank. */
export const QUESTION_CAP = 5;

export interface BriefDoc {
  lines: DocLine[];
  questions: DocQuestion[];
  notUsed: NotUsedSentence[];
}

export interface BriefEdits {
  text: Record<string, string>;
  checked: Record<string, boolean>;
  hidden: string[];
  added: { id: string; text: string; checked: boolean }[];
  questionText: Record<string, string>;
  /** Overrides of the default "include in client message". */
  included: Record<string, boolean>;
  removedQuestions: string[];
  addedQuestions: { id: string; text: string }[];
  nextId: number;
}

export const EMPTY_EDITS: BriefEdits = {
  text: {},
  checked: {},
  hidden: [],
  added: [],
  questionText: {},
  included: {},
  removedQuestions: [],
  addedQuestions: [],
  nextId: 1,
};

export const SECTION_TITLES: Record<Section, string> = {
  overview: "Project overview",
  deliverables: "Confirmed deliverables",
  tbc: "To be confirmed",
  later: "Later / future phase",
  waiting: "Waiting on the client",
  outOfScope: "Out of scope",
  notes: "Notes",
  added: "Added by you",
};

export const DECISION_LABELS: Record<ChecklistDecision, string> = {
  online_ordering: "Online ordering",
  order_handling: "Order handling",
  payment: "Payment",
  delivery_area: "Delivery area",
  pages: "Pages",
  visual_style: "Visual style",
  launch_date: "Launch date",
  content_owner: "Content owner",
  domain_hosting: "Domain and hosting",
  done_criteria: "Done criteria",
  blog: "Blog",
  analytics: "Analytics",
  other: "Other",
};

/** Reasons that explain why a decision is still open (not the "stated as …" ones). */
function openReasons(reasons: readonly string[]): string[] {
  return reasons.filter((r) => !r.startsWith("stated as "));
}

/** Lines as the analysis produced them, before edits. */
function baseLines(analysis: AnalyzeResponse): Omit<DocLine, "edited" | "hidden" | "checked">[] {
  const lines: Omit<DocLine, "edited" | "hidden" | "checked">[] = [];
  const line = (l: Omit<DocLine, "edited" | "hidden" | "checked" | "originalText" | "userAdded" | "clarified">, clarified = false) =>
    lines.push({ ...l, originalText: l.text, userAdded: false, clarified });

  const spansOf = (items: readonly { offsets: Span | null }[]) =>
    items.map((i) => i.offsets).filter((s): s is Span => s !== null);

  for (const p of analysis.project) {
    line({ id: `overview:${p.id}`, section: "overview", text: p.label, detail: `"${p.quote}"`, sources: [p.sentenceId], spans: [p.offsets], checkable: false });
  }
  const byId = new Map(analysis.items.map((i) => [i.id, i]));
  /** A reply answer cites only the reply (R…): the client didn't say it in the request. */
  const sourcesOf = (i: (typeof analysis.items)[number]) => [i.sentenceId];
  /** "replaces S4": the request statements an accepted reply answer replaced, shown apart from its sources. */
  const replacesOf = (i: (typeof analysis.items)[number]) => {
    const ids = [...new Set((i.supersedes ?? []).map((id) => byId.get(id)?.sentenceId).filter((s) => s !== undefined))];
    return i.fromReply && ids.length ? { replaces: ids } : {};
  };
  /** "Accept anyway": the client's words are still the evidence, and the line says who settled it. */
  const quoteOf = (i: (typeof analysis.items)[number]) => (i.settledByYou ? `settled by you, client said: "${i.quote}"` : `"${i.quote}"`);
  for (const i of analysis.items.filter((i) => i.status === "Confirmed")) {
    const date = i.parsedDate ? ` (${formatIsoDate(i.parsedDate)})` : "";
    line(
      { id: `item:${i.id}`, section: "deliverables", text: `${i.label}${date}`, detail: quoteOf(i), sources: sourcesOf(i), ...replacesOf(i), spans: spansOf([i]), checkable: true },
      !!i.fromReply,
    );
  }
  for (const row of analysis.checklist.filter((r) => r.state === "Unclear" || r.state === "Missing")) {
    // Deferred and awaited items have sections of their own; a decision open only through them is not "to be confirmed".
    const items = row.itemIds.map((id) => byId.get(id)).filter((i) => i !== undefined).filter((i) => !parkedKind(i));
    if (row.state === "Unclear" && items.length === 0) continue;
    const reasons =
      row.state === "Missing"
        ? ["not mentioned"]
        : [...new Set(items.flatMap((i) => openReasons(i.reasons)).concat(row.note ? [row.note] : []))];
    // An accepted reply answer on an open decision: cite the reply only, the request sentences as "replaces S1".
    const answers = items.filter((i) => i.fromReply);
    const request = [
      ...items.filter((i) => !i.fromReply).map((i) => i.sentenceId),
      ...answers.flatMap((i) => replacesOf(i).replaces ?? []),
    ];
    const replaced = answers.length ? [...new Set(request)].filter((s) => !answers.some((a) => a.sentenceId === s)) : [];
    line({
      id: `tbc:${row.decision}`,
      section: "tbc",
      text: DECISION_LABELS[row.decision],
      detail: reasons.join("; "),
      sources: [...new Set((answers.length ? answers : items).map((i) => i.sentenceId))],
      ...(replaced.length ? { replaces: replaced } : {}),
      spans: spansOf(items),
      checkable: false,
    });
  }
  for (const [kind, section] of [
    ["deferred", "later"],
    ["awaiting", "waiting"],
  ] as const) {
    for (const i of analysis.items.filter((i) => parkedKind(i) === kind)) {
      line({ id: `item:${i.id}`, section, text: i.label, detail: `"${i.quote}"`, sources: sourcesOf(i), spans: spansOf([i]), checkable: false });
    }
  }
  for (const i of analysis.items.filter((i) => i.status === "OutOfScope")) {
    // "Possible later (R3–R4)": a later note sits beside the v1 exclusion, never replaces it.
    const later = i.reasons.filter((r) => r.startsWith("possible later (")).map(reasonLabel);
    line(
      { id: `item:${i.id}`, section: "outOfScope", text: i.label, detail: [quoteOf(i), ...later].join(" · "), sources: sourcesOf(i), ...replacesOf(i), spans: spansOf([i]), checkable: false },
      !!i.fromReply,
    );
  }
  for (const n of analysis.notes ?? []) {
    line({ id: `note:${n.id}`, section: "notes", text: n.text, detail: `"${n.quote}"`, sources: [n.sentenceId], spans: [n.offsets], checkable: false });
  }
  return lines;
}

/** Sections listed only when they have lines. */
const OPTIONAL_SECTIONS = new Set<Section>(["later", "waiting", "notes", "added"]);

/** The project’s name: the first project overview line, as the user may have edited it. */
export function projectName(doc: BriefDoc): string {
  return doc.lines.find((l) => l.section === "overview" && !l.hidden)?.text ?? "Untitled project";
}

export function buildBriefDoc(analysis: AnalyzeResponse, edits: BriefEdits): BriefDoc {
  const hidden = new Set(edits.hidden);
  const lines: DocLine[] = baseLines(analysis).map((l) => {
    const text = edits.text[l.id] ?? l.text;
    return {
      ...l,
      text,
      edited: text !== l.originalText,
      hidden: hidden.has(l.id),
      checked: l.checkable ? (edits.checked[l.id] ?? false) : false,
    };
  });
  for (const a of edits.added) {
    lines.push({
      id: a.id,
      section: "added",
      text: a.text,
      originalText: null,
      sources: [],
      spans: [],
      checkable: true,
      checked: a.checked,
      edited: false,
      hidden: false,
      userAdded: true,
      clarified: false,
    });
  }

  const removed = new Set(edits.removedQuestions);
  const itemsById = new Map(analysis.items.map((i) => [i.id, i]));
  const questionSpans = (q: AnalyzeResponse["questions"][number]): Span[] => {
    const fromItems = q.itemIds.map((id) => itemsById.get(id)?.offsets).filter((s): s is Span => !!s);
    const sentence = q.sentenceId ? analysis.sentences.find((s) => s.id === q.sentenceId) : undefined;
    return sentence ? [...fromItems, { start: sentence.start, end: sentence.end }] : fromItems;
  };
  // At most QUESTION_CAP are ticked by default (top-ranked first, then follow-ups into freed slots);
  // the freelancer's own ticks are never capped.
  let defaultTicked = 0;
  const questions: DocQuestion[] = analysis.questions
    .filter((q) => !removed.has(q.id))
    .map((q, rank) => {
      const text = edits.questionText[q.id] ?? q.text;
      const byDefault = !q.answeredIn && (q.defaultIncluded ?? rank < QUESTION_CAP) && defaultTicked < QUESTION_CAP;
      if (byDefault) defaultTicked++;
      return {
        id: q.id,
        text,
        originalText: q.text,
        priority: q.priority,
        spans: questionSpans(q),
        edited: text !== q.text,
        userAdded: false,
        included: q.answeredIn ? false : (edits.included[q.id] ?? byDefault),
        answeredIn: q.answeredIn ?? null,
      };
    });
  for (const q of edits.addedQuestions) {
    questions.push({
      id: q.id,
      text: q.text,
      originalText: null,
      priority: null,
      spans: [],
      edited: false,
      userAdded: true,
      included: edits.included[q.id] ?? true,
      answeredIn: null,
    });
  }

  return { lines, questions, notUsed: analysis.notUsed };
}

export type EditAction =
  | { type: "editLine"; id: string; text: string }
  | { type: "toggleLine"; id: string }
  | { type: "hideLine"; id: string }
  | { type: "restoreLine"; id: string }
  | { type: "addLine"; text: string }
  | { type: "deleteLine"; id: string }
  | { type: "editQuestion"; id: string; text: string }
  | { type: "removeQuestion"; id: string }
  | { type: "toggleQuestion"; id: string }
  | { type: "addQuestion"; text: string };

const isUserId = (id: string) => id.startsWith("user:") || id.startsWith("userq:");

/** Pure reducer over edits. `doc` supplies the original text and checked state. */
export function applyEdit(edits: BriefEdits, doc: BriefDoc, action: EditAction): BriefEdits {
  switch (action.type) {
    case "editLine": {
      if (isUserId(action.id)) {
        return { ...edits, added: edits.added.map((a) => (a.id === action.id ? { ...a, text: action.text } : a)) };
      }
      const original = doc.lines.find((l) => l.id === action.id)?.originalText;
      const text = { ...edits.text };
      if (action.text === original) delete text[action.id];
      else text[action.id] = action.text;
      return { ...edits, text };
    }
    case "toggleLine": {
      if (isUserId(action.id)) {
        return { ...edits, added: edits.added.map((a) => (a.id === action.id ? { ...a, checked: !a.checked } : a)) };
      }
      const current = doc.lines.find((l) => l.id === action.id)?.checked ?? false;
      return { ...edits, checked: { ...edits.checked, [action.id]: !current } };
    }
    case "hideLine":
      if (isUserId(action.id) || edits.hidden.includes(action.id)) return edits;
      return { ...edits, hidden: [...edits.hidden, action.id] };
    case "restoreLine":
      return { ...edits, hidden: edits.hidden.filter((id) => id !== action.id) };
    case "addLine":
      return {
        ...edits,
        added: [...edits.added, { id: `user:U${edits.nextId}`, text: action.text, checked: false }],
        nextId: edits.nextId + 1,
      };
    case "deleteLine":
      return { ...edits, added: edits.added.filter((a) => a.id !== action.id) };
    case "editQuestion": {
      if (isUserId(action.id)) {
        return {
          ...edits,
          addedQuestions: edits.addedQuestions.map((q) => (q.id === action.id ? { ...q, text: action.text } : q)),
        };
      }
      const original = doc.questions.find((q) => q.id === action.id)?.originalText;
      const questionText = { ...edits.questionText };
      if (action.text === original) delete questionText[action.id];
      else questionText[action.id] = action.text;
      return { ...edits, questionText };
    }
    case "removeQuestion":
      if (isUserId(action.id)) {
        return { ...edits, addedQuestions: edits.addedQuestions.filter((q) => q.id !== action.id) };
      }
      return { ...edits, removedQuestions: [...edits.removedQuestions, action.id] };
    case "toggleQuestion": {
      const current = doc.questions.find((q) => q.id === action.id)?.included ?? false;
      return { ...edits, included: { ...edits.included, [action.id]: !current } };
    }
    case "addQuestion":
      return {
        ...edits,
        addedQuestions: [...edits.addedQuestions, { id: `userq:U${edits.nextId}`, text: action.text }],
        nextId: edits.nextId + 1,
      };
  }
}

function lineTags(l: DocLine): string {
  const tags = [
    ...(l.section === "tbc" ? ["To be confirmed"] : []),
    ...(l.edited ? ["edited"] : []),
    ...(l.userAdded ? ["Added by you"] : []),
  ];
  return tags.map((t) => ` [${t}]`).join("");
}

function lineToMarkdown(l: DocLine): string {
  const box = l.checkable ? (l.checked ? "[x] " : "[ ] ") : "";
  const detail = l.detail ? ` — ${l.detail}` : "";
  const replaces = l.replaces?.length ? `; replaces ${l.replaces.join(", ")}` : "";
  const sources = l.sources.length ? ` (${l.sources.join(", ")}${replaces})` : "";
  const clarified = l.clarified ? " (clarified in reply)" : "";
  return `- ${box}${l.text}${detail}${sources}${clarified}${lineTags(l)}`;
}

/** Plain-text/markdown brief: headings, source refs and tags. Hidden lines are left out. */
export function briefToMarkdown(doc: BriefDoc): string {
  const out = ["# Project brief"];
  for (const section of Object.keys(SECTION_TITLES) as Section[]) {
    const lines = doc.lines.filter((l) => l.section === section && !l.hidden);
    if (OPTIONAL_SECTIONS.has(section) && lines.length === 0) continue;
    out.push("", `## ${SECTION_TITLES[section]}`);
    out.push(...(lines.length ? lines.map(lineToMarkdown) : ["- None"]));
  }
  const asked = doc.notUsed.filter((n) => n.askedYou);
  const notUsed = doc.notUsed.filter((n) => !n.askedYou);
  if (asked.length) {
    out.push("", "## Client asked you to");
    out.push(...asked.map((n) => `- ${n.sentenceId}: "${n.text}"`));
  }
  if (notUsed.length) {
    out.push("", "## Sentences with no requirement");
    out.push(...notUsed.map((n) => `- ${n.sentenceId}: "${n.text}" — ${n.note}`));
  }
  out.push("", "## Client questions");
  out.push(
    ...(doc.questions.length
      ? doc.questions.map((q, i) => {
          const tags = [
            ...(q.edited ? ["edited"] : []),
            ...(q.userAdded ? ["Added by you"] : []),
            ...(q.answeredIn ? [`answered in ${q.answeredIn}`] : q.included ? [] : ["not in client message"]),
          ];
          const priority = q.priority ? `[${q.priority}] ` : "";
          return `${i + 1}. ${priority}${q.text}${tags.map((t) => ` [${t}]`).join("")}`;
        })
      : ["- None"]),
  );
  return out.join("\n");
}

/** The message to send the client: the included questions in rank order, no internal tags. */
export function clientMessage(doc: BriefDoc): string {
  const included = doc.questions.filter((q) => q.included);
  return ["Hi! A few quick questions before we start:", ...included.map((q, i) => `${i + 1}. ${q.text}`)].join("\n");
}
