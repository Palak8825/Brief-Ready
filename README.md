# BriefReady

An AI-assisted project briefing tool that turns vague client requests into structured, evidence-linked requirements, flags missing decisions, and helps freelancers create clearer project briefs.

Built for the CodeUnited India 2026 hackathon (Round 2).

## How it works

**AI proposes, code decides.**

1. The request is split into numbered sentences (`S1`, `S2`, …) by a deterministic splitter that keeps character offsets ([src/lib/sentences.ts](src/lib/sentences.ts)).
2. Google Gemini receives the numbered sentences and returns requirement *candidates* as structured JSON. Each candidate has a label, decision, modality, sentence id and an exact quote. The model never assigns a status.
3. The response is validated with Zod ([src/lib/schema.ts](src/lib/schema.ts)). If it is invalid, the server retries once, then fails cleanly.
4. TypeScript checks every quote against the cited sentence ([src/lib/verifyQuote.ts](src/lib/verifyQuote.ts)). Only whitespace and curly/straight quotes are normalised; there is no fuzzy matching. A candidate whose quote isn't an exact substring of its sentence is rejected and shown separately.
5. The Evidence Lock ([src/lib/status.ts](src/lib/status.ts)) expands each quote to its clause ([src/lib/clause.ts](src/lib/clause.ts)) and assigns Confirmed / Unclear / OutOfScope from the wording: negation, tentative or conditional words, vague terms and concrete dates. The model's modality can only lower a status.
6. The decision checklist ([src/lib/checklist.ts](src/lib/checklist.ts)) marks each website decision Settled, Unclear, Missing or Dormant, and computes coverage and resolution. Any sentence that produced nothing is listed as "Not used in the brief", so nothing disappears silently.
7. Client questions ([src/lib/questions.ts](src/lib/questions.ts)) come from fixed templates, one per unresolved decision, ranked High → Low. There is no extra AI call.
8. The editable brief ([src/lib/brief-doc.ts](src/lib/brief-doc.ts)) is rebuilt from the analysis plus your edits, so every line keeps its source. Edited client lines are tagged "edited", and your own lines "Added by you". Your own lines never count as Confirmed. The draft autosaves to localStorage ([src/lib/draft.ts](src/lib/draft.ts)).
9. Corrections ("actually", "instead", "scratch that", …): a later item that disagrees with an earlier one on the same decision marks the earlier one Superseded. Superseded items are not counted.
10. AI review ([src/lib/review.ts](src/lib/review.ts)): a second Gemini call checks each Confirmed item against the client's words. It can only lower a status: "doubtful" → Unclear. If extraction needed its retry, or the review fails, Confirmed items become Unclear "not reviewed". There are never more than 2 model calls per analysis.

Status (Milestone 2C): paste a request and click Analyze. You get an editable brief and ranked client questions; the top 5 questions are included in "Copy client message" by default. Below that, "How this was decided" shows the evidence and the checklist. A Source panel beside them highlights the exact client words behind any line, question or item. Your work autosaves; "Start over" clears it. Visual design comes in a later milestone.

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
| `GEMINI_API_KEY` | yes | Google AI Studio API key. Used only on the server, in [src/app/api/analyze/route.ts](src/app/api/analyze/route.ts). |
| `GEMINI_MODEL` | no | Gemini model id. Defaults to `gemini-3.5-flash-lite`. |
| `REVIEW_ENABLED` | no | `false` switches off the AI review call. Defaults to on. When off, statuses come from code alone. |

`.env.local` is git-ignored. On Vercel, set both under Project → Settings → Environment Variables.

## API

`POST /api/analyze` with body `{ "text": "..." }` (20–4000 characters).

The response is `{ sentences, project[], items[], checklist[], coverage: { num, den }, resolution: { num, den }, vagueTerms[], notUsed[], questions[], meta: { model, ms, reviewMs, reviewStatus } }`. `reviewStatus` is one of `done`, `skipped_no_items`, `skipped_retry`, `failed` or `disabled`. Each question is `{ id, kind, priority, text, decision, itemIds[], sentenceId? }`. Each item is `{ id, label, decision, modality, status, reasons[], sentenceId, quote, clause, offsets, clauseOffsets, parsedDate?, conflictsWith?, derivedFrom?, fulfilment?, supersededBy?, correctionMarker?, supersedes? }`, with offsets into the original request. Fulfilment (pickup or delivery) is an attribute of online ordering items, not a checklist row. Errors return `{ "error": "..." }` with status 400, 429, 500, 502, 503 or 504.

## Privacy

Request text is sent to Google Gemini (free tier), and Google may use it to improve its products. Don't paste confidential details.

## AI assistance disclosure

- The project was scaffolded with `create-next-app` (Next.js, TypeScript, Tailwind, ESLint, App Router, `src/` directory).
- Claude Code (Anthropic) was used to write code, tests and documentation in this repository, under the developer's direction and review.
- At runtime the app uses Google Gemini to extract requirement candidates. Verification and all decisions are made by deterministic TypeScript code.
