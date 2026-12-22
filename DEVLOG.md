# DEVLOG

## 2026-12-22: Fallback model for the transient retry

**Done**
- `GEMINI_FALLBACK_MODEL` (optional). The one retry after a 503, 429 or timeout in `callWithRetry` goes to this model, not the primary. This applies to `/api/analyze` (extraction and review), `/api/match-reply` and `/api/read-screenshot` (the image is sent again with the retry). It is ignored when unset, blank or equal to `GEMINI_MODEL`. The budget, backoff, `MIN_RETRY_MS` and per-attempt timeout are unchanged, as are the prompts, `PROMPT_VERSION`, cache keys, rate limits and the example fixture.
- `meta.model` names the model that answered: `gemini-3.1-flash-lite (fallback)`. When only the review fell back, it reads `gemini-3.5-flash-lite · review: gemini-3.1-flash-lite (fallback)`. The screenshot response has no meta.

**Choice: `gemini-3.1-flash-lite`**
- `ai.models.list()` with the project key (2026-12-22) returned 34 models. These were tried with a `responseSchema` text call and a `responseSchema` image call (`docs/screenshots/01-landing.jpg`):
  - `gemini-3.1-flash-lite`: valid JSON for both, 1.6s and 3.4s. It read the landing heading exactly. `modelVersion` was `gemini-3.1-flash-lite`.
  - `gemini-2.5-flash-lite` and `gemini-2.5-flash`: 404, "no longer available to new users".
  - `gemini-3.5-flash`: 503 "high demand", then a timeout at 25s.
- https://aistudio.google.com/docs/models/gemini-3.1-flash-lite (checked 2026-12-22) gives:
  - Status: Stable.
  - Capabilities: "Structured outputs" supported.
  - Inputs: "Text, Image, Video, Audio, and PDF".
  - Free tier (Standard): input and output "Free of charge".
- The rate-limits page gives no free-tier RPM/RPD table for either Flash-Lite model, and it says limits vary by model.

## 2026-12-21: Context-aware questions (uncertainty ≠ question)

**Root causes**
- Deferral had no concept of its own: "later", "eventually" and "baad mein" were tentative words, so "Maybe a blog later" or "WhatsApp updates can come later" got "Should X be part of this project, or later?". "abhi nahi" and "for now" plus a negation hit the strong-negative list (Out of scope, or "negation in clause").
- No promise cues: "I'll send the exact refund policy after discussing with my accountant" was read on the model's modality alone.
- The last fallback in `questionFor` echoed the quote: `Could you clarify: "<quote>"?` for any Unclear reason with no template ("model marked tentative, no supporting wording"). That is where the gateway and refund echoes came from. Questions are per checklist row, so the echo sat under whatever decision the model chose (the refund under Content owner).
- "deciding between X and Y" matched no detector, so it fell through to that echo. The payment branch also returned "How should customers pay?" for any Unclear payment row before any item-specific template.
- Approximation words weren't special. A count was never reconciled with an explicit list, and "Around 40 products initially" became a Confirmed "other" item.
- "haven't decided" wasn't in the unknown list. "abhi final nahi" read "nahi" as a negation, and a promise in the next sentence was never linked back.
- A hedged concrete date ("January 28th should work, I think") under a settled deadline asked nothing, or the generic "When do you need the site to go live?".
- The checklist counted every Unclear item as positive, so a deferred online ordering would have activated payment and order-handling questions.

**Done**
- `clause.ts`: `DEFERRAL` and `PROMISE` cue sets (English and Hinglish), weak sets that count only with the model's matching timing hint, bare-deferral neighbour clauses, `isBarePromise`, `undecidedOptions` and `approximateQuantity`. `UNKNOWN` gains "haven't decided", "not decided/finalised", "undecided", "still deciding", "yet to decide" and "final nahi". "pay/collect/talk later" is masked as timing.
- `status.ts`: parking happens in the item loop after `evaluate` (which reply matching shares, so reply behaviour is unchanged). Deferred replaces hedge or negation reasons and keeps uncovered vague ones; awaiting leads and keeps the rest; both are Unclear, never Out of scope. Then come option choices (`options: X | Y`, `item.options`), a bare-promise pass over the previous client sentence, and approximation folding into `notes`. Parked items never conflict with exclusions.
- `questions.ts`: parked items are never asked about or cited; a row open only through them asks nothing. New kinds `options` ("Which payment gateway would you like: Razorpay or Cashfree?", also asked per item when the row is settled) and `launch_lock_in` ("Shall I lock in 28 January?"). The echo fallback is gone: the decision's own template, or no question. Undecided online ordering asks whether it's wanted rather than offering a recommendation.
- `checklist.ts`: parked items don't activate ordering children. Brief doc: "Later / future phase", "Waiting on the client" and "Notes" sections (shown only when non-empty, in the Brief screen and Markdown). Review: a Notes group; parked items show under Unclear with "Deferred by client ('…')" or "Client will confirm ('…')". Reply match context labels parked decisions "Deferred by the client: …" / "Waiting on the client: …".
- Schema and prompt: optional `timing` (now | later | client_will_provide) on candidates, in both the Zod and Gemini schemas; three prompt rules (timing, named list after an approximate count, options). `PROMPT_VERSION` 2g-1 → 2h-1, fingerprint updated.

**Fixture (regenerated live with 2h-1)**
- Blog: `tentative wording: "maybe"` → `deferred: "later"`; its hedge underline now covers "later"; `coveredVague` gone. The question "Should blog be part of this project, or later?" is gone (7 → 6 questions).
- Reply match context: the blog moves from an open question (Q7) to "Deferred by the client: Blog" (D:blog); the other context entries shift up one place. The 6 reply proposals are identical.
- Run-to-run Gemini variation, unrelated to this change: project label "Bakery website" → "Website for bakery", its quote widened to "…bakery ASAP", item label "Online cake ordering for pickup" → "Order cakes online for pickup", and the model no longer lists "later" as a vague term.

**Checks**
- 758 tests (22 new), including the acceptance table on golden chat N and a bakery chat (continuing golden chat S), the no-echo and same-decision invariants, reply matching on a deferred item, timing-hint gating, "for now" and "pay later" edge cases, and the new Brief sections.
- Lint clean, typecheck clean, `next build` exit 0. Not checked in a browser.

## 2026-12-21: Speaker-aware input (two-sided chats)

