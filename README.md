# BriefReady

An AI-assisted project briefing tool that turns vague client requests into structured, evidence-linked requirements, flags missing decisions, and helps freelancers create clearer project briefs.

Built for the CodeUnited India 2026 hackathon (Round 2).

## How it works

**AI proposes, code decides.**

1. The request is split into numbered sentences (`S1`, `S2`, …) by a deterministic splitter that keeps character offsets ([src/lib/sentences.ts](src/lib/sentences.ts)).
2. Google Gemini receives the numbered sentences and returns requirement *candidates* as structured JSON. Each candidate has a label, decision, modality, sentence id and an exact quote. The model never assigns a status.
3. The response is validated with Zod ([src/lib/schema.ts](src/lib/schema.ts)). If it is invalid, the server retries once, then fails cleanly. Separately, a busy (503), quota (429) or timed-out call is retried once after 1–1.5s, if the retry still fits in the time budget (55s for the whole analysis).
4. TypeScript checks every quote against the cited sentence ([src/lib/verifyQuote.ts](src/lib/verifyQuote.ts)). Only whitespace and curly/straight quotes are normalised; there is no fuzzy matching. A candidate whose quote isn't an exact substring of its sentence is rejected and shown separately.
5. The Evidence Lock ([src/lib/status.ts](src/lib/status.ts)) expands each quote to its clause ([src/lib/clause.ts](src/lib/clause.ts)) and assigns Confirmed / Unclear / OutOfScope from the wording: negation, tentative or conditional words, vague terms and concrete dates. The model's modality can only lower a status.
6. The decision checklist ([src/lib/checklist.ts](src/lib/checklist.ts)) marks each website decision Settled, Unclear, Missing or "Not needed yet" (dormant), and computes two scores. **Addressed** counts the decisions the client mentioned at all; **Settled** counts those stated clearly enough to build from. Any sentence that produced nothing is listed under "Sentences with no requirement", so nothing disappears silently.
7. Client questions ([src/lib/questions.ts](src/lib/questions.ts)) come from fixed templates, one per unresolved decision, ranked High → Low. There is no extra AI call. See [How questions are chosen](#how-questions-are-chosen).
8. The editable brief ([src/lib/brief-doc.ts](src/lib/brief-doc.ts)) is rebuilt from the analysis plus your edits, so every line keeps its source. Edited client lines are tagged "edited", and your own lines "Added by you". Your own lines never count as Confirmed. The draft autosaves to localStorage ([src/lib/draft.ts](src/lib/draft.ts)).
9. Corrections ("actually", "instead", "scratch that", …): a later item that disagrees with an earlier one on the same decision marks the earlier one Superseded. Superseded items are not counted.
10. AI review ([src/lib/review.ts](src/lib/review.ts)): a second Gemini call checks each Confirmed item against the client's words. It can only lower a status: "doubtful" → Unclear. It gets one retry on a 503, 429 or timeout, inside its 25s cap. If extraction needed its invalid-output retry, too little time is left, or the review still fails, Confirmed items become Unclear "not reviewed".
11. Client-reply matching ([src/lib/reply.ts](src/lib/reply.ts), [src/lib/reply-match.ts](src/lib/reply-match.ts)): paste the client's answer and one Gemini call proposes which open questions it answers, with an exact quote from the reply. Code then decides what can be offered:
    - The reply is split into sentences `R1`, `R2`, … The numbering continues across replies.
    - Every quote must be an exact substring of the reply sentence it cites, with the same normalisation as the request. A paraphrased, missing, empty or misplaced quote, or a match to a question that isn't open, is listed under "Couldn't verify" and can't be accepted.
    - Each clause of the quote is checked on its own ("We already bought sweetcrumbs.in" | "I don't know anything about hosting"), so a "don't" in one clause never lowers the other. "I don't know", "no idea" and "not sure about…" mean undecided (Partial), never a refusal; "you can suggest", "up to you" and similar ask for a recommendation (Partial), never a go-ahead. A bare "when", "once" or "after" is timing, not a condition.
    - The quote goes through the same Evidence Lock checks as the request: negation, tentative, conditional and vague wording, and concrete dates. The model's Clear / Partial / Ambiguous can only be lowered. For example, "maybe next month" becomes Partial, "ASAP again" becomes Ambiguous, and "15 January" stays Clear with its date parsed.
    - Nothing is applied until you act on each proposal.
      - Accept on a Clear answer settles the decision. Its evidence is tagged "From client reply · R2", and the earlier unclear statements stay in the trace, marked clarified.
      - Accept on a Partial answer keeps the decision Unclear, adds the reply as evidence, and adds a narrower follow-up question.
      - An Ambiguous answer can only "Keep question open".
      - Reject changes nothing, and a rejected proposal can never be applied later.
    - If the decision already has a Confirmed or Out-of-scope item that the answer disagrees with (wanted vs ruled out, a different date, pickup vs delivery), code shows both quotes. You must choose "Use the reply", which supersedes the earlier item the same way corrections do, or "Keep the original".
    - Answered questions move to an Answered list and leave the client message. Questions the reply doesn't address stay open, unchanged. Reply sentences that match no open question are listed, so nothing is dropped. Addressed and Settled are recomputed.

Status (Milestone 2F-UX): paste a request and click Analyze. The Review tab shows a "What happens next" step bar, the source, "What the client said, sorted" with a status legend, and the ranked client questions; the top 5 go into "Copy client message" by default. The Brief tab is the editable document. "Match client reply" on the Review tab (or from the Brief tab) matches the client's answer as described above. Your work, including matched replies and your decisions on them, autosaves in this browser; "New request" clears it.

## How questions are chosen

Questions come only from the decision checklist, never from loose sentences:

- **Open checklist decisions.** A decision this kind of site needs that the client never mentioned (Missing) gets its template question, e.g. "Which pages should the site have?".
- **Unclear items.** One question per decision, picked from what made it unclear: a vague word ("What date does \"ASAP\" mean for you?"), tentative wording, a condition, "not a priority", "I don't know" ("Would you like me to recommend an option for …?") or a request for a recommendation ("For hosting, I'd recommend ___. Shall I go ahead and set it up?").
- **Conflicts and corrections.** Two statements that disagree get "Which should we go with?"; a correction gets a gentle "Just to confirm".
- **Partial answers in a reply.** Accepting a Partial answer adds a narrower follow-up about the part still open, e.g. "For payment on collection, should customers pay by cash, card/UPI, or both?".

Sentences that produced no requirement are listed under "Sentences with no requirement" for you to check. They never become questions. Greetings, thanks, apologies and other pleasantries ("Hi!", "Thanks so much!", "Let me know if you need anything") are not listed at all; short real decisions such as "No blog." always are.

At most 5 questions are ticked for "Copy client message" by default: the highest ranked, then a follow-up when its answered question frees a slot. You can tick, untick, edit, remove or add questions freely.

## First visit

- **Example flow.** "Try an example" fills in a real bakery request ([src/lib/example.ts](src/lib/example.ts)). After analysis, the Client reply box offers "Try a sample reply", so you can see the whole loop (questions → reply → accept → final brief) without writing anything.
- **Step bar.** "What happens next" shows four steps: review what the client said, send questions, paste their reply, copy the final brief. The current step comes from what you have done (edited, copied the message, matched a reply, opened the Brief tab). Clicking a step scrolls to its section. On wider screens the bar stays at the top while you scroll.
- **Guided tour.** After the first analysis a small toast offers "New here? Take a 30-second tour". The tour has six steps: the client's message, exact words, the statuses, Addressed and Settled, client questions, and client reply. Steps whose element isn't on the page are skipped. Esc closes it, focus moves into each popover, and animation is off when the system asks for reduced motion. Your choice is remembered in this browser; "How it works" in the header replays the tour at any time. Two one-time hints appear later: on the first proposed update ("Accept or reject each update…") and the first time you open the Brief tab.
- **Plain labels.** A legend explains Confirmed, Unclear, Missing and Out of scope, and the (i) next to each score says what it counts.

## Libraries used

- [Next.js](https://nextjs.org/) (MIT), React (MIT), Tailwind CSS (MIT)
- [@google/genai](https://www.npmjs.com/package/@google/genai) (Apache-2.0): Gemini API client, server only
- [Zod](https://zod.dev/) (MIT): validation of model output and request bodies
- [chrono-node](https://github.com/wanasit/chrono) (MIT): parsing concrete dates, server only
- [driver.js](https://driverjs.com/) (MIT): the guided tour and one-time hints
- [Vitest](https://vitest.dev/) (MIT): tests

## Run locally

Requires Node.js 20.9 or later.

```bash
npm install
cp .env.example .env.local   # then put your Gemini API key in .env.local
npm run dev                  # http://localhost:3000
npm test                     # unit tests (Vitest)
npm run build                # production build
```

## Environment variables

| Name | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | yes | Google AI Studio API key. Used only on the server, in [src/app/api/analyze/route.ts](src/app/api/analyze/route.ts) and [src/app/api/match-reply/route.ts](src/app/api/match-reply/route.ts). |
| `GEMINI_MODEL` | no | Gemini model id. Defaults to `gemini-3.5-flash-lite`. |
| `REVIEW_ENABLED` | no | `false` switches off the AI review call. Defaults to on. When off, statuses come from code alone. |

`.env.local` is git-ignored. On Vercel, set both under Project → Settings → Environment Variables.

## API

`POST /api/analyze` with body `{ "text": "..." }` (20–4000 characters).

The response is `{ sentences, project[], items[], checklist[], coverage: { num, den }, resolution: { num, den }, vagueTerms[], notUsed[], questions[], meta: { model, ms, reviewMs, reviewStatus, retries, reviewRetries, cached? } }`. `reviewStatus` is one of `done`, `skipped_no_items`, `skipped_retry`, `failed` or `disabled`. Each question is `{ id, kind, priority, text, decision, itemIds[], sentenceId? }`. Each item is `{ id, label, decision, modality, status, reasons[], sentenceId, quote, clause, offsets, clauseOffsets, parsedDate?, conflictsWith?, derivedFrom?, fulfilment?, supersededBy?, correctionMarker?, supersedes? }`, with offsets into the original request. Fulfilment (pickup or delivery) is an attribute of online ordering items, not a checklist row. Errors return `{ "error": "..." }` with status 400, 429, 500, 502, 503 or 504.

`POST /api/match-reply` takes the body `{ "reply": "...", "questions": [{ id, decision, text, state, evidence: [{ sentenceId, quote, status }] }], "firstSentence": 1 }`.
- `reply`: 2–4000 characters.
- `questions`: 1–60 open questions, built by the browser with `matchContext`.
- `firstSentence`: the number of the reply's first sentence, so ids continue across replies.

It makes one model call, plus one retry on a 503, 429 or timeout if it fits in 27s.

**Result cache.** Both routes keep results in memory (LRU, 100 entries, 24h) so a repeated request, such as the example, returns at once and costs no quota. The key is a SHA-256 of the exact text, the model, `PROMPT_VERSION` ([src/lib/prompt-version.ts](src/lib/prompt-version.ts)), the review setting and today's date (relative dates like "next month" depend on it); for a match it also includes a hash of the open questions and the first sentence number. Identical requests in flight at the same time share one model call. Results with a failed or skipped review are not cached. A cached response has `meta.cached: true`, and the timing line shows "cached". The cache lives in one server instance's memory, so on Vercel it is per instance and is lost on a cold start. A test fingerprints every prompt and schema, and fails until `PROMPT_VERSION` is bumped when they change.

The response is `{ sentences, proposals[], unverified[], unanswered[], meta: { model, ms, retries, cached? } }`. Offsets are into the reply. Matches on the same question are grouped into one proposal; when it has more than one clause or answers a decision in parts (domain and hosting), it carries `passages[]`, each with its own quote, status and `part`, and `innerConflict` lists passages that contradict each other. Errors use the same mapping as `/api/analyze`.

## Privacy

Request and reply text is sent to Google Gemini (free tier), and Google may use it to improve its products. Don't paste confidential details.

## AI assistance disclosure

- The project was scaffolded with `create-next-app` (Next.js, TypeScript, Tailwind, ESLint, App Router, `src/` directory).
- Claude Code (Anthropic) was used to write code, tests and documentation in this repository, under the developer's direction and review.
- At runtime the app uses Google Gemini to extract requirement candidates. Verification and all decisions are made by deterministic TypeScript code.
