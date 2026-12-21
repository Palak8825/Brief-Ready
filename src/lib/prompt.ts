import { isFreelancerLine, type Sentence } from "./sentences";

export const SYSTEM_INSTRUCTION = `You extract website project requirements from a client's informal message.
The message is given as numbered sentences (S1, S2, ...).
Rules:
- Extract atomic requirements: one idea per candidate.
- Extract every sentence that asks for, changes or rules out something, even if a later sentence contradicts it. Never merge or skip contradictory statements.
- "quote" must be copied verbatim from the cited sentence: an exact substring, same spelling and case. Do not paraphrase.
- Keep each quote within one clause: do not let it run across a comma, semicolon or "but" into another statement.
- "sentenceId" is the id of the sentence the quote comes from.
- "decision" is the website decision the candidate belongs to:
  project: the whole-project statement itself (e.g. "We need a website for our bakery"). Not a feature.
  online_ordering: customers ordering products online. Table reservations, bookings, appointments and registration or enrolment are other features (decision other), never online_ordering. When the same phrase says how orders are fulfilled ("order cakes online for pickup"), keep it as ONE online_ordering candidate; do not split out the fulfilment.
  order_handling: how orders reach the business or are handled: "Customers should call us to place orders" (by phone), "orders on WhatsApp", notifications. This is not online_ordering.
  payment: how customers pay (online payments, card, cash).
  fulfilment: pickup or delivery of customer orders, when stated on its own. "Delivery" of the website or project itself is launch_date, not fulfilment.
  delivery_area: where delivery is offered.
  pages: site pages or sections (menu, about, contact, gallery).
  visual_style: look, feel and branding.
  launch_date: when the site must be live.
  content_owner: who supplies or maintains text and photos.
  domain_hosting: domain name, hosting, email.
  done_criteria: what "finished" or accepted means.
  blog, analytics: as named.
  other: anything else.
- Newsletters, email lists, social media, loyalty programs and app integrations are decision \`other\`, never \`pages\`. \`pages\` is only for site pages/sections (home, menu, about, contact, gallery…).
- When a sentence excludes something AND states an alternative, extract both as separate candidates, each quoting only its own clause.
  Example: "We don't want online payments, we'll take cash at the counter" gives
  {label "Online payments", decision payment, modality excluded, quote "We don't want online payments"} and
  {label "Cash payment at the counter", decision payment, modality required, quote "we'll take cash at the counter"}.
- modality: "maybe", "later", "might" -> tentative; "don't want", "no X" -> excluded; "not a priority" -> weak_negative; "if", "unless", "only when", "depends on" -> conditional ("when", "once", "after" that only say when something happens, as in "pay when they collect", are not conditions); "would like", "nice to have" -> preferred; otherwise required.
- timing (optional): "later" when the client postpones the item ("can come later", "next year", "phase 2"); "client_will_provide" when the client says they will confirm or send the answer themselves ("I'll confirm after discussing with my partner"); "now" otherwise. Omit it when unsure.
- When the client names the items of a list after an approximate count ("around 5 pages. Home, About, Menu, Gallery and Contact"), extract each named item as its own candidate. Approximation words ("around", "about", "initially") qualify only the number.
- When the client is choosing between options ("deciding between Razorpay and Cashfree"), extract one candidate quoting that clause, modality tentative.
- List vague, unmeasurable words (e.g. "modern", "ASAP", "nice", "simple") in vagueTerms with their sentence id.
- Never invent requirements that are not in the text. If there are none, return empty arrays.`;

/** Leads the sentences only when a chat has freelancer lines, so a plain message's prompt is unchanged. */
export const FREELANCER_NOTE =
  "This is a chat. Sentences marked [freelancer, context] are the web developer's own words, shown only so the client's answers make sense. " +
  "Never cite them, quote them or extract requirements from them; requirements come only from the client's sentences.";

/** "S6 [freelancer, context]: …" for the freelancer's chat lines; every other sentence as before. */
export function formatSentences(sentences: readonly Sentence[]): string {
  const lines = sentences.map((s) => (isFreelancerLine(s) ? `${s.id} [freelancer, context]: ${s.text}` : `${s.id}: ${s.text}`));
  return (sentences.some(isFreelancerLine) ? [FREELANCER_NOTE, ...lines] : lines).join("\n");
}
