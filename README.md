# BriefReady

An AI-assisted project briefing tool that turns vague client requests into structured, evidence-linked requirements, flags missing decisions, and helps freelancers create clearer project briefs.

Built for the CodeUnited India 2026 hackathon (Round 2).

## How it works

**AI proposes, code decides.**

1. The request is split into numbered sentences (`S1`, `S2`, …) by a deterministic splitter that keeps character offsets ([src/lib/sentences.ts](src/lib/sentences.ts)).
2. Google Gemini receives the numbered sentences and returns requirement *candidates* as structured JSON. Each candidate has a label, slot, modality, sentence id and an exact quote. The model never assigns a status.
3. The response is validated with Zod ([src/lib/schema.ts](src/lib/schema.ts)). If it is invalid, the server retries once, then fails cleanly.
4. TypeScript checks every quote against the cited sentence ([src/lib/verifyQuote.ts](src/lib/verifyQuote.ts)). Only whitespace and curly/straight quotes are normalised; there is no fuzzy matching. A candidate whose quote isn't an exact substring of its sentence is rejected and shown separately.

Milestone 1 status: paste a request, click Analyze, and see the verified candidates with their source quotes. Statuses (Confirmed / Unclear / Missing), the checklist, questions and editing come in later milestones.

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

`.env.local` is git-ignored. On Vercel, set both under Project → Settings → Environment Variables.

## API

`POST /api/analyze` with body `{ "text": "..." }` (20–4000 characters).

The response is `{ sentences, verified[], rejected[], vagueTerms[], meta: { model, ms } }`. Errors return `{ "error": "..." }` with status 400, 429, 500, 502, 503 or 504.

## Privacy

Request text is sent to Google Gemini (free tier), and Google may use it to improve its products. Don't paste confidential details.

## AI assistance disclosure

- The project was scaffolded with `create-next-app` (Next.js, TypeScript, Tailwind, ESLint, App Router, `src/` directory).
- Claude Code (Anthropic) was used to write code, tests and documentation in this repository, under the developer's direction and review.
- At runtime the app uses Google Gemini to extract requirement candidates. Verification and all decisions are made by deterministic TypeScript code.
