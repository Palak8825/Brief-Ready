/**
 * Conversational filler: greetings, thanks, apologies, pleasantries. A whole
 * sentence of it carries no requirement, so it is neither "Sentences with no
 * requirement" nor "Not matched to an open question". Pure.
 *
 * Every pattern must match the WHOLE sentence: "Thanks, and we also need a
 * blog" is not filler, and short real decisions ("No blog.", "No online
 * payments") never match.
 */

const END = String.raw`[\s!.,:;)\-–—]*$`;
/** Words after a greeting, thanks or sign-off (captured): checked by `isAddressee`. */
const NAME = String.raw`(,?(?:\s+[\w'’.-]+){0,2})`;

/** "Priya", "Mr. Shah", "there", "all", "team": an addressee, not the start of a request ("we need"). */
function isAddressee(words: string | undefined): boolean {
  return (words ?? "")
    .replace(/,/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => /^[A-Z]/.test(w) || /^(?:there|all|team|everyone|folks|guys|again)$/i.test(w));
}

const FILLER: readonly RegExp[] = [
  // Greetings: "Hi!", "Hello Priya,", "Dear team", "Good morning".
  new RegExp(String.raw`^(?:hi|hello|hey|hiya|greetings|dear|good\s+(?:morning|afternoon|evening|day))${NAME}${END}`, "i"),
  // Thanks: "Thanks!", "Thank you so much for your help.", "Many thanks", "Cheers".
  new RegExp(
    String.raw`^(?:many\s+|big\s+)?(?:thanks|thank\s+you|thx|cheers|much\s+appreciated|appreciate\s+it)(?:\s+(?:so|very)\s+much|\s+a\s+lot|\s+again|\s+in\s+advance)?(?:\s+for\s+[\w\s'’]{1,40})?${NAME}${END}`,
    "i",
  ),
  // Apologies: "Sorry for the late reply.", "Apologies for the delay".
  new RegExp(String.raw`^(?:so\s+)?(?:sorry|apologies|my\s+apologies)(?:\s+(?:for|about)\s+[\w\s'’]{1,40})?${END}`, "i"),
  // "Hope you're well.", "I hope this helps", "Hope all is well".
  new RegExp(
    String.raw`^(?:i\s+|we\s+)?hope\s+(?:you(?:'re|’re|\s+are)\s+(?:well|doing\s+well|good|fine)|this\s+(?:helps|finds\s+you\s+well)|all\s+is\s+well|that\s+helps)${END}`,
    "i",
  ),
  // "Looking forward to working with you.", "We're looking forward to it!"
  new RegExp(String.raw`^(?:(?:i|we)(?:'m|’m|'re|’re|\s+am|\s+are)\s+)?looking\s+forward(?:\s+to\s+[\w\s'’]{1,40})?${END}`, "i"),
  // "Let me know if you need anything else." (but not "Let me know the price").
  new RegExp(
    String.raw`^(?:please\s+)?let\s+(?:me|us)\s+know(?:\s+(?:if|what|when|how)\s+[\w\s'’?]{1,50})?${END}`,
    "i",
  ),
  // "That's great!", "Sounds good.", "Perfect.", "Okay."
  new RegExp(
    String.raw`^(?:(?:that(?:'s|’s|\s+is)|this\s+is|sounds|all|it\s+all\s+sounds)\s+)?(?:really\s+|very\s+|so\s+)?(?:great|good|perfect|fine|wonderful|awesome|lovely|brilliant|ok|okay|nice)${END}`,
    "i",
  ),
  // Context about the conversation itself: "I saw the first design.", "We got your email.", "I've reviewed the draft."
  new RegExp(
    String.raw`^(?:i|we)(?:'ve|’ve|\s+have)?\s+(?:just\s+)?(?:saw|seen|looked\s+at|checked|got|received|reviewed|read|gone\s+through|went\s+through)\s+(?:the|your)\s+(?:first\s+|new\s+|latest\s+|updated\s+|second\s+)?(?:design|designs|draft|drafts|mockups?|version|proposal|email|message|quote|brief|questions?)${END}`,
    "i",
  ),
  // Sign-offs: "Best regards, Meera", "Kind regards", "Best", "Warm wishes".
  new RegExp(String.raw`^(?:best|kind|warm|warmest)?\s*(?:regards|wishes|best)${NAME}${END}`, "i"),
];

/** True when the whole sentence is a greeting, thanks, apology or other pleasantry. */
export function isFiller(sentence: string): boolean {
  const text = sentence.trim();
  if (text.length === 0) return false;
  return FILLER.some((re) => {
    const m = re.exec(text);
    // Patterns with a name slot capture it as group 1; the rest have no groups.
    return m !== null && (m.length < 2 || isAddressee(m[1]));
  });
}
