# DEVLOG

## 2026-12-20 12:41 IST: Milestone 1, extraction with verified quotes

**Goal:** paste a request, click Analyze, and see requirement candidates, each with its exact source quote verified in code.

**Done**
- Scaffolded with `create-next-app` (Next.js 16.5, TypeScript strict, Tailwind 4, ESLint, App Router, `src/`). Added `zod`, `@google/genai`, `vitest`. Bumped `@types/node` to ^24 (needed for Vitest 5's peer range).
- `sentences.ts`: a deterministic splitter on `. ! ?` and newlines, with offsets. It skips abbreviations (e.g., i.e., etc., Mr., Dr., …), decimals and URLs, and keeps closing quotes with their sentence.
- `schema.ts`: a Zod schema plus the matching Gemini `responseSchema`. The model returns no status.
- `verifyQuote.ts`: exact substring check within the cited sentence. It normalises only whitespace and curly/straight quotes, and maps the match back to offsets in the original request.
- `POST /api/analyze`: validates input, sends numbered sentences, calls Gemini with structured output at temperature 0 and a 25s timeout, retries once on invalid output, verifies quotes and keeps only vague terms that really occur in their sentence. User-safe error messages cover missing key, 429, 503 and timeout.
- A plain UI with the example, loading state, error with Retry, results, a rejected list, vague terms, model and timing.
- 31 unit tests: splitter, schema, quote verification, orchestrator retry and error mapping, route validation.

**Findings**
- The default model id `gemini-3.8-flash` was checked against Google's models page and against the models this key can list.
- At build time, `gemini-3.8-flash` was very slow (55–74s for a 2-sentence prompt, with or without thinking), so it exceeds the 25s timeout. `gemini-3.7-flash` returned 503 "high demand". `gemini-3.5-flash-lite` answered the full example in about 1.9s with correct results (blog → tentative, online payments → excluded). Use `GEMINI_MODEL` to switch models without a code change.
- Next 16 enables Cache Components, which rejects the `runtime` route-segment export. It was removed, since Node.js is the default.

**Next (Milestone 2)**
- Statuses (Confirmed / Unclear / Missing) decided in code, a slot checklist and clarifying questions.
