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
6. The decision checklist ([src/lib/checklist.ts](src/lib/checklist.ts)) marks each website decision Settled, Unclear, Missing or Dormant, and computes coverage and resolution. Any sentence that produced nothing is listed as "Not used in the brief", so nothing disappears silently.
7. Client questions ([src/lib/questions.ts](src/lib/questions.ts)) come from fixed templates, one per unresolved decision, ranked High → Low. There is no extra AI call.
8. The editable brief ([src/lib/brief-doc.ts](src/lib/brief-doc.ts)) is rebuilt from the analysis plus your edits, so every line keeps its source. Edited client lines are tagged "edited", and your own lines "Added by you". Your own lines never count as Confirmed. The draft autosaves to localStorage ([src/lib/draft.ts](src/lib/draft.ts)).
9. Corrections ("actually", "instead", "scratch that", …): a later item that disagrees with an earlier one on the same decision marks the earlier one Superseded. Superseded items are not counted.
10. AI review ([src/lib/review.ts](src/lib/review.ts)): a second Gemini call checks each Confirmed item against the client's words. It can only lower a status: "doubtful" → Unclear. It gets one retry on a 503, 429 or timeout, inside its 25s cap. If extraction needed its invalid-output retry, too little time is left, or the review still fails, Confirmed items become Unclear "not reviewed".
11. Client-reply matching ([src/lib/reply.ts](src/lib/reply.ts), [src/lib/reply-match.ts](src/lib/reply-match.ts)): paste the client's answer and one Gemini call proposes which open questions it answers, with an exact quote from the reply. Code then decides what can be offered:
    - The reply is split into sentences `R1`, `R2`, … The numbering continues across replies.
    - Every quote must be an exact substring of the reply sentence it cites, with the same normalisation as the request. A paraphrased, missing, empty or misplaced quote, or a match to a question that isn't open, is listed under "Couldn't verify" and can't be accepted.
    - The quote goes through the same Evidence Lock checks as the request: negation, tentative, conditional and vague wording, and concrete dates. The model's Clear / Partial / Ambiguous can only be lowered. For example, "maybe next month" becomes Partial, "ASAP again" becomes Ambiguous, and "15 January" stays Clear with its date parsed.
    - Nothing is applied until you act on each proposal.
      - Accept on a Clear answer settles the decision. Its evidence is tagged "From client reply · R2", and the earlier unclear statements stay in the trace, marked clarified.
      - Accept on a Partial answer keeps the decision Unclear, adds the reply as evidence, and adds a narrower follow-up question.
      - An Ambiguous answer can only "Keep question open".
      - Reject changes nothing, and a rejected proposal can never be applied later.
    - If the decision already has a Confirmed or Out-of-scope item that the answer disagrees with (wanted vs ruled out, a different date, pickup vs delivery), code shows both quotes. You must choose "Use the reply", which supersedes the earlier item the same way corrections do, or "Keep the original".
    - Answered questions move to an Answered list and leave the client message. Questions the reply doesn't address stay open, unchanged. Reply sentences that match no open question are listed, so nothing is dropped. Coverage and resolution are recomputed.

Status (Milestone 2E): paste a request and click Analyze. The Review tab shows the source, the requirement trace and the ranked client questions; the top 5 go into "Copy client message" by default. The Brief tab is the editable document. "Match client reply" on the Review tab (or from the Brief tab) matches the client's answer as described above. Your work, including matched replies and your decisions on them, autosaves in this browser; "New request" clears it.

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

The response is `{ sentences, project[], items[], checklist[], coverage: { num, den }, resolution: { num, den }, vagueTerms[], notUsed[], questions[], meta: { model, ms, reviewMs, reviewStatus, retries, reviewRetries } }`. `reviewStatus` is one of `done`, `skipped_no_items`, `skipped_retry`, `failed` or `disabled`. Each question is `{ id, kind, priority, text, decision, itemIds[], sentenceId? }`. Each item is `{ id, label, decision, modality, status, reasons[], sentenceId, quote, clause, offsets, clauseOffsets, parsedDate?, conflictsWith?, derivedFrom?, fulfilment?, supersededBy?, correctionMarker?, supersedes? }`, with offsets into the original request. Fulfilment (pickup or delivery) is an attribute of online ordering items, not a checklist row. Errors return `{ "error": "..." }` with status 400, 429, 500, 502, 503 or 504.

`POST /api/match-reply` takes the body `{ "reply": "...", "questions": [{ id, decision, text, state, evidence: [{ sentenceId, quote, status }] }], "firstSentence": 1 }`.
- `reply`: 2–4000 characters.
- `questions`: 1–60 open questions, built by the browser with `matchContext`.
- `firstSentence`: the number of the reply's first sentence, so ids continue across replies.

It makes one model call, plus one retry on a 503, 429 or timeout if it fits in 27s.

The response is `{ sentences, proposals[], unverified[], unanswered[], meta: { model, ms, retries } }`. Offsets are into the reply. Errors use the same mapping as `/api/analyze`.

## Privacy

Request and reply text is sent to Google Gemini (free tier), and Google may use it to improve its products. Don't paste confidential details.

## AI assistance disclosure

- The project was scaffolded with `create-next-app` (Next.js, TypeScript, Tailwind, ESLint, App Router, `src/` directory).
- Claude Code (Anthropic) was used to write code, tests and documentation in this repository, under the developer's direction and review.
- At runtime the app uses Google Gemini to extract requirement candidates. Verification and all decisions are made by deterministic TypeScript code.
