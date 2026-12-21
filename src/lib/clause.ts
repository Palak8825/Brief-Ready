/**
 * Clause expansion and wording detectors. Pure and deterministic.
 *
 * All spans are offsets into the sentence text passed in. Detection runs on a
 * masked copy of the same length, so offsets never shift.
 */

export interface Span {
  start: number;
  end: number;
}

/** Phrases that look like negation, tentativeness or a condition but are not. */
const IDIOMS = [
  /\bno\s+later\s+than\b/gi,
  /\bafter\s+all\b/gi,
  /\bnot\s+only\b/gi,
  /\bno\s+more\s+than\b/gi,
  /\bnot\s+less\s+than\b/gi,
  // "It would be nice if they could reserve tables": a wish, not a condition or a hedge.
  /\b(?:would|'d|’d)\s+be\s+(?:nice|great|good|lovely|helpful|ideal|useful)\s+if\s+(?:\w+\s+){1,3}?could\b/gi,
];

/** Replaces idioms with underscores (same length) and straightens apostrophes. */
export function maskIdioms(text: string): string {
  let out = text.replace(/[\u2018\u2019]/g, "'");
  for (const idiom of IDIOMS) out = out.replace(idiom, (m) => "_".repeat(m.length));
  return out;
}

/**
 * `;`, `,` (except inside numbers like 1,000), ` but `, ` although ` / ` though ` /
 * ` whereas `, and ` and ` when a new subject follows ("…, and I don't know…").
 * A plain list ("photos and prices") is not split.
 */
const BOUNDARY =
  /;|,(?!\d)|\s+(?:but|although|though|whereas)\s+|\s+and\s+(?=(?:i|we|you|they|he|she|it|there|my|our)\b)/gi;

/** The clauses of a sentence, whitespace-trimmed, in order. */
export function clauseSpans(sentence: string): Span[] {
  const masked = maskIdioms(sentence);
  const spans: Span[] = [];
  const pushTrimmed = (from: number, to: number) => {
    while (from < to && /\s/.test(sentence[from])) from++;
    while (to > from && /\s/.test(sentence[to - 1])) to--;
    if (from < to) spans.push({ start: from, end: to });
  };
  let from = 0;
  for (const m of masked.matchAll(BOUNDARY)) {
    pushTrimmed(from, m.index);
    from = m.index + m[0].length;
  }
  pushTrimmed(from, sentence.length);
  return spans;
}

export interface ClauseMatch extends Span {
  /** Index range (inclusive) into clauseSpans(sentence) covered by the quote. */
  first: number;
  last: number;
}

/**
 * Expands the quote at [quoteStart, quoteEnd) to the full clause(s) it touches.
 * A quote that crosses a boundary covers every clause it touches.
 */
export function expandToClause(sentence: string, quoteStart: number, quoteEnd: number): ClauseMatch {
  const spans = clauseSpans(sentence);
  let first = -1;
  let last = -1;
  spans.forEach((s, i) => {
    if (s.start < quoteEnd && quoteStart < s.end) {
      if (first === -1) first = i;
      last = i;
    }
  });
  if (first === -1) return { start: quoteStart, end: quoteEnd, first: -1, last: -1 };
  return { start: spans[first].start, end: spans[last].end, first, last };
}

/** Hinglish "don't": "mat" followed by a common verb form. Word boundaries, so "format" never matches. */
export const HINGLISH_MAT =
  /\bmat\s+(?:kar(?:o|na|ein|en|iye|ie)?|kijiye|kijie|daal(?:o|na|iye)?|dal(?:o|na)?|rakh(?:o|na|iye)?|bana(?:o|na|iye)?|laga(?:o|na|iye)?|bhej(?:o|na|iye)?|dikha(?:o|na|iye)?|de(?:na)?|do|dijiye|le(?:na)?|lo|lijiye|chahiye)\b/i;

const STRONG_NEGATIVE = [
  /\bdon'?t\b/i,
  /\bdo\s+not\b/i,
  /\bdoesn'?t\b/i,
  /\bdoes\s+not\b/i,
  /\bno\s+[a-z]/i, // "no <noun>"
  /\bnot\s+needed\b/i,
  /\bwithout\b/i,
  /\bnever\b/i,
  /\bwon'?t\b/i,
  /\bwill\s+not\b/i,
  // Hinglish v1 (Latin script): "nahi chahiye", "bilkul nahi", "zaroorat nahi", or a bare "nahi" / "nahin".
  /\bnahi(?:n)?\b/i,
  // "mat" only before a verb ("blog mat dalo", "payment mat lena"): a bare "mat" is also English ("yoga mat").
  HINGLISH_MAT,
];
const WEAK_NEGATIVE = /\bnot\s+(a\s+priority|important|essential|necessarily)\b/i;
/** The reason code; the reason as written adds the words found: tentative wording: "not sure". */
export const TENTATIVE_REASON = "tentative wording";

/** True for the tentative reason, with or without the quoted words (results saved before they existed). */
export function isTentativeReason(reason: string): boolean {
  return reason === TENTATIVE_REASON || reason.startsWith(`${TENTATIVE_REASON}: `);
}

/**
 * "in about 10 days", "in a month", "next week": a launch day counted from today, said loosely.
 * As written it carries the words: approximate date: "in about 10 days". Partial, never Ambiguous.
 */
export const APPROXIMATE_DATE_REASON = "approximate date";
export const isApproximateDateReason = (reason: string) => reason.startsWith(`${APPROXIMATE_DATE_REASON}: `);

/**
 * You settled it with "Accept anyway" on an Ambiguous or Partial answer: code never does this by itself.
 */
export const SETTLED_BY_YOU_REASON = "settled by you";

/** Includes hedges: "I guess", "I think", "I suppose", "probably", "not sure"; Hinglish v1: "shayad", "dekhte hain", "baad mein", "ho sakta hai", "socha hai". */
export const TENTATIVE =
  /\b(maybe|might|possibly|perhaps|could|later|eventually|if\s+possible|probably|not\s+sure|i\s+(?:guess|think|suppose)|should\s+(?:work|be\s+(?:fine|ok(?:ay)?|good|alright))|shayad|dekhte\s+hain|baad\s+me(?:in)?|ho\s+sakta\s+hai|socha\s+hai)\b/i;
/**
 * Uncertainty, not refusal: "I don't know (anything) about hosting", "no idea",
 * "not sure about/if/whether…", "unsure". The client hasn't decided; nothing is
 * ruled out, so these never count as negation (or as a plain hedge).
 */
export const UNKNOWN =
  /\b(?:(?:i|we)\s+)?(?:really\s+)?(?:don'?t|do\s+not)\s+(?:really\s+)?know\b|\bno\s+idea\b|\bnot\s+(?:really\s+)?sure(?=\s+(?:about|if|whether|what|which|how|yet)\b)|\bunsure\b|\b(?:pata|maloom|malum)\s+nahi(?:n)?\b|\bnahi(?:n)?\s+(?:pata|maloom|malum)\b|\b(?:haven'?t|have\s+not|hasn'?t|has\s+not)\s+(?:yet\s+)?(?:decided|finali[sz]ed|figured\s+out)\b|\bnot\s+(?:yet\s+)?(?:decided|finali[sz]ed)\b|\bundecided\b|\bstill\s+(?:deciding|thinking\s+about|figuring\s+out)\b|\byet\s+to\s+(?:decide|finali[sz]e)\b|\b(?:final|decide|tay)\s+nahi(?:n)?\b/i;
/** The reason code; as written it carries the words found: unknown: "I don't know". */
export const UNKNOWN_REASON = "unknown";
export const isUnknownReason = (reason: string) => reason.startsWith(`${UNKNOWN_REASON}: `);

/**
 * Asking the freelancer to choose is not a decision: "You can suggest what
 * would be best", "you decide", "up to you", "whatever you think is best",
 * "recommend something". The client wants a recommendation first.
 */
export const DELEGATION =
  /\byou\s+(?:can|could|may|should)\s+(?:suggest|recommend|decide|choose|pick)\b|\byou\s+(?:decide|choose|pick)\b|\bup\s+to\s+you\b|\byour\s+call\b|\bwhatever\s+you\s+(?:think|suggest|recommend|prefer)\b|\b(?:recommend|suggest)\s+(?:something|one|what|whatever)\b|\bwhat\s+do\s+you\s+(?:recommend|suggest)\b|\bleave\s+it\s+(?:to|with)\s+you\b/i;
/** The reason code; as written: delegated: "you can suggest". */
export const DELEGATED_REASON = "delegated";
export const isDelegatedReason = (reason: string) => reason.startsWith(`${DELEGATED_REASON}: `);

/**
 * The client postpones: "maybe later", "can come later", "next phase",
 * "phase 2", "next year", Hinglish "baad mein", "abhi nahi". Always a deferral,
 * whatever the model said.
 */
export const DEFERRAL =
  /\b(?:(?:maybe|perhaps|probably|possibly)\s+)?(?:(?:can|could|will|may|might)\s+(?:come|be\s+(?:added|done)|wait)\s+)?(?:later(?:\s+on)?|(?:in\s+(?:the\s+)?)?(?:next|second|later|future)\s+phase|(?:in\s+)?phase\s+(?:2|two|ii)\b|next\s+year|baad\s+me(?:in)?|abhi\s+nahi(?:n)?)\b/i;
/** "Customers can pay later", "talk later": when something happens, not a postponed feature. */
const LATER_TIMING = /\b(?:pay|pays|paying|paid|collect|collects|pick\s+up|picks\s+up|call|talk|speak|chat|see\s+you|send\s+it)\s+later\b/i;
/** "We don't need a blog for now": a negation that holds only for now postpones; "For now, X" alone does not. */
const FOR_NOW = /\bfor\s+(?:now|the\s+time\s+being|the\s+moment)\b/i;
/** Deferral words that count only when the model also read the item as "later". */
const WEAK_DEFERRAL = /\b(?:eventually|in\s+(?:the\s+)?future|down\s+the\s+line|some\s?day|at\s+some\s+point|not\s+(?:right\s+)?now)\b/i;
/** A clause that is only a deferral ("…, maybe later."): it postpones the clause next to it. */
const BARE_DEFERRAL =
  /^(?:(?:maybe|perhaps|probably|possibly)\s+)?(?:later(?:\s+on)?|next\s+year|(?:in\s+)?(?:the\s+)?next\s+phase|(?:in\s+)?phase\s+(?:2|two)|baad\s+me(?:in)?|abhi\s+nahi(?:n)?)\W*$/i;

/**
 * The client promises to provide the answer: "I'll confirm", "will let you
 * know", "after discussing with my partner", Hinglish "bata dunga/denge".
 */
export const PROMISE =
  /\b(?:i|we)(?:'ll|\s+will|\s+shall)\s+(?:(?:check\s+and\s+)?(?:confirm|let\s+you\s+know|get\s+back(?:\s+to\s+you)?|update\s+you|revert|tell\s+you|inform\s+you))\b|\bwill\s+(?:confirm|let\s+you\s+know|get\s+back\s+to\s+you)\b|\b(?:after|once)\s+(?:discussing|checking|talking|speaking|consulting)\s+(?:it\s+)?(?:with|to)(?:\s+(?:my|our|the|his|her)\s+[a-z]+)?\b|\b(?:after|once)\s+(?:i|we)\s+(?:discuss|check|talk|speak|consult)\s+(?:it\s+)?(?:with|to)(?:\s+(?:my|our|the|his|her)\s+[a-z]+)?\b|\bbata\s+(?:dunga|dungi|denge|dengi|deta|deti|dete)\b|\bconfirm\s+kar(?:unga|ungi|enge|ke\s+bata\w*)\b/i;
/** "I'll send the menu": a promise to provide that counts only when the model read the item as client_will_provide. */
const WEAK_PROMISE = /\b(?:i|we)(?:'ll|\s+will)\s+(?:send|share|provide|email|forward|give)\b/i;
/** A sentence that is only a promise ("I'll confirm after discussing with my partner."). */
const BARE_PROMISE =
  /^(?:(?:i|we)(?:'ll|\s+will|\s+shall)\s+(?:check\s+and\s+)?(?:confirm|let\s+you\s+know|get\s+back(?:\s+to\s+you)?|update\s+you|revert|tell\s+you|inform\s+you)|will\s+(?:confirm|let\s+you\s+know|get\s+back\s+to\s+you)|(?:main|hum)?\s*(?:confirm\s+kar\w*\s+)?bata\s+(?:dunga|dungi|denge|dengi))(?:\s+(?:soon|shortly|later|asap|kal|tomorrow))?(?:\s+(?:after|once|when)\b[^.!?]*)?\W*$/i;

/** The model's timing hint: only ever lowers, and only when the clause has a word that supports it. */
export type Timing = "now" | "later" | "client_will_provide";

export type Parking = { kind: "deferred" | "awaiting"; cue: Hedge };

/** The reason codes; as written they carry the cue: deferred: "can come later". */
export const DEFERRED_REASON = "deferred";
export const AWAITING_REASON = "awaiting";
export const isDeferredReason = (reason: string) => reason.startsWith(`${DEFERRED_REASON}: `);
export const isAwaitingReason = (reason: string) => reason.startsWith(`${AWAITING_REASON}: `);

/** "I'll confirm after discussing with my partner.": a sentence that only promises an answer. */
export function isBarePromise(sentence: string): boolean {
  return BARE_PROMISE.test(maskIdioms(sentence).trim());
}

/** The promise words in a sentence ("I'll confirm"), offsets into it, or null. */
export function findPromise(sentence: string): Hedge | null {
  const m = PROMISE.exec(maskIdioms(sentence));
  return m ? { start: m.index, end: m.index + m[0].length, text: sentence.slice(m.index, m.index + m[0].length) } : null;
}

/**
 * Does the client postpone this item or promise to provide it? Strong cues
 * always count; weak ones only with the model's matching timing hint. Checked
 * on the item's clause, and a neighbouring clause that is only a deferral
 * ("Blog, maybe later."). Promises win over deferrals ("I'll confirm later").
 */
export function detectParking(
  sentence: string,
  clause: ClauseMatch,
  opts: { timing?: Timing; allowWeak: boolean; decision: string },
): Parking | null {
  const masked = blank(blank(blank(maskIdioms(sentence), UNKNOWN), DELEGATION), LATER_TIMING);
  const first = (re: RegExp, span: Span): Hedge | null => {
    const m = new RegExp(re.source, "i").exec(masked.slice(span.start, span.end));
    if (!m) return null;
    const start = span.start + m.index;
    return { start, end: start + m[0].length, text: sentence.slice(start, start + m[0].length) };
  };
  const contentOwner = opts.decision === "content_owner";
  const own: Span = { start: clause.start, end: clause.end };
  const promise = first(PROMISE, own) ?? (opts.allowWeak && opts.timing === "client_will_provide" && !contentOwner ? first(WEAK_PROMISE, own) : null);
  if (promise) return { kind: "awaiting", cue: promise };
  // "I'll send photos later": who provides the content is the answer itself, not a postponement.
  // A launch date "later" is a date question, not a postponed feature.
  if (contentOwner || opts.decision === "launch_date") return null;
  const ownText = masked.slice(own.start, own.end);
  const forNow = FOR_NOW.test(ownText) && STRONG_NEGATIVE.some((re) => re.test(ownText)) ? first(FOR_NOW, own) : null;
  const deferral = first(DEFERRAL, own) ?? forNow ?? (opts.allowWeak && opts.timing === "later" ? first(WEAK_DEFERRAL, own) : null);
  if (deferral) return { kind: "deferred", cue: deferral };
  if (clause.first === -1) return null;
  const spans = clauseSpans(sentence);
  for (const s of [spans[clause.first - 1], spans[clause.last + 1]]) {
    if (s && BARE_DEFERRAL.test(masked.slice(s.start, s.end).trim())) {
      return { kind: "deferred", cue: { start: s.start, end: s.end, text: sentence.slice(s.start, s.end).replace(/\W+$/, "") } };
    }
  }
  return null;
}

/** "deciding between Razorpay and Cashfree", "Razorpay or Cashfree, not sure yet": the options, verbatim. */
const BETWEEN =
  /\b(?:deciding|choosing|torn|confused|undecided|unsure|thinking|stuck)\s+between\s+(?:using\s+)?(.+?)\s+(?:and|or|vs\.?|versus)\s+(.+?)(?=\s*(?:[.,;!?]|$|\s+(?:for|but|as|right\s+now|at\s+the\s+moment)\b))/i;
const EITHER_OR =
  /^(?:(?:either|maybe)\s+)?([^,.;!?]+?)\s+or\s+([^,.;!?]+?)\s*[,\-–—]?\s*(?:not\s+sure|undecided|haven'?t\s+decided|still\s+deciding|can'?t\s+decide|pata\s+nahi(?:n)?)\b/i;

/** The options the client is choosing between, as written, or null. */
export function undecidedOptions(clause: string): string[] | null {
  const text = maskIdioms(clause);
  const m = BETWEEN.exec(text) ?? EITHER_OR.exec(text.trim());
  if (!m) return null;
  const at = (i: number) => {
    const start = text.indexOf(m[i], m.index);
    return clause.slice(start, start + m[i].length).trim().replace(/^(?:the|a|an)\s+/i, "");
  };
  const options = [at(1), at(2)];
  return options.every((o) => o.length > 0 && o.split(/\s+/).length <= 4) ? options : null;
}
export const OPTIONS_REASON = "options";
export const isOptionsReason = (reason: string) => reason.startsWith(`${OPTIONS_REASON}: `);

/** Words that make a number approximate; they qualify the number, never the things named next to it. */
const APPROX = /(?:\b(?:around|about|roughly|approx(?:imately)?\.?|approximately|nearly|almost|initially|or\s+so)\b|~)/i;
const NUMBER = /\b\d+(?:[.,]\d+)?\b|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|dozen)\b/i;
const QUANTITY_FILLER = new Set(
  "a an the we i our us need want have will ll would like to be there are is with of for at about around roughly approx approximately nearly almost initially or so total in on".split(" "),
);

/**
 * "Around 40 products initially", "We need around 5 pages": a number with an
 * approximation word, and little else. Returns the approximate phrase
 * ("Around 40") and the counted noun ("products"), or null.
 */
export function approximateQuantity(clause: string): { phrase: string; noun: string } | null {
  const text = clause.replace(/[\u2018\u2019]/g, "'");
  const number = NUMBER.exec(text);
  const approx = APPROX.exec(text);
  if (!number || !approx) return null;
  const rest = text
    .toLowerCase()
    .replace(/~/g, " ")
    .split(/[^a-z']+/)
    .filter((w) => w && !QUANTITY_FILLER.has(w) && !NUMBER.test(w));
  if (rest.length === 0 || rest.length > 2) return null;
  // The approximation word next to the number: "around 5", "~40", "40 initially".
  const before = /(?:\b(?:around|about|roughly|approx(?:imately)?\.?|nearly|almost)\s+|~\s*)$/i.exec(text.slice(0, number.index));
  const phrase = before ? text.slice(before.index, number.index + number[0].length) : `${number[0]} ${approx[0]}`;
  return { phrase: phrase.trim(), noun: rest[0] };
}

/** Same-length copy with every match of `re` replaced by underscores. */
function blank(text: string, re: RegExp): string {
  return text.replace(new RegExp(re.source, "gi"), (m) => "_".repeat(m.length));
}

/** "Yes, cash at the counter is right": a bare yes only agrees with the clause next to it. */
const BARE_AFFIRM = /^(?:yes|yeah|yep|yup|sure|ok(?:ay)?|right|exactly|correct|of\s+course|that['’]s\s+right)\W*$/i;
/** A clause that is nothing but a hedge ("…, I guess.") hedges the clause next to it. */
const BARE_HEDGE = /^(?:i\s+(?:guess|think|suppose)|probably|maybe|perhaps|not\s+sure|shayad)\W*$/i;
/**
 * A real condition: "if", "unless", "only when/once/after", "depends on",
 * "provided (that)", "as long as", "in case". A bare "when", "once" or
 * "after" only says when something happens ("pay when they collect").
 */
const CONDITIONAL =
  /\b(?:if|unless|only\s+(?:when|once|after|if)|depend(?:s|ing)?\s+on|provided|as\s+long\s+as|in\s+case)\b/i;
const CONDITIONAL_START = /^(?:if|unless|only\s+(?:when|once|after|if)|depending\s+on|provided|as\s+long\s+as|in\s+case)\b/i;
/** "Once the site launches, …": timing, not a condition; folded into its neighbour and checked for milestones. */
const TIMING_START = /^(?:once|after|when|whenever|before)\b/i;
const MILESTONE = /\b(once|after|when)\b.*\b(launch|launches|goes\s+live|site\s+is\s+live)\b/i;

/** "For hosting,", "As for the domain,": a topic lead-in, not a statement. */
const TOPIC_LEAD = /^(?:for|as\s+for|about|regarding|re|on)\s+(?:the\s+|our\s+)?[a-z.-]+(?:\s+[a-z.-]+)?\W*$/i;

/** "…, but only if students can pay through UPI": the condition itself. */
const CONDITION_TEXT =
  /\b(?:only\s+(?:if|when)|provided(?:\s+that)?|as\s+long\s+as|depend(?:s|ing)?\s+on)\s+([^.;!?]+)/i;
/** "If UPI integration isn't possible, we'll …", "Otherwise, …", "If not, …": what happens instead. */
const FALLBACK_TEXT =
  /(?:\bif\s+[^,.;]*?\b(?:isn['’]t|is\s+not|can['’]t|cannot|won['’]t|doesn['’]t|does\s+not|not)\b[^,.;]*,\s*|\b(?:otherwise|if\s+not)\s*,?\s*)(?:then\s+)?([^.;!?]+)/i;
const FALLBACK_VERB =
  /^(?:(?:we|i)(?:['’]ll|\s+will|['’]d|\s+would|\s+can)\s+)?(?:just\s+)?(?:(?:continue|stick|carry\s+on|keep\s+going)\s+(?:with|to)|go\s+with|use|keep)\s+/i;

/**
 * A real condition with what happens if it fails, from the client's own words:
 * "We'd like X, but only if Y. If Y isn't possible, we'll continue with Z for
 * now" → { condition: "Y", fallback: "Z" }. Null when no condition is stated.
 */
/** "If UPI integration isn't possible, we'll continue with manual registration": what happens if a condition fails. */
export function isFallbackClause(text: string): boolean {
  return !CONDITION_TEXT.test(text) && FALLBACK_TEXT.test(text);
}

/** A clause stating a real condition ("…, but only if students can pay through UPI"). */
export function hasCondition(text: string): boolean {
  return CONDITION_TEXT.test(text);
}

/** "for now", "for the time being": timing words, never a vague term. */
export function isTimingPhrase(term: string): boolean {
  return /^(?:for\s+now|for\s+the\s+(?:time\s+being|moment)|at\s+the\s+moment|right\s+now|for\s+a\s+while)$/i.test(term.trim());
}

export function conditionAndFallback(texts: readonly string[]): { condition: string; fallback?: string } | null {
  let condition: string | undefined;
  let fallback: string | undefined;
  for (const text of texts) {
    const c = CONDITION_TEXT.exec(text);
    if (c && !condition) condition = c[1].trim();
    const f = c ? null : FALLBACK_TEXT.exec(text);
    if (f && !fallback) fallback = f[1].trim().replace(FALLBACK_VERB, "").replace(/\s+for\s+now$/i, "").trim();
  }
  if (!condition) return null;
  return fallback ? { condition, fallback } : { condition };
}

/**
 * A clause that only modifies its neighbour ("I guess", "If budget allows",
 * nothing but punctuation): checked together with it, never on its own.
 */
export function isModifierClause(text: string): boolean {
  const masked = maskIdioms(text).trim();
  return (
    !/[a-z0-9]/i.test(masked) ||
    BARE_HEDGE.test(masked) ||
    BARE_AFFIRM.test(masked) ||
    CONDITIONAL_START.test(masked) ||
    TIMING_START.test(masked) ||
    TOPIC_LEAD.test(masked)
  );
}

export interface ClauseSignals {
  strongNegative: boolean;
  weakNegative: boolean;
  tentative: boolean;
  /** "if/once/after/when/unless" in the clause, or an adjacent clause opening with one. */
  conditional: boolean;
  /** The condition is a milestone such as "once the site launches". */
  milestoneTrigger: boolean;
  /**
   * The tentative words found, as written, with offsets into the sentence: the
   * item's own clause first, then a neighbouring clause that is only a hedge.
   */
  hedges: Hedge[];
  /** "I don't know", "no idea", "not sure about…": the client hasn't decided (offsets into the sentence). */
  unknown: Hedge[];
  /** "You can suggest…", "up to you": the client asks for a recommendation (offsets into the sentence). */
  delegated: Hedge[];
}

export interface Hedge extends Span {
  text: string;
}

/** Runs the detectors on the item's clause (and an attached condition clause). */
export function detectSignals(sentence: string, clause: ClauseMatch): ClauseSignals {
  const idiomsMasked = maskIdioms(sentence);
  const found = (re: RegExp): Hedge[] =>
    [...idiomsMasked.slice(clause.start, clause.end).matchAll(new RegExp(re.source, "gi"))].map((m) => {
      const start = clause.start + m.index;
      const end = start + m[0].length;
      return { start, end, text: sentence.slice(start, end) };
    });
  const unknown = found(UNKNOWN);
  const delegated = found(DELEGATION);
  // "I don't know" is not "don't want"; "not sure about" is not a bare hedge; "you could suggest" is not "could".
  const masked = blank(blank(idiomsMasked, UNKNOWN), DELEGATION);
  const own = masked.slice(clause.start, clause.end);

  // "If budget allows, add a blog": the condition sits in the neighbouring clause.
  const spans = clauseSpans(sentence);
  const neighbours = clause.first === -1 ? [] : [spans[clause.first - 1], spans[clause.last + 1]];
  const present = neighbours.filter((s): s is Span => s !== undefined);
  const neighbourText = present.map((s) => masked.slice(s.start, s.end));
  const attached = neighbourText.filter((text) => CONDITIONAL_START.test(text));
  const timing = neighbourText.filter((text) => TIMING_START.test(text));
  const tentative = new RegExp(TENTATIVE.source, "gi");
  const hedgesIn = (s: Span): Hedge[] =>
    [...masked.slice(s.start, s.end).matchAll(tentative)].map((m) => {
      const start = s.start + m.index;
      const end = start + m[0].length;
      return { start, end, text: sentence.slice(start, end) };
    });
  const hedges = [
    ...hedgesIn(clause),
    ...present.filter((s) => BARE_HEDGE.test(masked.slice(s.start, s.end))).flatMap(hedgesIn),
  ];

  const conditionText = [own, ...attached, ...timing].join(" ");
  return {
    strongNegative: STRONG_NEGATIVE.some((re) => re.test(own)),
    weakNegative: WEAK_NEGATIVE.test(own),
    tentative: hedges.length > 0,
    conditional: CONDITIONAL.test(own) || attached.length > 0,
    milestoneTrigger: MILESTONE.test(conditionText),
    hedges,
    unknown,
    delegated,
  };
}

/**
 * Asked of the freelancer, not of the site: "Share some sample designs", "Can you send me a quote?",
 * "Please show us a few examples", "sample designs bhej do". Never a requirement or an answer.
 */
const ASK_YOU =
  /^\s*(?:(?:hi|hello|hey)\b[,!]?\s*)?(?:(?:also|and|so|ok(?:ay)?)\b,?\s*)?(?:(?:could|can|would|will)\s+you\s+(?:please\s+)?|please\s+(?:could\s+you\s+)?|kindly\s+)?(?:share|send|show|email|e-mail|forward|mail)\b(?!\s+(?:buttons?|icons?)\b)/i;
const ASK_YOU_HINDI = /\b(?:bhej|dikha)\s*(?:o|do|dena|dijiye|iye)\b/i;
/** "Can you show the prices on the menu page": the site shows it, so it is a requirement. */
const FOR_THE_SITE = /\b(?:on|in|to)\s+(?:the|our|my)\s+(?:web\s*)?(?:site|pages?|homepage|home\s+page|menu\s+page|footer|header)\b|\b(?:customers?|visitors?|users?)\b/i;

export function asksYou(text: string): boolean {
  return (ASK_YOU.test(text) || ASK_YOU_HINDI.test(text)) && !FOR_THE_SITE.test(text);
}
