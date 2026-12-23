# BriefReady: how it works (technical reference)

The full rules behind every status, question and reply update. For an overview, see the [README](../README.md).

Built for the CodeUnited India 2026 hackathon (Round 2).

## How it works

**AI proposes, code decides.**

1. The request is split into numbered sentences (`S1`, `S2`, …) by a deterministic splitter that keeps character offsets ([src/lib/sentences.ts](../src/lib/sentences.ts)).
2. Google Gemini receives the numbered sentences and returns requirement *candidates* as structured JSON. Each candidate has a label, decision, modality, sentence id and an exact quote. The model never assigns a status.
3. The response is validated with Zod ([src/lib/schema.ts](../src/lib/schema.ts)). If it is invalid, the server retries once, then fails cleanly. Separately, a busy (503), quota (429) or timed-out call is retried once after 1–1.5s, if the retry still fits in the time budget (55s for the whole analysis).
4. TypeScript checks every quote against the cited sentence ([src/lib/verifyQuote.ts](../src/lib/verifyQuote.ts)). Only whitespace and curly/straight quotes are normalised; there is no fuzzy matching. A candidate whose quote isn't an exact substring of its sentence is rejected and shown separately.
5. The Evidence Lock ([src/lib/status.ts](../src/lib/status.ts)) expands each quote to its clause ([src/lib/clause.ts](../src/lib/clause.ts)) and assigns Confirmed / Unclear / OutOfScope from the wording: negation, tentative or conditional words, vague terms and concrete dates. The model's modality can only lower a status.
6. The decision checklist ([src/lib/checklist.ts](../src/lib/checklist.ts)) marks each website decision Settled, Unclear, Missing or "Not needed yet" (dormant), and computes two scores. **Addressed** counts the decisions the client mentioned at all; **Settled** counts those stated clearly enough to build from. Any sentence that produced nothing is listed under "Sentences with no requirement", so nothing disappears silently.
7. Client questions ([src/lib/questions.ts](../src/lib/questions.ts)) come from fixed templates, one per unresolved decision, ranked High → Low. There is no extra AI call. See [How decisions and questions are chosen](#how-decisions-and-questions-are-chosen).
8. The editable brief ([src/lib/brief-doc.ts](../src/lib/brief-doc.ts)) is rebuilt from the analysis plus your edits, so every line keeps its source. The Brief tab is one document built from it by one function ([src/lib/brief-document.ts](../src/lib/brief-document.ts)): header, Summary (written by code from settled facts only), Key decisions, Deliverables, Scope and pending items, Questions for the client, Your notes, Original request. The screen, Copy brief, Download .md and Download PDF all come from that one builder. Labels never mix evidence and edits: "Settled" (the client's words), "Settled by you" (your Accept anyway), "Set by you" (your value, with "client said: …" kept beside it), "Added by you", and "Edited by you" on a summary you rewrote. Your values never count as Confirmed. Every brief autosaves to localStorage ([src/lib/briefs.ts](../src/lib/briefs.ts)); see My briefs below.
9. Corrections ("actually", "instead", "scratch that", …): a later item that disagrees with an earlier one on the same decision marks the earlier one Superseded. Superseded items are not counted.
10. AI review ([src/lib/review.ts](../src/lib/review.ts)): a second Gemini call checks each Confirmed item against the client's words. It can only lower a status: "doubtful" → Unclear. It gets one retry on a 503, 429 or timeout, inside its 25s cap. If extraction needed its invalid-output retry, too little time is left, or the review still fails, Confirmed items become Unclear "not reviewed".
11. Client-reply matching ([src/lib/reply.ts](../src/lib/reply.ts), [src/lib/reply-match.ts](../src/lib/reply-match.ts)): paste the client's answer and one Gemini call proposes what it says about the brief, with an exact quote from the reply. Code then decides what can be offered (see [How replies update the brief](#how-replies-update-the-brief)):
    - The reply is split into sentences `R1`, `R2`, … The numbering continues across replies.
    - Every quote must be an exact substring of the reply sentence it cites, with the same normalisation as the request. A paraphrased, missing, empty or misplaced quote, or a match to a question that isn't open, is listed under "Couldn't verify" and can't be accepted.
    - Each clause of the quote is checked on its own ("We already bought sweetcrumbs.in" | "I don't know anything about hosting"), so a "don't" in one clause never lowers the other. "I don't know", "no idea" and "not sure about…" mean undecided (Partial), never a refusal; "you can suggest", "up to you" and similar ask for a recommendation (Partial), never a go-ahead. A bare "when", "once" or "after" is timing, not a condition.
    - The quote goes through the same Evidence Lock checks as the request: negation, tentative, conditional and vague wording, and concrete dates. The model's Clear / Partial / Ambiguous can only be lowered. For example, "maybe next month" becomes Partial, "ASAP again" becomes Ambiguous, and "15 January" stays Clear with its date parsed.
    - Nothing is applied until you act on each proposal.
      - Accept on a Clear answer settles the decision. Its evidence is tagged "From client reply · R2", and the earlier unclear statements stay in the trace, marked clarified.
      - Accept on a Partial answer keeps the decision Unclear, adds the reply as evidence, and adds a narrower follow-up question.
      - An Ambiguous answer settles nothing by itself: "Keep question open", or "Accept anyway".
      - "Accept anyway" (on any Ambiguous or Partial answer) settles the decision because you said so. The item is tagged "Settled by you" in Review, the client's quote stays the evidence, and the Brief reads "settled by you, client said: '…'". Code never upgrades an answer on its own.
      - Reject changes nothing, and a rejected proposal can never be applied later.
      - Every decided card (accepted, settled by you, rejected or kept) has Undo, which puts it back to undecided.
      - "Accept all clear (N)" accepts, in one click, only answers marked Clear that conflict with nothing. Conflicts, Ambiguous and Partial answers wait for their own decision; Undo works on each accepted one.
    - Requests aimed at you rather than the site ("Share some sample designs", "Can you send me a quote?", "sample designs bhej do") are listed under "Client asked you to", not "Not matched", and change nothing. The first analysis lists them the same way, apart from sentences with no requirement, in Review and in the Markdown export.
    - If the decision already has a Confirmed or Out-of-scope item that the answer disagrees with (wanted vs ruled out, a different date, pickup vs delivery), code shows both quotes. You must choose "Use the reply", which supersedes the earlier item the same way corrections do, or "Keep the original".
    - Answered questions move to an Answered list and leave the client message. Questions the reply doesn't address stay open, unchanged. Reply sentences that match no open question are listed, so nothing is dropped. Addressed and Settled are recomputed.

Status (Round 2, follow-up batch): paste a request and click Analyze. Three tabs follow the "What happens next" step bar. **Review** shows the source, "What the client said, sorted" with a status legend, and the ranked client questions; the top 5 go into "Copy client message" by default. **Client reply** has the paste box, the proposed updates and a compact source panel; its label shows how many updates are waiting ("Client reply · 2"). **Brief** is the editable document, with copy, PDF and Markdown export. "Match client reply" matches the client's answer as described above. Your work, including matched replies and your decisions on them, autosaves in this browser. "New request" starts a new brief and keeps the current one on My briefs.

## How decisions and questions are chosen

The checklist is a fixed catalogue ([src/lib/checklist.ts](../src/lib/checklist.ts)): no per-industry lists, and the AI never decides what is relevant.

- **Core decisions**, needed by every website: pages, visual style, launch date, content owner, domain and hosting, done criteria ("What would make you consider the site finished?").
  - Visual style, never mentioned, is asked as a short multiple choice: "Which feel suits you best? 1) Clean and minimal 2) Warm and friendly 3) Bold and colourful 4) Not sure: I'll suggest 2–3 options for you to pick from. Any website you like also helps." A number or the option's words answer it. "4", "you suggest" or "you decide" leave it Partial, with the follow-up "I'll send 2–3 style options to choose from." If the client already used a vague style word, the question asks what that word means instead. An accepted answer is titled "Visual style: <answer>" ("Visual style: warm and friendly"; a chosen option by its name, only the first letter lower-cased) in Review, the Brief and the exports.
- **Conditional decisions** stay hidden until something triggers them:
  - Online ordering triggers order handling, fulfilment and delivery area.
  - Payment is triggered by any money taken online: ordering, registration or course fees, bookings, deposits.
  - A conditional decision shows as "Not needed yet" only when its parent is mentioned, e.g. delivery area when ordering is mentioned but delivery isn't.
- **Settled by how things arrive.** "Customers should call us to place orders" or "orders on WhatsApp" settles order handling, so it gets no question.
- **Distinct features stay distinct.** Table reservations, appointments and online registration are their own features, never online ordering. When the model files one as online ordering, code refiles it and records why.

Questions come only from that checklist, never from loose sentences:

- **Open decisions.** A triggered decision nobody mentioned (Missing) gets its template question, e.g. "Which pages should the site have?". The order-handling question depends on context:
  - online ordering confirmed: "When someone places an order, how should you be notified: email, WhatsApp, or an admin page?"
  - otherwise: "Should the site take orders, or just send customers to call/WhatsApp you?"
- **Unclear and Partial items.** There is one question per decision, picked from what made it unclear:
  - a vague word ("What date does \"ASAP\" mean for you?")
  - tentative wording
  - "not a priority"
  - "I don't know"
  - a request for a recommendation ("For hosting, I'd recommend ___. Shall I go ahead and set it up?")
  - a real condition ("Shall I build online registration with UPI fee payment? If not, I'll keep manual registration.")
- **Partial answers ask for the missing part.** They never ask "What does that depend on?":
  - "Your domain's sorted. Do you also have hosting, or should I set it up?"
  - "For payment on collection, should customers pay by cash, card/UPI, or both?"
- **Conflicts and corrections.** Two statements that disagree get "Which should we go with?". A correction in the request gets a gentle "Just to confirm".
- **Choosing between options.** "We're deciding between Razorpay and Cashfree" (or "Shopify or WooCommerce, not sure") is Unclear, "Undecided between options", and asks with the client's own words: "Which payment gateway would you like: Razorpay or Cashfree?". This is asked even when other statements settle that decision.
- **A softly agreed date.** "End of January. January 28th should work, I think." keeps the deadline and asks "Shall I lock in 28 January?".
- **No echo questions.** A question never just repeats the client's words back ("Could you clarify: …?"). With no template that fits, the decision's own template is used if it has one; otherwise there is no question. A question only cites items of its own decision.

**Uncertainty is not a question.** A question is asked only when a decision is open *and* the client hasn't answered it, deferred it, or promised to provide it ([src/lib/clause.ts](../src/lib/clause.ts), `detectParking`):

- **Deferred.** "maybe later", "can come later", "later", "next phase", "phase 2", "next year", "baad mein", "abhi nahi", or a negation that holds "for now" ("We don't need a blog for now"). The item is Unclear with "Deferred by client ('can come later')", never Out of scope, and gets no question. "For now, customers should contact us on WhatsApp" on its own is Confirmed. "Pay later" and a launch date "later this month" are timing, not deferrals.
- **Awaiting the client.** "I'll confirm", "will let you know", "after discussing with my accountant", "bata dunga/denge". The item is Unclear with "Client will confirm ('…')" and gets no question; you can still add one yourself. A sentence that is only a promise ("I'll confirm after discussing with my partner.") parks the client's sentence before it. "I'll send the photos" answers who provides content: it stays Confirmed.
- Both count as Addressed, not Settled, show under Unclear in Review, and have Brief sections of their own: "Later / future phase" and "Waiting on the client". A deferred online ordering activates nothing (no payment or order-handling questions). A client reply can still answer or reopen them: the match sends them as "Deferred by the client: Blog".
- **Approximations.** "around", "about", "roughly", "approx", "~" and "initially" qualify a number, never the things named. "We need around 5 pages. Home, About, Menu, Gallery and Contact." keeps the five named pages Confirmed and adds the note "Total page count approximate ('around 5')". A quantity on its own ("Around 40 products initially") becomes a note, never a deliverable. With no list, an approximate page count is read as before. Notes show in Review and in the Brief's "Notes" section.
- **The model's timing hint** (`timing`: now, later, client_will_provide) is optional and only lowers: it counts only when the quoted clause has a word that supports it ("eventually" with `later` defers; "We need a menu page" with `later` stays Confirmed).
- Genuine uncertainty is still asked: "We haven't decided whether we want online ordering." is Unclear ("Not decided yet") with a question.

Hinglish: basic cue words only (v1); full support planned for Round 3. In Latin script, "nahi chahiye", "nahi", "bilkul nahi", "zaroorat nahi" and "mat" before a verb ("mat dalo") are strong negatives; "shayad", "dekhte hain", "ho sakta hai" and "socha hai" are tentative (the reason quotes the word, e.g. Tentative ("shayad")); "baad mein" and "abhi nahi" defer; "bata dunga/denge" is a promise to confirm; "pata nahi" and "final nahi" mean "not decided", never a refusal. Same rules as the English cues: per clause, whole words only ("format" is not "mat").

Only "only if", "only when", "depends on", "provided", "as long as", "unless" and "if … isn't possible" make a condition. A bare "when", "once" or "after" is timing ("pay when they collect"). "Actually … too/also" adds an option; it never corrects one.

Sentences that produced no requirement are listed under "Sentences with no requirement" for you to check. They never become questions. Pleasantries and context are not listed at all, for example "Hi!", "Thanks so much!", "Sorry for the late reply" or "I saw the first design". Short real decisions such as "No blog." are always handled.

After you accept reply updates, the questions are recomputed from the updated brief. There is no separate patching. Answered questions move to Answered; open ones keep their id and any edit you made; whatever the brief newly leaves open is added. At most 5 questions are ticked for "Copy client message" by default. You can tick, untick, edit, remove or add questions freely.

## How replies update the brief

The model sees the whole brief, not only the open questions:

- open questions
- settled decisions, with their Confirmed and Out-of-scope quotes
- every other decision in the catalogue (dormant or not in the brief yet)
- a NEW entry for requirements the brief doesn't cover

Related reply sentences are grouped per item before anything is proposed. For example, R10 "We already bought sweetcrumbs.in, but I don't know anything about hosting" and R11 "You can suggest what would be best" make one hosting proposal. Each group becomes one proposal of one of seven kinds:

| Kind | What it does | Who decides |
|---|---|---|
| answers | fills an open, missing or unclear decision (Clear, Partial or Ambiguous) | code checks the wording; it can only lower the model's status |
| confirms | restates an existing decision and adds nothing; information only, never a duplicate item | code finds the agreement |
| changes | contradicts an existing decision; shows the conflict card with both quotes, and you choose | code finds the contradiction, never the model |
| refines | a new requirement on top of an existing item ("Category filters on Projects page"); added as a separate item, the existing one untouched. An answer that repeats an earlier item in full and adds to it ("Pages: home, menu, contact and a gallery" after "home, menu, contact", often from an earlier reply) is an update: the card reads "Updated · …", and Accept replaces the earlier item, which stays as evidence, marked updated | model suggests, code keeps it apart from agreement |
| later | "not in the first version", "later once it's running": the version-1 status stays, and the item gains "Possible later (R…)". It is never a Confirmed deliverable and never removes an Out-of-scope entry | model or code (deferral wording) |
| reopens | a settled or ruled-out decision the client is reconsidering ("maybe", "might", "not sure", a new constraint, "let's discuss"). The card shows Earlier decision · Reconsidering · Constraint · Client wants to discuss. Never Clear. Accept makes the decision Unclear (it is not reversed), keeps the constraint and adds a follow-up; Reject changes nothing | model or code (tentative or "let's discuss" wording) |
| none | context or small talk; not a proposal and not listed as unmatched | model, only for verified sentences |

**Launch dates are intervals.** "by the end of January" is a deadline running to 31 January, "mid June" is 11–20 June, "sometime in January" is the whole month, an exact date is a point, and "Jan 28 is ideal, but Feb 5 is the absolute latest" is one item with a target and a latest date. Months and "next month" are read from the analysis date. A reply date inside the earlier interval refines it ("Refines “…” S7", both quotes kept), and the AI's "changes" is downgraded to that. A date outside it, or a moved deadline, is a conflict. "should work", "should be fine" and "should be OK" are tentative ("Shall I lock in 28 January as the launch date?"); a plain "should" is not. "soon" and "ASAP" stay Unclear. A time from now is counted from the analysis or reply date: "in 10 days" and "10 din mein" are that day, and "within 2 weeks" or "do hafte tak" is a deadline. Said loosely ("in about 10 days", "in a month", "next week", "lagbhag ek mahine mein"), it becomes "Launch around 31 Dec 2026 ('about 10 days')": Partial, never Ambiguous, with the follow-up "Shall I lock in 31 December?". The first analysis asks the same. Without a number ("soon", "in a few weeks") nothing is counted.

A group is read as a whole, in order: it is "confirms" only when no later passage qualifies or reconsiders the decision. Within a group, a contradiction between passages shows a choice. Otherwise the weakest status wins (Clear + Partial → Partial). A group can settle one part and leave the other open: "Domain: already bought (R1) · Hosting: recommendation requested (R2)". Accepting settles only the settled part, and the follow-up asks for the rest. A real condition stays visible ("Condition: … · Fallback: …") and is never Clear.

**Nothing in the brief changes until you press Accept** (or "Use the reply" / "Keep the original" on a conflict). Rejecting changes nothing. Accepted reply items cite only the reply (`R…`). When they replace something the client said in the request, a muted "replaces S4" appears, on screen and in the copied or downloaded brief.

## Two-sided chats (speaker-aware input)

A pasted WhatsApp chat, or a screenshot import, can include your own messages. BriefReady works out who said what ([src/lib/speakers.ts](../src/lib/speakers.ts)) and treats your lines as context only. Anything that isn't a chat is read exactly as before.

- **Chat mode.** A line starting with `Name:` names its speaker. A WhatsApp timestamp before it is allowed (`[21/12/26, 10:31 AM] Priya: …` or `21/12/26, 10:31 am - Priya: …`). The input is a chat only when two different names each start at least two lines, or when "You" or "Me" starts one. "Pages: home, menu" on its own stays a plain message.
- **Lines and messages.** A line with no name continues the message above it. After a blank line it starts a new message whose speaker is unknown, and is read as the client's, as before. The `Name:` prefix and timestamp are not part of the sentence. Every sentence of a message knows its speaker, and the pleasantry check sees "Thanks!", not "Priya: Thanks!". WhatsApp quote-marker lines (`> …`) are not read.
- **Which one is you?** "You" or "Me" is you. Otherwise, a chat shows one "Which one is you?" choice above the source panel in Review, and picking a name analyses the request again with that speaker as you. Re-analysing resets the brief's edits and matched replies, and asks first if there are any.
- **Your lines are context only** (a code guarantee, not only a prompt rule):
  - A requirement that cites your line is Rejected: "Your own line (context only)".
  - Vague words in your lines are ignored.
  - Your lines are never listed under "Sentences with no requirement".
  - The source panel shows them muted, labelled "You".
  - The prompt and the AI review see them as `S6 [freelancer, context]: …`.
  - Your words can appear inside a "Just to confirm: …?" question, never as evidence.
- **Short answers are never Confirmed.** Some requirements quote only an answer word: both, neither, none, yes, no, ok, sure, either, the first/second one, that one (case and punctuation ignored). When one comes in a client message right after your question, it becomes Unclear: "Short answer to your question (S6): couldn't confirm which option". It also gets its own question built from your question: "Just to confirm: online payments and COD?". If the answer word is a sentence of its own and the next sentence of the same message states the content ("Both. UPI, cards and cash on delivery."), that sentence carries the requirements: the bare "Both." gives no item and no question. Phrases with their own meaning ("Only COD", "WhatsApp") go through the normal pipeline.

## First visit

- **Import from screenshot.** Under the request box, pick one PNG or JPG (at most 4 MB) of the client's chat. Gemini copies only the visible message text, in order, one message per line, with the sender when visible; it does not interpret, translate or tidy it. With no visible name, a bubble on the right becomes "You:" and one on the left "Client:", so the chat is read speaker-aware (see Two-sided chats). Only each bubble's own new words are kept. Reply previews (the quoted "Name · snippet" block inside a bubble) go to a separate field and are dropped, even if the model also copied them into the text. Code also drops "Edited" labels, read ticks and date chips ("Today"); the model is asked to leave out timestamps. The text fills the box with "Text read from your screenshot. Check it before analysing." Nothing runs until you press Analyze, and then it is analysed exactly like pasted text, so every quote is checked against the text you approved. A blurry image, a picture that isn't a chat, or a file that is too big gets a clear message.
- **Example flow.** "Try an example" fills in a real bakery request ([src/lib/example.ts](../src/lib/example.ts)) and analyzes it straight away. After analysis, the Client reply tab offers "Try a sample reply", so you can see the whole loop (questions → reply → accept → final brief) without writing anything. Neither step calls Gemini: the example's analysis and its sample-reply match are precomputed ([src/lib/example-fixture.json](../src/lib/example-fixture.json), made once by the real pipeline). The timing line reads "Model: precomputed example (…)". The fixture is used only for the exact example text, for the sample reply as the first reply to the untouched questions, and while its `PROMPT_VERSION` matches; otherwise the live call runs. After a prompt change, regenerate it with `npx jiti scripts/generate-example-fixture.ts` (needs `GEMINI_API_KEY` in `.env.local`). The example brief's header shows its own title, "Example: Website for our bakery".
- **Step bar.** "What happens next" shows four steps: review what the client said, send questions, paste their reply, copy the final brief. The current step comes from what you have done (edited, copied the message, matched a reply, opened the Brief tab). Clicking a step opens its tab (Review for steps 1–2, Client reply for 3, Brief for 4) and scrolls to its section. On wider screens the bar stays at the top while you scroll. When every proposed update is handled, the Client reply tab says "All updates reviewed. Open the Brief tab →".
- **Landing steps.** 01 Paste the request · 02 Review · 03 Send the questions to the client · 04 Match their reply · 05 Copy the final brief (edit anything, then copy or download it).
- **Header.** The project title keeps at least about 14 characters, with an ellipsis and the full name on hover, and is hidden below 768px. Below 1280px, "How it works" shows only its "?" icon to leave the title room.
- **Guided tour.** One tour runs across the three tabs. It starts by itself the first time any brief's Review tab is shown in this browser, once the brief is on screen (never on the landing page or during "Opening the example…"), and is remembered in localStorage (with storage blocked, at most once per page load). Add `?notour` to the address to stop it starting by itself, e.g. for screenshots. **Review** (six steps, top down): Addressed and Settled, the client's message, the first Confirmed card (exact words), the statuses, client questions, then "Next: the client replies. Let's see how BriefReady handles that →", which opens the Client reply tab. **Client reply**: on the example, it highlights "Try a sample reply" and waits for the click (or its "Fill it for me" button does it), then "Match client reply" and waits for the result (instant: the example's match is precomputed), then the first proposed update (the client's words, before and after, Accept or reject) and the conflict card when there is one (the client changed their mind; you choose). On any other brief with no reply yet it explains the paste box instead. Then "Next: the final brief →" opens the Brief tab. **Brief** (top down): Summary, Key decisions, Deliverables, Questions for the client, then Copy brief / PDF / .md, and "Done. Try your own request →" (a new request) or Close. Every step has a close (×) and "Skip tour"; skipping ends the whole tour, and it doesn't start by itself again. Steps whose element isn't on the page are passed over. "How it works" in the header runs the full tour again from the tab you are on. Esc closes it, focus moves into each popover, and animation is off when the system asks for reduced motion. One one-time hint appears later, on the first proposed update ("Accept or reject each update…").
- **Plain labels.** A legend explains Confirmed, Unclear, Missing and Out of scope; the (i) beside Confirmed says it is not yet signed off by the client, and the (i) next to each score says what it counts. Evidence checks sit behind a "Why?" on each Confirmed card, secondary groups are folded with a count, and handled reply proposals fold into "Reviewed (n)".
- **Getting the brief out.** At the top of the Brief tab: Copy brief (paste into email, Google Docs or Notion), Download PDF (the browser's print dialog; a print stylesheet shows the document alone, with the original request expanded) and Download .md. All three contain the same sections, in the same order, as the screen.

## My briefs (browser-only, no accounts by design)

Every analysed request is a saved brief, listed at [/briefs](../src/app/briefs/page.tsx) ("My briefs (n)" in the header; "Your briefs (n) →" under the request box on the landing page).

- **No login, no server storage.** Briefs live only in this browser's localStorage (`briefready:briefs:v4`). There are no accounts by design: a freelancer can try it in one click, and client messages never sit in a database. The page says so: "Saved only in this browser. Nothing is stored on a server." (The text still goes to Gemini for each analysis or reply match, and the server keeps analysis results in memory for up to 24 hours to avoid repeat calls; see Privacy.)
- **Each brief keeps everything:** the request, the analysis, your edits, matched replies with your Accept/Reject decisions, when the client message was last copied and when the last reply came in.
- **Cards**, most recently updated first: title, created and updated dates, last reply, Addressed and Settled, and a status chip worked out from the brief: "Questions to send" ("Follow-up questions to send" once a reply has been matched and questions remain), "Waiting for reply" (the client message was copied after the last reply), "N updates to review", or "Brief ready" (no open questions). Open, Duplicate, Rename (inline) and Delete ("Delete this brief? This can't be undone."). Search by title appears from 6 briefs. With no briefs, the page offers "Paste a client message" and "Try the example".
- **New request never deletes.** It starts a new brief with an empty box; the current one stays on My briefs. The header button and My briefs' "New request" do the same. Delete is the only destructive action. "Try an example" creates "Example: Website for our bakery", so one click gives a populated dashboard. There is only ever one example brief: running it again resets that brief to a fresh run (no edits, no replies) and opens it. Older duplicate example briefs are merged into it on load (the most recent one's work is kept if you changed it); your own briefs and "Copy of …" duplicates are never touched.
- **Limits.** At most 20 briefs. Before an analysis would replace one, the landing page names the brief untouched longest; Duplicate is disabled at 20. If the browser's storage is full or blocked (private mode), a message says your changes aren't saved instead of failing silently.
- **Moving between the two pages.** Next 16 (Cache Components) keeps a page alive while you are on another one. The main page starts fresh on every link (New request, Open, Try the example) and keeps its state on the browser's Back and Forward; My briefs re-reads the list from the browser every time it is shown.
- **Upgrade.** The earlier single autosaved draft (v3, or v2) becomes the first brief on first load; the old key is removed only after the new list is saved.

## Known limitations

From the Round 2 fixtures, four outputs are still short of the spec:

- F5: the optional follow-up "What should the reservation form ask for (date, time, party size, phone)?" is not generated. Code does not invent form fields.
- F6: the condition shows the client's whole clause ("students can pay the registration fee through UPI"), not a shortened "UPI", and the follow-up says "If not, I'll keep manual registration." rather than mentioning an enquiry form, which isn't in the client's words.
- F8: the hosting summary includes sources ("Domain: already bought (R1) · Hosting: recommendation requested (R1, R2)").
- The follow-up for a reopened decision is specific only for customer accounts reconsidered for order tracking. Other reopened decisions get the general "Earlier you said “…”, and now “…”. Should we keep it as it was, or change it?"

- Launch intervals cover month names, "next month", early/mid/late/end of, first week and halves of a month, and exact dates. Quarters ("Q1"), seasons ("this summer") and relative spans ("in six weeks") are not read as intervals, so they are compared as before (single dates, or Unclear).

- Short answers are not resolved into options yet (Round 3). "Both" after "Pickup or delivery?" stays Unclear with "Just to confirm: …?" rather than becoming "pickup and delivery". Code doesn't yet check options against your question, and that's planned for Round 3. Chat mode needs names at line starts. A screenshot bubble with no name and no side (rare) continues the previous speaker. A client's structured notes that repeat two labels ("Pages: …", "Payment: …" twice each) would be read as a chat; the "Which one is you?" choice then shows those labels.
- Deferral, promise and option cues are fixed word lists (English plus basic Hinglish), checked per clause; a postponement worded some other way is read as tentative and asked about. The "other" decision is one checklist row, so when one "other" statement is Confirmed, other open "other" items are not asked about (except option choices and short answers, which get their own question).
- Screenshot import reads one image at a time and only PNG or JPG. It has been tested with a scripted model only: how well Gemini reads real chat screenshots (dark mode, long threads, Hinglish, voice-note placeholders) is checked only by live runs.
- My briefs is per browser and per device: clearing site data deletes the briefs, and nothing syncs between devices. Two tabs editing the same brief: the last save wins (other briefs are never overwritten, because each save re-reads the list first). Deleting a brief on My briefs and then pressing Back into it shows it again, but its changes are no longer saved.
- Rate limit ([src/lib/rate-limit.ts](../src/lib/rate-limit.ts)): per IP (the first hop of `x-forwarded-for`, else one shared "unknown" bucket), per route, sliding 10-minute window. The limits are 20 for /api/analyze, 30 for /api/match-reply and 10 for /api/read-screenshot. Over the limit, the route answers 429 `{ "error": "rate_limited", "retryAfterSec": N }` with `Retry-After` and makes no Gemini call; the page says "Too many requests from this network. Try again in N minutes." The precomputed example and sample reply send no request, so they never count. The counts live in memory **per server instance**: on serverless hosting each instance keeps its own, and a cold start resets them. It is a soft guard against one network burning the quota, not a hard quota. The header is only as trustworthy as the proxy in front: Vercel sets it, but a server exposed directly lets a client choose its own value. A shared store (e.g. KV) is the Round 3 fix.

The fixtures use scripted model output, so whether Gemini returns the expected kinds, labels and groups is only checked by live runs.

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
| `GEMINI_API_KEY` | yes | Google AI Studio API key. Used only on the server, in [src/app/api/analyze/route.ts](../src/app/api/analyze/route.ts) and [src/app/api/match-reply/route.ts](../src/app/api/match-reply/route.ts). |
| `GEMINI_MODEL` | no | Gemini model id. Defaults to `gemini-3.5-flash-lite`. |
| `REVIEW_ENABLED` | no | `false` switches off the AI review call. Defaults to on. When off, statuses come from code alone. |

`.env.local` is git-ignored. On Vercel, set both under Project → Settings → Environment Variables.

## API

`POST /api/analyze` with body `{ "text": "...", "you"?: "Rahul" }` (text 20–4000 characters). `you` is a chat's "Which one is you?" choice (1–60 characters), and it is part of the cache key.

The response is `{ sentences, chat?, project[], items[], checklist[], coverage: { num, den }, resolution: { num, den }, vagueTerms[], notUsed[], questions[], meta: { model, ms, reviewMs, reviewStatus, retries, reviewRetries, cached? } }`. `reviewStatus` is one of `done`, `skipped_no_items`, `skipped_retry`, `failed` or `disabled`. Each question is `{ id, kind, priority, text, decision, itemIds[], sentenceId? }`. Each item is `{ id, label, decision, modality, status, reasons[], sentenceId, quote, clause, offsets, clauseOffsets, parsedDate?, conflictsWith?, derivedFrom?, fulfilment?, supersededBy?, correctionMarker?, supersedes?, options? }`, with offsets into the original request. Deferred and awaited items are Unclear with a `deferred: "…"` or `awaiting: "…"` reason. `notes[]` (`{ id, text, decision, sentenceId, quote, offsets }`) is present only when the client gave context such as an approximate count. Fulfilment (pickup or delivery) is an attribute of online ordering items, not a checklist row. For a chat, each sentence also has `speaker` (`client`, `freelancer` or `unknown`) and `message`, `chat` is `{ names[], you, auto }`, and a guarded short answer carries `shortAnswer: { questionSentenceId, question }`. Errors return `{ "error": "..." }` with status 400, 429, 500, 502, 503 or 504.

`POST /api/match-reply` takes the body `{ "reply": "...", "questions": [{ id, decision, text, state, evidence: [{ sentenceId, quote, status }] }], "firstSentence": 1 }`.
- `reply`: 2–4000 characters.
- `questions`: 1–60 open questions, built by the browser with `matchContext`.
- `firstSentence`: the number of the reply's first sentence, so ids continue across replies.

It makes one model call, plus one retry on a 503, 429 or timeout if it fits in 27s.

**Result cache.** Both routes keep results in memory (LRU, 100 entries, 24h) so a repeated request, such as the example, returns at once and costs no quota. The key is a SHA-256 of the exact text, the model, `PROMPT_VERSION` ([src/lib/prompt-version.ts](../src/lib/prompt-version.ts)), the review setting and today's date (relative dates like "next month" depend on it); for a match it also includes a hash of the open questions and the first sentence number. Identical requests in flight at the same time share one model call. Results with a failed or skipped review are not cached. A cached response has `meta.cached: true`, and the timing line shows "cached". The cache lives in one server instance's memory, so on Vercel it is per instance and is lost on a cold start. A test fingerprints every prompt and schema, and fails until `PROMPT_VERSION` is bumped when they change.

The response is `{ sentences, proposals[], unverified[], unanswered[], meta: { model, ms, retries, cached? } }`. Offsets are into the reply. Matches on the same question are grouped into one proposal; when it has more than one clause or answers a decision in parts (domain and hosting), it carries `passages[]`, each with its own quote, status and `part`, and `innerConflict` lists passages that contradict each other. Errors use the same mapping as `/api/analyze`.

`POST /api/read-screenshot` takes `multipart/form-data` with exactly one file field `image` (PNG or JPG, checked on the file's bytes, at most 4 MB). It returns `{ text, truncated }`: the chat text, one message per line with "Sender: " when visible (else "You: " for right-side bubbles and "Client: " for left-side ones), cut at the last whole message when longer than 4000 characters. It analyses nothing and caches nothing. Errors: 400 (not one image), 413 (over 4 MB), 415 (not PNG/JPG), 422 (unreadable, or not a chat), and the model errors mapped as for `/api/analyze`. One model call, plus one retry on a 503, 429 or timeout, and one retry on invalid output, within 55s.

## Privacy

Request and reply text is sent to Google Gemini (free tier), and Google may use it to improve its products. Don't paste confidential details. Saved briefs stay in your browser's localStorage; BriefReady has no database and no accounts. An imported screenshot is sent to Gemini (free tier) to read the text and is not stored: it is held in memory for that one request, and server logs carry only an error message.

## AI assistance disclosure

- The project was scaffolded with `create-next-app` (Next.js, TypeScript, Tailwind, ESLint, App Router, `src/` directory).
- Claude Code (Anthropic) was used to write code, tests and documentation in this repository, under the developer's direction and review.
- At runtime the app uses Google Gemini to extract requirement candidates. Verification and all decisions are made by deterministic TypeScript code.
