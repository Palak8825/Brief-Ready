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
- **Default model: `gemini-3.5-flash-lite`** (set in `src/lib/gemini.ts`; the `GEMINI_MODEL` env var still overrides it).
  - Checked on 2026-12-20 at https://aistudio.google.com/docs/models/gemini-3.5-flash-lite. That page lists model code `gemini-3.5-flash-lite` as Stable, and its capabilities table marks "Structured outputs" as supported. The old URLs https://ai.google.dev/gemini-api/docs/models and https://ai.google.dev/gemini-api/docs/structured-output now redirect to https://aistudio.google.com/docs/models and https://aistudio.google.com/docs/structured-output. The structured-output page has no per-model support list.
  - Reason, from latency measured during build: `gemini-3.8-flash` took 55–74s for a 2-sentence prompt (with or without thinking), well over the 25s timeout. `gemini-3.7-flash` returned 503 "high demand". `gemini-3.5-flash-lite` answered the full bakery example in about 1.9s with correct results (blog → tentative, online payments → excluded).
- Retry policy: one retry only when the model output fails JSON or Zod validation. 429, 503, timeouts and other API errors are not retried. They map to a user-safe error, and the UI's Retry button handles them. The 25s timeout applies per attempt.
- Next 16 enables Cache Components, which rejects the `runtime` route-segment export. It was removed, since Node.js is the default.

**Next (Milestone 2)**
- Statuses (Confirmed / Unclear / Missing) decided in code, a slot checklist and clarifying questions.