**Root causes**
- The splitter had no idea who was speaking: every line of a pasted chat or screenshot was a client sentence. The prompt called the whole input "a client's informal message". `verifyQuote` only checked substrings, so a quote from the freelancer's own question or promise ("I'll host it on Vercel") could become a Confirmed requirement.
- Screenshot import wrote "Name: " into the text and never recorded bubble sides. In 1:1 chats, where no names show, the two speakers were indistinguishable. Only the first sentence of each message carried the name, and the pleasantry check (anchored at the start) missed "Priya: Thanks!".
- For short answers ("Both", "Yes"), meaning came only from the model's label: the Evidence Lock checks the quote's wording, never whether the label follows from it. A one-word quote with no hedge was Confirmed under a label the model inferred from the question.

**Done**
- `src/lib/speakers.ts`:
  - Name prefixes, with optional WhatsApp timestamps (iOS and Android exports).
  - Chat mode only when two names each start ≥2 lines, or "You"/"Me" starts one.
  - Continuation lines keep the speaker; after a blank line they become `unknown` (read as the client's).
  - Quote-marker lines (`> …`) are skipped.
  - Sentences get `speaker` and `message` (chat only), with the prefix outside the sentence and offsets exact.
  - Anything else goes through `splitSentences` unchanged: same objects, no new fields.
- Code guarantee: `verifyCandidates` rejects any candidate citing a freelancer sentence ("Your own line (context only)"). Their vague terms are dropped, and they're left out of "Sentences with no requirement".
- Prompt and review: `formatSentences` writes `S6 [freelancer, context]: …` after a one-line note, only when a chat has freelancer lines. A plain message's prompt is byte-identical (tested on the example). `PROMPT_VERSION` 2f-8 → 2g-1, and the note joins the prompt fingerprint.
- Short-answer guard (`guardShortAnswers` in status.ts, keyed on the quote):
  - An item quoting only an answer word, in a client message right after a freelancer question, becomes Unclear ("Short answer to your question (S6): couldn't confirm which option", `shortAnswer` set).
  - It gets its own "Just to confirm: <the freelancer's question, first letter lower-cased>" question. The decision's template ignores it, and the online-ordering "pick up … or both?" question isn't added on top.
  - Exception: a bare answer sentence followed in the same message by a sentence carrying the same decision is dropped, with no question (and isn't listed as unused).
- "Which one is you?": `chat: { names, you, auto }` on the response. One selector above the source panel, only for a chat without You/Me. Choosing re-runs `/api/analyze` with `you` (validated, and in the cache key) and resets edits and replies, with a confirm when there are any. Freelancer lines show muted and labelled "You" in the source panel.
- Screenshot import:
  - `side` (left/right/unknown) and `quoted` (the reply preview) per bubble. With no visible name, right → "You:" and left → "Client:".
  - Code drops the preview even if copied into the text, plus "Edited"/"(edited)", trailing read ticks and date-chip-only bubbles.
  - Output without the new fields reads as before.

**Decisions / limits**
- The fixture: regenerating it live with 2g-1 did not reproduce the committed output (labels like "Bakery website" → "Website for bakery"; sample-reply quotes widened to whole sentences). The example's extraction prompt is byte-identical, and the reply-match input (questions) was identical too, yet the match output also changed. So it's run-to-run variation in Gemini's output, not this change. The committed fixture keeps its reviewed content, with only `promptVersion` updated. The regenerated output also passes every test.
- Short answers are not resolved into options yet (Round 3): they stay Unclear and are asked again.
- Trailing timestamps inside a bubble are left to the model ("Meet at 10:30" is real text); code doesn't strip times.

**Checks**
- 736 tests (50 new):
  - chat thresholds, timestamped exports, You/Me, the selector path (analysis, API body, route validation, cache key, render);
  - non-chat regression (identical splits for the example, the sample reply and plain text; no `chat` field; unchanged body);
  - freelancer quotes Rejected; "I'll host it on Vercel" never Confirmed;
  - "Pickup or delivery?" → "Both" Unclear and asked once; "Only COD" Confirmed;
  - screenshot sides, previews, "Edited", ticks and date chips;
  - golden chats N and S.
- Lint clean, typecheck clean, `next build` exit 0. Not checked in a browser.

## 2026-12-21: Per-IP rate limit, CI

**Done**
- **Rate limit.** `src/lib/rate-limit.ts` keeps an in-memory sliding log per (route, IP). The IP is the first hop of `x-forwarded-for`, else "unknown". Limits, per 10 minutes: analyze 20, match-reply 30, read-screenshot 10. The check is the first thing each route does, before body parsing, the result cache and any Gemini call. Over the limit: 429 `{ error: "rate_limited", retryAfterSec }` with `Retry-After`. Refused requests aren't recorded, so a client that keeps retrying gets back in once the window slides. The map holds at most 5,000 (route, IP) pairs, dropping the least recently seen. Nothing is logged.
- **Message.** `src/lib/rate-limit-message.ts` (client-safe) turns the 429 into "Too many requests from this network. Try again in N minutes." (minutes rounded up, "1 minute" when singular) in the existing error banners for Analyze, Match client reply and screenshot import. The AI-quota 429 keeps its own wording.
- **CI.** `.github/workflows/ci.yml` runs on push and PR to main with Node 22: `npm ci`, lint, `tsc --noEmit`, `vitest run` and `next build`. No secrets, no `GEMINI_API_KEY`.

**Decisions / limits**
- Per server instance, so on serverless it is a soft guard; a shared store (KV) is the Round 3 fix. See README, Known limitations.
- The precomputed example and sample reply send no request, so they never count (already covered by the zero-fetch tests).

**Checks**
- 24 new tests: the limiter (under/over the limit, Retry-After, sliding window, refused hits not counted, per-key counts, eviction), `clientIp`, the banner message, and all three routes (429 with no Gemini client created, routes and IPs counted separately, open again after 10 minutes).
- Not run locally: this machine has no Node.js. CI is the first run.

## 2026-12-21: Example without Gemini, example header title

**Done**
- **Header title.** Root cause: the open-brief header always showed the model's project title (`projectName(doc)`), never the stored brief title. For the example brief (`example-bakery`) it now shows the stored title, "Example: Website for our bakery" (or the user's rename). Other briefs are unchanged.
- **Precomputed example.** `src/lib/example-fixture.json` holds the real pipeline's output for the exact example text (extraction, AI review, and the match of the sample reply). It was generated once by `scripts/generate-example-fixture.ts` and is keyed to `PROMPT_VERSION` "2f-8". `analyzeText`/`matchText` (`src/lib/api-client.ts`) use it before any fetch. The pipeline had already verified the evidence, and Accept/Reject is unchanged. The match is used only when the sample reply is the first reply and the questions are exactly the fixture's; an edited question or any other reply goes live. A stale fixture (another `PROMPT_VERSION`) falls back to the live call. The Model line reads "precomputed example (gemini-3.5-flash-lite)" with no timing.

**Decisions / limits**
- The fixture is date-bound: relative dates were resolved on 2026-12-21 (the sample reply's "15 January" is 2027-01-15). Regenerate it when that date has passed or `PROMPT_VERSION` changes.
- The fixture (~20 KB) now ships in the client bundle.

**Checks**
- 662 tests. They show zero fetch calls for the example and the sample reply, and a live call for other text, edited questions, a second reply and a stale version.
- Lint clean; build exit 0; client bundle still clean.
- Not checked in a browser.

## 2026-12-21: Fixes from the live check

**Done** (one commit each: dc63ff4, d3d29c4, fe44ebc, aa0858c, acedf00)
- **My briefs "New request" opened the last brief.** Root cause: with `cacheComponents` on, Next 16 keeps routes alive with React `<Activity>` instead of unmounting them ("Preserving UI state" in the Next docs). Going from My briefs to `/?new` revealed the kept-alive main page with its old state, so `?new` was never read. Open (`/?brief=<id>`) and Try the example (`/?example`) had the same bug, and /briefs could show a stale list. Fix: the main page is keyed on `useRouter().bfcacheId`, so every link starts it fresh while Back/Forward keep its state. `openingState()` gives `/?new` and `/?example` a blank box, like the header button. /briefs re-reads localStorage each time it is shown.
- **Status chip.** Once a reply has been matched, with nothing pending and questions still open, the chip reads "Follow-up questions to send". Before any reply it stays "Questions to send". The logic is unchanged. Tested on the bakery example with its sample reply.
- **Visual-style titles.** An accepted answer is titled "Visual style: <answer>" in Review, the Brief, Copy brief, .md and PDF. A chosen option uses its name; otherwise the answer is used with only the first letter lower-cased. Recommendation requests keep "Visual style: recommendation requested".
- **Landing steps.** 03 "Send the questions to the client."; new 05 "Copy the final brief · edit anything, then copy or download it."
- **Header title.** At 1000–1100px the title shrank to nothing. It now keeps at least 14ch, with an ellipsis and the full name on hover, and is hidden below 768px. Below 1280px "How it works" is icon-only (it keeps its accessible name), and tab padding and gaps are tighter.

**Decisions made during implementation**
- `bfcacheId` is what the docs call a last resort; they prefer resetting in an event handler. Here the click happens on another route (/briefs), so no handler on the main page sees it. Nothing is lost by remounting, because the open brief autosaves.
- Only the first letter of a style answer is lower-cased, so names stay as written ("Visual style: like the Apple website…").
- The header fit at 1000px is an estimate (≈ 780px of fixed parts in ≈ 940px), not a measurement.

**Checks**
- 649 tests in 34 files; lint clean; build exit 0; client bundle still clean.
- Not checked in a browser: the My briefs → New request / Open / Try the example round trips and Back after them, the header at 768–1280px, and the landing steps at 390.
- Known edge: deleting a brief on My briefs and pressing Back into it shows it again, but its changes are no longer saved.

## 2026-12-21: Round 2 v1 additions (screenshot import, Hinglish cues)

**Done** (55f5e1b, 67d2d20)
- **Import from screenshot (v1).** "Import from screenshot" on the request box: one PNG or JPG, at most 4 MB, checked in the browser and again on the server (including the real type from the file's first bytes). `/api/read-screenshot` sends the image inline to Gemini with the same server-only key and model, with an instruction to copy only the visible message text, in order, one message per line, prefixed by the sender when visible, with no interpretation, translation or correction. The response is structured output: `status` (chat, not_chat or unreadable) plus `messages`. The text fills the request box with "Text read from your screenshot. Check it before analysing." Nothing is analysed automatically: Analyze runs on the box text as for pasted text, so quotes are verified against the approved text. Errors: too large, not PNG/JPG, not one image, unreadable, not a chat, plus the usual model errors. Each attempt has a 25s timeout, with one retry on 503/429/timeout and one on invalid output.
- **Hinglish cue words (v1, Latin script).** Strong negatives: "nahi chahiye", "nahi", "bilkul nahi", "zaroorat nahi", and "mat" before a verb. Tentative: "shayad", "dekhte hain", "baad mein", "ho sakta hai", "socha hai". Same per-clause rules as the English cues, and the tentative reason quotes the word found.

**Decisions made during implementation**
- Model: `gemini-3.5-flash-lite` lists image input ("Inputs: Text, Image, Video, Audio, and PDF") and structured outputs on https://aistudio.google.com/docs/models/gemini-3.5-flash-lite (checked 2026-12-21). The page gives no image MIME list or inline size limit; PNG/JPG at most 4 MB stays under Vercel's 4.5 MB request limit.
- A chat longer than the 4000-character request box is cut at the last whole message, and the note says so, rather than refusing the image.
- Screenshot results are never cached and the analysis/match prompts are unchanged, so PROMPT_VERSION stays 2f-8.
- "mat" counts only before a verb ("mat dalo", "mat lena", "mat karo"). A bare "mat" is also English ("yoga mat"), which would have lowered real requirements. The spec's "format" test passes either way.
- "pata nahi" / "maloom nahi" ("I don't know") count as undecided, like "I don't know". Without this, "Hosting ka pata nahi" with the model saying excluded would have become Out of scope.
- "baad me" (without the n) is accepted as well as "baad mein", and "nahin" as well as "nahi".
- No Hinglish in the extraction prompt. If the model doesn't mark "Blog nahi chahiye" as excluded, code lowers it to Unclear ("negation in clause"), never to a wrong Out of scope.

**Checks**
- 643 tests in 34 files; lint clean; build exit 0; no chrono, Gemini SDK or screenshot instruction in the client chunks.
- Not checked live: no real screenshot was sent to Gemini (scripted model only), and no live Hinglish run. Not checked in a browser at 390 or 1440: the import button in the request box's button row (four buttons wrap), the file picker, the note and error boxes.

## 2026-12-21: My briefs (browser-only, no accounts by design)

Also in this round: a static brief preview on the landing page (65eaa19): three example rows with "Every item cites the client's exact words."

**Done** (one commit each: a66a223, dac97f4, 7175fb8, 4871268)
- **Storage v4.** localStorage holds a list of briefs ({id, title, createdAt, updatedAt, request, analysis, edits, replies, messageCopiedAt?, lastReplyAt?}), the open brief's id, and a request still being typed. The v3 (or v2) single draft migrates into the list: an analysed draft becomes the open brief, and an unanalysed request stays in the box. The old key is removed only after the new list is written. At most 20 briefs. A full or blocked storage shows a clear message.
- **Dashboard at /briefs.** Cards are sorted by last update. Each shows the title, created/updated dates, last reply, Addressed and Settled, and a status chip derived from state. Actions: Open, Duplicate, Rename (inline) and Delete (with confirm). Search appears from 6 briefs; the empty state has both buttons; the footer says "Saved only in this browser. Nothing is stored on a server." Links: "My briefs (n)" in the header, "Your briefs (n) →" on the landing page.
- **New request keeps the old brief.** Root cause of the data loss: it deleted the single draft, hence the confirm. It now starts a new brief and the confirm is gone. Delete on My briefs is the only destructive action.
- **Example title.** "Try an example" creates "Example: Website for our bakery". This was already done by the storage commit's default title; 4871268 adds the test.

**Decisions made during implementation**
- There is no separate `decisions` field: your Accept/Reject decisions are each proposal's state inside `replies`, and storing them twice could make the copies disagree.
- Status chip order: updates waiting → "N updates to review"; no open question → "Brief ready"; client message copied after the last reply → "Waiting for reply"; otherwise "Questions to send". This needed two timestamps (messageCopiedAt, lastReplyAt), which are saved with the brief.
- A brief is created when an analysis succeeds, not while typing, so the list never fills with empty briefs. The request being typed is still saved.
- Cap: the landing page names the brief untouched longest before an analysis replaces it, and Duplicate is disabled at 20, so duplicating never drops a brief. There is no modal: the warning shows as soon as you are at the cap.
- Each save re-reads the list and changes only its own brief, so a second tab's briefs are kept.
- The migrated draft gets a fixed id. Before the first successful write, every read migrates to the same brief, so autosave finds it. (A random id lost the first edits after an upgrade; caught before commit.)
- Open, New request and Try the example go through /?brief=<id>, /?new and /?example. The main page reads them once with `useSearchParams` (inside its Suspense boundary) and resets the address to "/".
- updatedAt changes only on a real change, so opening a brief doesn't move it to the top.

**Checks**
- 622 tests in 32 files; lint clean; build exit 0 (/briefs is a static route); no chrono in the client chunks.
- Not checked in a browser (no browser in this session), at 390 or 1440: the dashboard grid (two columns from md), the card actions and inline rename, the delete confirm, the search box, the header with "My briefs (n)", "How it works" and New request side by side at 390 (it wraps), the landing link and cap warning, and the round trips through /?brief, /?new and /?example (including Back after the address reset).

## 2026-12-21: Follow-up batch (three tabs, style question, launch intervals)

**Done** (one commit each: fc36628, cc34460, 3fac227 + fbc4fa8)
- **Three tabs, matching the step bar.** Review (steps 1–2) · Client reply (step 3) · Brief (step 4). The step bar shows on every tab, and its buttons switch tabs. The Client reply tab has the paste box and "Try a sample reply" at the top, then the proposals, with a compact Source panel (S and R sentences, highlight on click) beside them on desktop. On phones the panel is behind "Show the client's words (S and R)" and opens by itself when a source button is clicked. The tab label carries the pending count ("Client reply · 2"). After the last proposal: "All updates reviewed. Open the Brief tab →". Tours: the Review tour ends on "Next: the Client reply tab"; a new 3-step Client reply tour covers the paste box (and sample), Accept/Reject on a proposal, and what Conflict and Confirms cards mean. "How it works" runs the tour for the tab you are on.
- **Visual-style question as a short multiple choice** (wording only, no prompt change, no AI generation). "Which feel suits you best? 1) Clean and minimal 2) Warm and friendly 3) Bold and colourful 4) Not sure: I'll suggest 2–3 options for you to pick from. Any website you like also helps." A number or the option's words answer it (titled with the option, e.g. "Warm and friendly"). "4", "you suggest" or "you decide" are Partial, with the follow-up "I'll send 2–3 style options to choose from." When the client already used a vague style word, the question stays 'What does "modern" mean to you? …'.
- **Launch dates compared as intervals.** "We'd like to launch by the end of January." then "January 28th should work for launch." was a conflict card.
  - Root cause: chrono reads "end of January" as a single day (31 January), and code compared launch dates as single points, so 28 January "disagreed". "should work" was not a hedge, so the reply read as a firm Clear.
  - Fix: launch passages become {earliest, latest, kind}: deadline (by, no later than, end of), window (in, sometime in, mid June), point (an exact date), preference (ideally, prefer), hard limit (absolute latest, at the latest, hard deadline). Early = 1–10, mid = 11–20, late/end = 21–last, first week = 1–7, first/second half; "next month" and month names are read from the analysis date (in December, "January" is next year).
  - A date inside the earlier interval "refines" it: label "Launch: 28 Jan 2027", the card shows "Refines “…” S7", and accepting a clear one keeps the earlier item, marked "clarified by the client in R…". The model's "changes" is downgraded to "refines" when compatible, never upgraded. No overlap (28 Jan then 15 Feb, a date after an earlier deadline, a moved deadline) is still the conflict card. "Jan 28 is ideal, but Feb 5 is the absolute latest" is one item: "Launch: target 28 Jan 2027 · latest 5 Feb 2027". "soon" and "ASAP" are unchanged (Unclear).
  - "should work / should be fine / should be OK" is tentative: Partial, 'Tentative ("should work")', follow-up "Shall I lock in 28 January as the launch date?". Plain "should" is not ("Customers should be able to order" stays Confirmed). On a dated launch, soft agreement does not reopen the decision.

**Decisions made during implementation**
- A whole month ("sometime in January", "next month") is still "no concrete date" (Unclear), as before, but keeps its interval, so "January 28" refines it. A deadline or part of a month ("by mid June", "mid June") counts as a date, which is what lets "mid June" + "June 25" be a conflict.
- Two different deadlines ("by 15 January", then "by 1 February") are a conflict, not an agreement, although one interval contains the other.
- Accepting a tentative refinement ("should work") leaves the earlier deadline settled and adds the lock-in question to the client questions.
- chrono stays imported only by `status.ts`. Imported through a separate module it ended up in the client bundle (found by the build check; fixed in fbc4fa8). `launch.ts` receives the date parser as an argument, and the client side uses the chrono-free `launch-range.ts`.

**Checks**
- 591 tests in 31 files; lint clean; build exit 0; no chrono in the client chunks.
- Not checked in a browser (no browser in this session), at 390 or 1440: the tab layout and Source panel beside the proposals, the phone toggle, the header tabs fitting at 390 with the badge, the Client reply tour and its floating steps, and the new Refines card.

## 2026-12-20: Final UX pass (Review layout, tours, export)

No changes to analysis or matching logic, except item 11 (sources on open lines).

**Done** (one commit each)
- **Layout.** Review reads top to bottom: step bar, summary, 01 Source / 02 Sorted / 03 Questions, then the client reply section at full width. Step 3 still scrolls to it.
- **Review tour.** Top down: scores ("Addressed = decisions the client mentioned. Settled = decisions clear enough to build."), source, the whole first Confirmed card (the popover sits beside it, never over the quote), legend, questions including Copy client message, client reply.
- **Tab-aware "How it works".** The Brief tab gets a 3-step Brief tour: Confirmed deliverables, To be confirmed, then the client message and Copy brief. Copy brief moved into a "The brief" card under the client message so one step covers both.
- **Decluttered Review.** Each Confirmed card's check line is behind a "Why?" toggle. "Not needed yet", "Sentences with no requirement" and "Corrected by the client" are folded, with a count; a fold opens by itself when a source button points into it. Accepted, rejected and kept proposals sit in one folded "Reviewed (n)" list; only pending ones (and this reply's Confirms cards) stay as full cards. Text that repeated the legend is gone; "Confirmed means … not yet signed off" is now the Confirmed legend's (i) tooltip. The model/timing line is a small footer, last on the page.
- **Brief export.** "Paste into email, Google Docs or Notion." under Copy brief, and a toast "Brief copied. Paste it anywhere." Download PDF opens the print dialog with a print stylesheet that shows the brief alone. Download .md saves the copied Markdown as `<project>-brief.md`. The header reads "From the client's message and N client repl(y/ies)" once an update is accepted.
- **Sources.** An accepted Partial answer on an open decision cited both the request and the reply ("Launch date … (S1, R1)"). It now cites the reply only, with a muted "replaces S1", on screen and in the copied/downloaded brief.
- **Small fixes.** The one-time hints have real titles, because driver.js otherwise has the placeholder "Popover Title". A real space in "Agrees with “…”". The landing page lists "04 Match their reply". "Try an example" fills and runs; "Try a sample reply" already only filled.

**Decisions made during implementation**
- Download PDF uses the browser's print dialog ("Save as PDF"), so no PDF library was added. While printing, the page title is "<project> brief", which most browsers suggest as the file name.
- "Reviewed (n)" collects handled proposals from every reply, which replaces the old "Earlier replies" fold. Proposals from earlier replies that are still pending stay as full cards.
- The Confirmed legend tooltip opens to the right, so it stays on screen at 390px.

**Checks**
- 525 tests in 29 files; lint and build clean.
- Not checked in a browser: there was no browser in this session, so nothing was looked at at 390 or 1440. Untested by eye or by click: tour popover placement (including "never over the quote"), the toast, the print preview and the PDF it saves, the .md download, the folds opening when a source is clicked, and "Try an example" running straight away. The render tests cover markup, order, classes and wording only.

## 2026-12-20: Live-run fixes (F1/F2/F5/F6 on Vercel)

The three earlier small fixes (constraints in the client's words, the fulfilment question, Out-of-scope parents hiding "Not needed yet" children) were already done and skipped.

**Done** (one commit each, b9b752c…d95058a)
- **"Not answered in this reply"** lists only open client questions, by their text. It never shows decision ids, dormant decisions, Out-of-scope items or "NEW". The request schema keeps the settled/dormant/NEW flags, and the NEW tag reads "ADDED BY THE CLIENT".
- **New-requirement titles** use the model's label when it is readable, never "Something else". The fallback is a short phrase from the first quote ("Reserve tables online").
- **Conditional new features (F6).** When the model splits the condition and the fallback into two groups, code merges them into one Partial proposal showing "Condition: …" and "Fallback: …" in the client's words. The payment trigger shows inside it as "Also activates: Payment (UPI)". "for now" and "for the time being" are timing words, not vague terms.
- **"Agrees with"** lists only existing items whose own quote shares content words with the reply passage.
- **Plain wording.** "By part (checked in code)" is gone, "Not in the brief yet: X" reads "New for the brief: X", and a "later" proposal never shows "AI check: may disagree".
- **F1 elaborations.** "We could publish articles about our projects every month" joins the blog's later group when the model links it to the same decision or it names the item ("blog"). Otherwise it stays Not matched.

**Checks**
- 508 tests in 28 files; lint and build clean.

## 2026-12-20: Round 2 final logic batch (decisions, questions, reply kinds)

**Already done in the 2E fixes, skipped:** A1 uncertainty is not refusal, A2 delegation is not authorisation, A3 timing words are not conditions, C1 no questions from unused sentences, D3 grouping, combined status and sub-parts, and the default cap of 5 ticked questions.

**Done** (one commit each)
- **B1/B2.** Core decisions are pages, visual style, launch date, content owner and domain/hosting. Done criteria counts only when the client raises it.
- **B3.** Conditional decisions stay hidden until triggered. "Not needed yet" shows only when the parent is mentioned.
- **B4.** Payment is triggered by any money taken online (fees, deposits, bookings, purchases).
- **B5.** "Customers should call us to place orders" settles order handling (by phone).
- **B6.** A restated exclusion is a note ("Restated in S3"), never a second Out-of-scope item. Titles never show ids or lowercase decision names.
- **C2.** "I saw the first design"-style context is filler.
- **C3.** A partial answer asks for the missing part. A domain-only answer is Partial ("Hosting not mentioned yet").
- **C4.** The order-handling question asks how the client is notified once online ordering is confirmed, otherwise whether the site takes orders at all. It never asks about staffing.
- **C5.** Questions are recomputed from the updated brief after Accept; the separate follow-up patching is gone.
- **A4.** "Only if Y … If Y isn't possible, we'll Z" is one Partial proposal showing "Condition: Y · Fallback: Z". The follow-up is "Shall I build X? If not, I'll keep Z."
- **D1.** The match model sees settled, dormant and not-yet-in-brief decisions and a NEW entry, as well as the open questions.
- **D2.** Kinds: answers, confirms, changes, refines, later, none. Code decides changes and confirms itself. An accepted "later" adds "Possible later (R…)" and keeps the version-1 status.
- **D4.** "Actually … too/also" adds an option; "instead" still corrects.
- **D5.** Reservations, appointments and registration are never online ordering (prompt and code).
- **D6.** Accepted reply items cite only R… sources, plus a muted "replaces S4".
- **D7 (amendment).** New kind "reopens": a reply that reconsiders a settled or ruled-out decision is one proposal (Earlier decision · Reconsidering · Constraint · Client wants to discuss), never Clear. Accept makes the decision Unclear without reversing it, keeps the constraint and adds a follow-up. A restatement followed by a qualification is no longer a confirms card. F11 is a fixture test.
- **E.** [src/lib/fixtures.test.ts](src/lib/fixtures.test.ts) runs F1–F10 and the bakery sample reply end to end with scripted model output.

**Decisions made during implementation**
- Condition, fallback and "possible later" are stored as reason codes, so they show on the proposal card, on the brief item and in the follow-up without a schema change.
- A NEW requirement groups by the label the model gives it. A refinement is always its own group, and a restatement is never merged into a change.
- A domain/hosting answer is lowered for a missing part only when another part is settled. "Not sure about hosting" alone is just Partial.
- Praise of the existing design ("It's nice") is not a vague requirement word. "It would be nice if they could …" is a wish, not a hedge or a condition.
- A bare "Yes" only agrees with the clause next to it.
- PROMPT_VERSION went 2f-4 → 2f-8: the match prompt gained targets, then kinds, then "reopens", and the extraction prompt gained D5.
- D7 changed one earlier behaviour: "Maybe we'll take cash." on settled payment used to be dropped as unmatched; it now reopens the decision (pending until Accept).
- The F11 follow-up wording is specific to customer accounts reconsidered for order tracking. Other reopened decisions get "Earlier you said “…”, and now “…”. Should we keep it as it was, or change it?"
- Constraints always show the client's own words with their R source; nothing is rewritten.

**Fixtures that do not fully match the spec**
- F5: the optional follow-up "What should the reservation form ask for (date, time, party size, phone)?" is not generated. Code does not invent form fields.
- F6: the condition reads "students can pay the registration fee through UPI" (the client's words, not shortened to "UPI"). The follow-up ends "If not, I'll keep manual registration." rather than "…an enquiry form for manual registration": the enquiry form is not in the client's words.
- F8: the summary reads "Domain: already bought (R1) · Hosting: recommendation requested (R1, R2)", with sources, rather than "Domain bought · Hosting: recommendation requested".
- All fixtures use scripted model output. Whether Gemini returns the expected kinds, labels and groups is not tested here; it needs the live run.

**Checks**
- 494 tests in 27 files; lint and build clean.

## 2026-12-20: Milestone 2F-UX, a self-explaining site for first-time visitors

No changes to analysis or matching logic.

**Done**
- **Plain labels (item 4).** "Requirement trace" → "What the client said, sorted", with an always-visible status legend. Scores read "Addressed · decisions the client mentioned" and "Settled · decisions clear enough to build", and their tooltips say what N of D means. "Dormant" → "Not needed yet"; "Not used in the brief" → "Sentences with no requirement" (also in the copied markdown).
- **Empty and next-step states (item 5).** The reply card explains itself before any reply. Once every update is handled it says "All updates reviewed." with a button to the Brief tab. The Brief tab has a one-line intro. The 429 message reads "Free AI quota reached for this minute. Try again in about a minute."
- **Step bar (item 1).** "What happens next" ([src/lib/steps.ts](src/lib/steps.ts), [src/components/StepBar.tsx](src/components/StepBar.tsx)): four steps, the active one derived from what the user has done. Clicking scrolls to the section. It is sticky from 768px up and static on phones.
- **Example flow and cache (item 2).** "Try an example" plus "Try a sample reply" run the full loop. In-memory LRU result cache on both routes (100 entries, 24h) with `PROMPT_VERSION` in the key and shared in-flight requests. Analyze and Match ignore double clicks while a request is running.
- **Guided tour (item 3).** driver.js 1.14 (MIT, no runtime dependencies). The content is pure and tested ([src/lib/tour.ts](src/lib/tour.ts)), with a thin adapter ([src/components/tour.ts](src/components/tour.ts)). There is a toast after the first analysis, a "How it works" replay in the header, six steps on `data-tour` anchors, and two one-time hints.

**Decisions made during implementation**
- The cache key uses the exact text, not whitespace-normalised text, because item offsets index into it. Today's date is in the key because relative dates resolve against it. Degraded results (review failed or skipped for time) are not cached. The cache is per server instance.
- A test fingerprints all prompts and schemas (sha256), so a prompt change fails until `PROMPT_VERSION` is bumped.
- Step 2 becomes active once the user edits anything in the brief or questions; "message copied" and "brief opened" are session-only and are not saved in the draft.
- The tour stores its choice in localStorage. If storage is unavailable the toast is not shown, so it can never nag on every visit.

**Checks**
- 357 tests in 25 files; lint and build clean.
- Real headless Edge against the dev server at 390×844 and 1440×900: no horizontal overflow on landing, review, after the tour, proposals or brief. Every tour popover stayed inside the viewport with focus inside. "How it works" replays and Esc closes. The sample reply matched, and both hints showed once. The step bar was sticky at 1440 and static at 390, and a repeated example showed "cached".
- Not checked: real touch devices, screen readers, and browsers other than Edge/Chromium. At 1440 the questions column is taller than the screen, so on tour step 5 the sticky step bar covers the top edge of the highlight; the popover stays fully visible.

## 2026-12-20: Milestone 2E, client-reply matching v1

**Done**
- Polish: each question's Edit and Remove sit inline as "Edit · Remove". The Confirmed checks line says "Fulfilment: pickup", via `fulfilmentLabel` in copy.ts.
- **Matching.** `POST /api/match-reply` makes one Gemini call with structured output and Zod validation, and no retry. The reply is split into R1…Rn.
  - The model sees every open question that has a decision, including unticked and removed ones. Each question goes with the client's earlier words, and with the wording the client saw if the freelancer edited it.
  - Code verifies each quote with the existing `verifyQuote`, then runs the existing `evaluate`/`detectSignals` on its clause. The model's Clear/Partial/Ambiguous can only be lowered: vague wording or negation → Ambiguous; tentative, conditional, weak negative or no concrete date → Partial.
- **State and application.** `ReplyState` is saved in draft v3; v2 drafts migrate on load.
  - `withReplies` layers accepted answers on top of the unchanged analysis, as `BriefItem`s with `fromReply`. It recomputes the checklist and ratios with `buildChecklist`.
  - Question ids are kept, and answered questions get `answeredIn`. A Partial answer appends a follow-up question with `defaultIncluded`. So existing edits and the ticked questions stay as they were.
  - Contradictions are detected in code, reusing `disagree` from 2C. "Use the reply" reuses the Superseded shape.
- **UI.**
  - Review has a "Client reply" panel with proposal cards (Before → After), conflict choices, and lists for "Not answered", "Not matched to an open question" and "Couldn't verify".
  - Source has a "Client reply" block. Reply offsets sit after the request's, so the two highlights never collide.
  - Questions has an Answered list. The Brief marks clarified lines, and the copied brief adds "(clarified in reply)" while keeping the original S sources.

**Decisions made during implementation**
- Hedges count as tentative: "I guess", "I think", "I suppose", "probably" and "not sure" (moved from weak negative). A clause that is only a hedge ("Something modern, I guess") hedges the clause next to it. This applies to the request and to replies, as they share the detector.
- The tentative reason quotes the words actually found (`tentative wording: "not sure"` → Tentative ("not sure")), never a fixed word. Items keep the words' offsets, so the Source panel underlines a hedge in the neighbouring clause too. Results saved before this show "Tentative wording".
- The Client reply card shows the paste box straight away (3 rows) with "Match client reply" below it, disabled until there is text. There is no Cancel step. "Match client reply" on the Brief tab now jumps to the box and focuses it.
- When one decision has several vague words from different items, its single question names them all: 'You said "modern" and "minimal". What do these mean to you? Are there sites you like?' (launch date likewise). The question keeps every item's source.
- Reason de-dup: a vague word inside a hedge already listed for the item ("guess" in Tentative ("I guess"), "later" beside Tentative ("maybe") in "Maybe a blog later") is not listed again. It is kept as `coveredVague`, so the status, a reply's Ambiguous and the question wording are unchanged.
- Cards for settled decisions show "ALREADY SETTLED" instead of the internal id `D:payment`.
- One automatic retry on Gemini 503, 429 or timeout, for the extraction, review and match calls. It waits 1–1.5s (backoff plus jitter) and only runs when at least 5s of the budget is left: 55s for the whole analysis, 25s for the review (retry included), 27s for a match. 4xx errors and 500s are not retried. When the retry also fails, the user still sees "AI service is busy" with Retry. Retries show in the timing line, e.g. "AI review: done (1900 ms, 1 retry)". This replaces the earlier no-retry policy for transient errors.
- A Clear accepted answer marks the earlier Unclear statements on that decision as "clarified by the client in R…". Without this, "No blog please" could not settle a decision that also had "Maybe a blog later". Those statements keep their quote and S id and stay in the trace.
- Reply sentences that match no open question are listed. In a live run, "Actually we do want online payments" was not offered as a proposal because payment was already settled, so it would otherwise have vanished.
- Settled decisions are sent too (as `D:<decision>`, marked SETTLED, with their evidence). An answer about one is checked in code: if it disagrees with the earlier evidence it becomes a conflict card (Use the reply / Keep the original); if it restates it, a "Confirms existing decision" card with no action; otherwise it is dropped and its sentence listed as not matched. Nothing is applied until the freelancer chooses.
- "after all" is masked like "no later than", so "We do want online payments after all" is no longer read as a condition.
- The minimum reply length is 2 characters, not 20, because "15 January." is a complete answer. The maximum (4000) and the error mapping are the same as for /api/analyze.

**Findings (local dev server, live gemini-3.5-flash-lite, bakery questions)**
- "We'd like to launch on 15 January. Orders should come to our email and Maria will handle them. Our cat is called Biscuit. For the look, something modern I guess.", 2 runs:
  - Launch date: Clear, 2027-01-15.
  - Order handling: Clear.
  - Visual style: Ambiguous, because of "modern". The model said Partial in one run, and code lowered it.
  - The cat sentence was not matched.
  - Calls took 1.2–1.5s.
- Pages and content owner were both Clear (1 run; the other run got a Gemini 503, shown as "AI service is busy").
- "Actually we do want online payments … No blog please.": "No blog please" → Blog, Clear. The model flagged a contradiction, but code found no Confirmed or Out-of-scope blog item, so the card shows only the AI note.

**Limitations**
- User-added questions and "Could you clarify" questions about unused sentences have no decision, so they are not matched.
- A settled decision that also has an open question is matched only through that question.
- Accept and reject are final; there is no undo.
- Earlier replies' proposals are under a collapsed "Earlier replies" list. There is no reply timeline yet.
- The UI was checked with render tests only. It has not been clicked through in a browser.

## 2026-12-20: Milestone 2D, approved UI design

**Done**
- The UI follows design/01-input.html, 02-review.html and 03-brief.html: input screen, Review (source, requirement trace, client questions) and Brief (editable document plus a ready-to-copy client message). Fonts are Manrope, Inter and IBM Plex Mono via next/font. Colours are Tailwind theme tokens in globals.css.
- `copy.ts` maps decision names and reason codes to plain English. A test scans the lib source for reason strings and fails if one has no label. Render smoke tests (`screens.test.ts`) fail if an internal code reaches the screen or the copied brief.
- The correction confirm question is now Low, so it is unticked by default.
- The prompt says newsletters, email lists, social media, loyalty programs and app integrations are `other`, never `pages`.

**Findings (local dev server, live gemini-3.5-flash-lite)**
- Yoga input, 3 runs after the newsletter hint: the newsletter was labelled `other` 3/3 times (OutOfScope, Settled "Not wanted"), and the pages question was there every time. Before the hint it was `pages` in 2 of 6 runs. Server time was 2.8–3.9s, with the review included.
- Contrast: #6B7471 on the page background is 4.38:1, so text there uses #5F6866 (5.22:1). The reference's #6B7471 is kept for dashed borders and for text on white.

## 2026-12-20: Milestone 2C, AI review, corrections, source highlighting, question cap

**Done**
- Question cap: each question has an "include in client message" checkbox. The top 5 by rank are included by default, and so are questions you add. The draft key is now `briefready:draft:v2`.
- Corrections v1: a later item from a sentence with "actually", "instead", "scratch that", "on second thought", "change of plan" or "rather" supersedes an earlier item on the same decision that it disagrees with. Disagree means positive vs excluded, a different date, different fulfilment, or "instead". The earlier item gets `{ supersededBy, correctionMarker }`, the later one `supersedes`. This replaces the conflict for that pair, adds the row note "Corrected in S3 (“Actually…”)" and a Medium "Just to confirm" question.
- AI review: one batched call over the Confirmed items, downgrade-only, with no retry. An extraction retry or a review failure gives "not reviewed", and a notice in the UI. `REVIEW_ENABLED=false` switches it off.
- Source panel: brief lines, questions and evidence items have a source button that highlights the exact quote in the original text. Missing and Added-by-you lines say "No client sentence supports this".

**Findings (local dev server, live gemini-3.5-flash-lite)**
- Latency with the review on, bakery, 3 runs: 5.4s, 6.1s and 4.8s on the server, of which the review took 2.4s, 3.0s and 2.6s. The review downgraded nothing, and coverage and resolution stayed 5/10 and 2/10.
- "Our competitor offers online payments. We need a menu page.", 3 runs: once, online payments was extracted and the review marked it doubtful ("Mentioned as competitor feature, not requested for this project."), so it became Unclear. Twice it was not extracted, and S1 went to "Not used in the brief". The menu page was Confirmed all 3 times.

## 2026-12-20: Milestone 2B, live-test fixes, client questions, editable brief

**Fixes from the live yoga-studio test** (each has a regression test using the live model output as a fixture)
- F1: sentences with no verified item and no vague term are listed as "Not used in the brief", each with a Low "Could you clarify" question. The prompt now asks for every statement, including contradicted ones. On the same input, S2 "Add online payments." was dropped live before the change and extracted in 2 of 2 runs after it.
- F2: a vague term lowers an item only when it is inside that item's quote. Vague words in the project statement (modern, simple, clean, professional → visual_style; ASAP, soon, quickly → launch_date) that no other item quotes become their own Unclear items. Yoga: launch_date is now Confirmed (2027-01-15), and visual_style is Unclear ("simple").
- F3: conflicts need a positive request (required, preferred or conditional, with no negation) against an OutOfScope item. Weak negatives no longer conflict.
- F4: a fulfilment item with no online_ordering item is filed as "other". The prompt says delivery of the website itself is launch_date.

**Added**
- `questions.ts`: template questions, at most one per unresolved decision. They are ranked by priority, then template order, then checklist order. Bakery: 8 questions.
- `brief-doc.ts`: the brief is rebuilt from (analysis, edits). Edit, toggle, hide/restore, add, delete; questions can be edited, removed and added. Copy produces markdown, and a client message.
- `draft.ts`: versioned localStorage autosave (`briefready:draft:v1`), every call in try/catch.
- UI: the brief, then client questions, then "How this was decided". The app renders only in the browser via `use(browser())` inside `<Suspense>`, as the Next 16 docs recommend for localStorage, so restoring is a lazy `useState` initializer and not a setState in an effect.

## 2026-12-20: Milestone 2A, Evidence Lock statuses and decision checklist

**Done**
- `slot` is replaced by `decision` (15 values, including `project`). The prompt asks for quotes that stay within one clause, for both an exclusion and its stated alternative, and for fulfilment stated with ordering to stay folded into the `online_ordering` item.
- `clause.ts`: expands quotes to their clause (`;`, `,`, ` but `), masks idioms such as "no later than", and runs the wording detectors.
- `status.ts`: code assigns statuses with rules a–h, flags conflicts, and parses concrete dates with `chrono-node`. Vague terms in the project statement become their own Unclear items.
- `checklist.ts`: decision states plus coverage and resolution. `brief.ts` runs the whole pipeline without calling the model.
- The API and UI show the project, items grouped by status, the checklist, and coverage and resolution. 98 unit tests.

**Findings**
- **Fulfilment is folded into online_ordering** (decided after review). It is an attribute of ordering items (`fulfilment: ["pickup"]`) and appears as a note on the online_ordering row ("Fulfilment settled: pickup."), not as a row. Delivery still activates delivery_area. A separate `fulfilment` item from the model counts as online_ordering evidence. The enum value stays, so the model schema is unchanged.
- Bakery example: 10 decisions active, coverage 5/10, resolution 2/10, matching the deck. Before the fold it was 11, 6/11 and 3/11.
- Decisions the prompt left open:
  - **Conditions:** a condition in the neighbouring clause ("If budget allows, add a blog") counts as conditional.
  - **Conflicts:** two items conflict when at least half of the excluded clause's content words appear in the positive item.
  - **A model flag with no supporting wording** (e.g. "excluded" with no negation in the clause) gives Unclear, never Confirmed or OutOfScope.
  - **Child decisions:** a mention activates order_handling or payment even without online ordering. Without ordering or a mention, they are Dormant.
- **An exclusion with no alternative** (decided after review): for the optional decisions blog, analytics and other, an exclusion alone means Settled, with the note "Not wanted", and counts towards resolution. For core decisions such as payment or pages, it stays Unclear ("Excluded, but no alternative stated.").

## 2026-12-20 12:41 IST: Milestone 1, extraction with verified quotes

**Goal:** paste a request, click Analyze, and see requirement candidates, each with its exact source quote verified in code.

**Done**
- Scaffolded with `create-next-app` (Next.js 16.5, TypeScript strict, Tailwind 4, ESLint, App Router, `src/`). Added `zod`, `@google/genai`, `vitest`. Bumped `@types/node` to ^24 (needed for Vitest 5's peer range).
- `sentences.ts`: a deterministic splitter on `. ! ?` and newlines, with offsets. It skips abbreviations (e.g., i.e., etc., Mr., Dr., …), decimals and URLs, and keeps closing quotes with their sentence.
- `schema.ts`: a Zod schema plus the matching Gemini `responseSchema`. The model returns no status.
- `verifyQuote.ts`: exact substring check within the cited sentence. It normalises only whitespace and curly/straight quotes, and maps the match back to offsets in the original request.
- `POST /api/analyze`: validates input, sends numbered sentences, calls Gemini with structured output at temperature 0 and a 25s timeout, retries once on invalid output, verifies quotes and keeps only vague terms that really occur in their sentence. User-safe error messages cover missing key, 429, 503 and timeout.
- A plain UI with the example, loading state, error with Retry, results, a rejected list, vague terms, model and timing.
- 37 unit tests: splitter, schema, quote verification, orchestrator retry and error mapping, route validation.

**Findings**
- **Default model: `gemini-3.5-flash-lite`** (set in `src/lib/gemini.ts`; the `GEMINI_MODEL` env var still overrides it).
  - Checked on 2026-12-20 at https://aistudio.google.com/docs/models/gemini-3.5-flash-lite. That page lists model code `gemini-3.5-flash-lite` as Stable, and its capabilities table marks "Structured outputs" as supported. The old URLs https://ai.google.dev/gemini-api/docs/models and https://ai.google.dev/gemini-api/docs/structured-output now redirect to https://aistudio.google.com/docs/models and https://aistudio.google.com/docs/structured-output. The structured-output page has no per-model support list.
  - Reason, from latency measured during build: `gemini-3.8-flash` took 55–74s for a 2-sentence prompt (with or without thinking), well over the 25s timeout. `gemini-3.7-flash` returned 503 "high demand". `gemini-3.5-flash-lite` answered the full bakery example in about 1.9s with correct results (blog → tentative, online payments → excluded).
- Retry policy: one retry only when the model output fails JSON or Zod validation. 429, 503, timeouts and other API errors are not retried. They map to a user-safe error, and the UI's Retry button handles them. The 25s timeout applies per attempt.
- Next 16 enables Cache Components, which rejects the `runtime` route-segment export. It was removed, since Node.js is the default.

**Next (Milestone 2)**
- Statuses (Confirmed / Unclear / Missing) decided in code, a slot checklist and clarifying questions.
