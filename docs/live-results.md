# Live results: Round 2 baseline

Real runs against the deployed app (https://brief-ready-rho-six.vercel.app) with the live model (`gemini-3.5-flash-lite`), on **21 Dec 2026**, after the final Round 2 build (PR #10, `brief-polish`).

The unit tests (850+, in CI) use **scripted** model output, so they check the code's rules. This page checks what the **real model plus those rules** actually produce. It is the baseline Round 3 will be measured against.

**How to read it:** each case lists what should happen, what did happen, and a verdict:
- **Pass:** every expected behaviour happened.
- **Partial:** the safety rules held (nothing wrongly Confirmed), but grouping or wording was off.
- **Miss:** something was matched or classified wrongly.

Nothing below was edited after the run. Misses are listed as they happened.

## Summary

| # | Case | Verdict | Notes |
|---|---|---|---|
| 1 | Bakery example (request + sample reply) | Pass | Precomputed run of the real pipeline; instant |
| 2 | Two-sided WhatsApp chat: clothing store | Pass | Speaker-aware; "Both." handled; Deferred / Awaiting client |
| 3 | Two-sided WhatsApp chat: bakery | Pass | Named pages vs "around 5"; Hinglish; hedged date |
| 4 | F1: blog ruled out, then "maybe later" | Pass (minor miss) | One sentence left unmatched |
| 5 | F3: payment methods reply | Partial | Split into two proposals; awkward label |
| 6 | F5: restaurant, table reservations | Pass | New feature kept separate from ordering |
| 7 | F6: registration only if UPI is possible | Partial | Condition caught; fallback sentence lost |
| 8 | Hinglish salon request | Pass | Out of scope / Deferred / Confirmed all correct |
| 9 | F8: domain bought, hosting unknown | Partial | Domain/hosting split right; "you can suggest" mis-matched |

**Totals: 6 pass, 3 partial, 0 cases where something the client didn't say was Confirmed.** Every miss was a grouping or matching miss that left an item *less* certain, never one that invented a decision. That's the intended failure direction of "AI proposes, code decides".

**Speed:** first analysis 0.7–8.8 s typically (one outlier of 23.6 s when the free-tier model was slow); one "AI service is busy" on the first try of case 3, which succeeded on Retry. Reply matching 2–6 s. The example is instant.

---

## 1. Bakery example (precomputed)

> We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. Maybe a blog later. We don't want online payments, we'll take cash at the counter.

| Expected | Actual |
|---|---|
| Ordering for pickup + cash at the counter Confirmed | ✅ both Confirmed, quotes S2 / S4 |
| "modern", "ASAP" Unclear (vague) | ✅ |
| Blog deferred, no question | ✅ "Deferred by client ('later')", no question |
| Online payments Out of scope | ✅ |
| Questions only for open decisions | ✅ 6 questions (launch, order handling, pages, style, content, hosting) |
| Sample reply: 15 Jan Clear, WhatsApp orders, pages, "modern I guess" Ambiguous, payments conflict, cash confirms, cat unmatched | ✅ all, plus "Accept all clear (3)" |
| Brief summary | ✅ "A website for a bakery. Customers can order cakes online for pickup. Payment: cash at the counter. Not included: online payments. Later: blog." |

## 2. Two-sided chat: clothing store (Neha)

```
Neha: I want an online store for my clothing brand. Around 40 products initially
You: Online payments and COD?
Neha: Both. UPI, cards and cash on delivery. We're deciding between Razorpay and Cashfree. Need size and colour filters, wishlist and an admin panel to manage stock
You: Should customers be able to track their orders?
Neha: Yes, but automatic WhatsApp updates can come later. Free shipping above ₹2,000. That's confirmed.
Neha: Returns within 7 days. I'll send the exact refund policy after discussing with my accountant. No mobile app. Website only. International shipping maybe next year.
```

| Expected | Actual |
|---|---|
| Freelancer lines muted, never evidence | ✅ S3, S8 labelled "You", nothing cites them |
| "Both." gives no item; explicit sentence carries UPI / cards / COD | ✅ |
| "Yes, but…" never Confirmed on "Yes" alone | ✅ Order tracking Unclear + "Just to confirm: should customers be able to track their orders?" |
| Gateway undecided → question with client's options | ✅ "Which payment gateway would you like: Razorpay or Cashfree?" |
| WhatsApp updates / international shipping Deferred, no question | ✅ |
| Refund policy Awaiting client, no echo question | ✅ "Client will confirm ('after discussing with my accountant')" |
| "Around 40 products initially" a note, not a deliverable | ✅ under Notes |
| Filters, wishlist, admin panel, free shipping, returns Confirmed; mobile app Out of scope | ✅ |

## 3. Two-sided chat: bakery (Sarah)

```
Sarah: Hi! I need a website for my bakery. We want to showcase our cakes, menu and store location.
You: Sure! Do you need online ordering as well?
Sarah: Maybe later. For now, customers should be able to contact us through WhatsApp.
Sarah: We need around 5 pages. Home, About, Menu, Gallery and Contact. Blog nahi chahiye. We don't need that.
Sarah: We should launch by the end of January. January 28th should work, I think.
Sarah: Budget abhi final nahi hai. I'll confirm after discussing with my partner.
```

| Expected | Actual |
|---|---|
| Online ordering Deferred; WhatsApp contact Confirmed | ✅ |
| Five named pages Confirmed + "approximate" note | ✅ "Total page count approximate ('around 5')" |
| Blog Out of scope (Hinglish) | ✅ "Blog nahi chahiye" |
| Deadline kept; hedged exact date asked | ✅ "Shall I lock in 28 January?" |
| Budget Awaiting client, no question | ✅ |
| Freelancer question never evidence | ✅ |

First try returned "AI service is busy"; Retry succeeded (8.4 s, 1 automatic retry).

## 4. F1: blog ruled out, then reconsidered

Request: *We need a website for our architecture studio. We don't need a blog.*
Reply: *A blog might be useful after all. We could publish articles about our projects every month. But let's not include it in the first version. Maybe add it later once the website is running.*

| Expected | Actual |
|---|---|
| Request: Blog Out of scope | ✅ (0.7 s) |
| Reply: ONE "possible later" proposal; exclusion for v1 stays | ✅ "Blog · Possible later" (Partial), R1 + R3 + R4 grouped; "No change to version 1 · adds a note" |
| "might be useful" settles nothing | ✅ Partial, never Clear |
| R2 grouped with the blog | ❌ R2 ("publish articles every month") listed under "Not matched" |

## 5. F3: payment methods

Request: *We need an online store for handmade jewellery. Customers should be able to browse products and purchase them. We need to discuss payment methods and delivery arrangements.*
Reply: *For payments, UPI and cards would be good. Actually, let's keep cash on delivery too.*

| Expected | Actual |
|---|---|
| Request: payment open → "How should customers pay?" | ✅ |
| One Clear payment answer: UPI, cards, COD | ⚠️ Two Clear proposals (UPI + cards; COD "refines") |
| "Actually … too" adds, never a conflict | ✅ no conflict card |
| Readable label | ⚠️ Label inherited from the request: "Settled · Discuss payment methods" |

## 6. F5: restaurant reservations

Request: *We need a restaurant website. We don't want online ordering. Customers should call us to place orders.*
Reply: *We still don't want customers ordering directly through the website. But it would be nice if they could reserve tables online. For now, reservations should just be requests. We'll call customers to confirm them.*

| Expected | Actual |
|---|---|
| Phone orders settle order handling (no ordering question) | ✅ |
| "Still don't want ordering" confirms, nothing to accept | ✅ "Confirms existing decision" |
| Table reservations a new, separate feature (not ordering) | ✅ R2 + R3 + R4 grouped |
| | Debatable: "it would be nice if" treated as Clear rather than tentative |

Analysis took 23.6 s (slow model response); review 9.3 s.

## 7. F6: conditional registration

Request: *We need a website for our coaching institute. Students should be able to view courses, faculty profiles and contact information.*
Reply: *We'd like online registration, but only if students can pay the registration fee through UPI. If UPI integration isn't possible, we'll continue with manual registration for now. The course pages and faculty profiles are definitely required.*

| Expected | Actual |
|---|---|
| Registration never Clear while conditional | ✅ Partial, "Only if a condition is met" |
| Registration is its own feature, not ordering | ✅ |
| One proposal with Condition + Fallback | ⚠️ Split into registration + UPI payment; fallback R2 listed as "Not matched" |
| Pages confirmed again | ✅ "Updates an earlier item" |
| Follow-up wording | ⚠️ Generic: "You said 'online registration'. Shall I include it now, or wait until that's settled?" |

## 8. Hinglish salon request

> Hi! Mujhe apne salon ke liye website chahiye, 10 din mein live karni hai. Services aur price list honi chahiye. Blog nahi chahiye. Shayad online booking baad mein.

| Expected | Actual |
|---|---|
| "Hi!" not listed | ✅ |
| Services + price list Confirmed | ✅ |
| "Blog nahi chahiye" Out of scope | ✅ |
| "Shayad … baad mein" Deferred, no question | ✅ "Deferred by client ('baad mein')" |
| "10 din mein" read as a date | ⚠️ Confirmed as "Live in 10 days", but the actual date (31 Dec) isn't shown |

## 9. F8: domain bought, hosting unknown (on case 8's brief)

Reply: *We already bought glowtheory.in, but I don't know anything about hosting. You can suggest what would be best. Photos aur prices main bhej dungi.*

| Expected | Actual |
|---|---|
| One proposal: Domain settled · Hosting open | ✅ "Domain: settled · Hosting: still to be confirmed" |
| "I don't know" = undecided, never a refusal | ✅ |
| Targeted follow-up | ✅ "Your domain's sorted. Do you also have hosting, or should I set it up?" |
| "You can suggest what would be best" → hosting recommendation | ❌ Matched to **Visual style** (Ambiguous, so nothing changed) |
| Hinglish promise answers content owner | ✅ "Photos aur prices main bhej dungi" → Content owner, Clear |

---

## What this baseline tells us for Round 3

1. **Grouping across sentences** is the main weakness (cases 4, 5, 7, 9): related reply sentences sometimes split or attach to the wrong question. Round 3: group by topic before matching, and check a recommendation request against the nearest open decision.
2. **Fallbacks** ("if not, we'll…") should travel with their condition (case 7).
3. **Relative dates** should show the computed date ("10 din mein" → 31 Dec) (case 8).
4. **Labels** should come from the answer, not the request's wording (case 5).
5. A larger test set (30+ real messages, incl. more Hinglish and screenshots) with the same pass / partial / miss scoring.
