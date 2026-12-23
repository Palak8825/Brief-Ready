"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { monoLabel, Pill } from "@/components/ui";
import { exampleStory, type ExampleStory } from "@/lib/example-story";

/** The bakery example played through, computed once from the committed fixture (no model call). */
export const STORY: ExampleStory | null = exampleStory();

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* Small line icons (24px grid, currentColor): decorative, the actor's name says who. */
const ICONS: Record<"client" | "app" | "you" | "change" | "brief", ReactNode> = {
  client: <path d="M4 5h16v11H9l-5 4z" />,
  app: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  you: <path d="M4 12l16-7-5 15-3.5-6.5z" />,
  change: <path d="M5 8h12l-3-3M19 16H7l3 3" />,
  brief: <path d="M7 3h7l4 4v14H7zM10 12h5M10 16h5" />,
};

function Icon({ kind }: { kind: keyof typeof ICONS }) {
  return (
    <span aria-hidden className="relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full border border-line bg-white text-teal">
      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        {ICONS[kind]}
      </svg>
    </span>
  );
}

function Quote({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p className="mt-1.5 rounded-lg rounded-tl-sm border border-line bg-white px-3 py-2 text-[15px] leading-relaxed text-ink">
      “{children}”{id && <span className="ml-1.5 font-mono text-[12px] font-medium text-teal">{id}</span>}
    </p>
  );
}

/** One entry of the timeline: icon, who, one line (and the words, where there are some). */
function Entry({ icon, actor, line, children }: { icon: keyof typeof ICONS; actor: string; line: ReactNode; children?: ReactNode }) {
  return (
    <li className="group/entry relative flex gap-3 pb-6 last:pb-0">
      {/* The rail between icons. */}
      <span aria-hidden className="absolute top-9 bottom-0 left-[17px] w-px bg-line group-last/entry:hidden" />
      <Icon kind={icon} />
      <div className="min-w-0 flex-1 pt-1.5">
        <p className="text-[15px] text-body">
          <span className="font-semibold text-ink">{actor}</span> <span aria-hidden>·</span> {line}
        </p>
        {children}
      </div>
    </li>
  );
}

/** "How it works in 30 seconds": the example run as a chat-log timeline. Every number comes from STORY. */
export function StoryTimeline({ story = STORY }: { story?: ExampleStory | null }) {
  const section = useRef<HTMLElement | null>(null);

  // The steps reveal one by one the first time the timeline scrolls into view (globals.css, [data-reveal]).
  // Rendered visible; only here, with motion allowed, are they hidden first. No JS or reduced motion: all shown, no Replay.
  useEffect(() => {
    const el = section.current;
    if (!el || typeof IntersectionObserver === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.dataset.reveal = "armed";
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        el.dataset.reveal = "play";
        io.disconnect();
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  function replay() {
    const el = section.current;
    if (!el) return;
    el.dataset.reveal = "armed";
    void el.offsetWidth; // restart the animation
    el.dataset.reveal = "play";
  }

  if (!story) return null;
  const { counts, questions, proposals, change, brief } = story;
  return (
    <section ref={section} id="how-it-works" aria-labelledby="how-heading" data-story className="scroll-mt-6">
      <h2 id="how-heading" className="font-display text-[26px] font-extrabold tracking-[-0.02em] text-ink">
        How it works in 30 seconds
      </h2>
      <ol data-story-steps className="mt-6 flex max-w-[680px] flex-col">
        <Entry icon="client" actor="Client" line="sends the request.">
          <Quote>{story.request}</Quote>
        </Entry>
        <Entry icon="app" actor="BriefReady" line="sorts every statement and checks each quote is really in the message.">
          <ul aria-label="Example result" className="mt-2 flex flex-wrap gap-1.5">
            <li><Pill tone="confirmed">{counts.confirmed} Confirmed</Pill></li>
            <li><Pill tone="unclear">{counts.unclear} Unclear</Pill></li>
            <li><Pill tone="missing">{counts.missing} Missing</Pill></li>
            <li><Pill tone="out">{counts.out} Out of scope</Pill></li>
          </ul>
        </Entry>
        <Entry
          icon="you"
          actor="You"
          line={`send ${plural(questions.ticked, "question")} as one message (${questions.drafted} drafted, you pick).`}
        />
        <Entry icon="client" actor="Client" line={`replies. BriefReady proposes ${plural(proposals.total, "update")}; ${proposals.clear} clear ones are accepted in one click.`}>
          <Quote>{story.reply}</Quote>
        </Entry>
        <Entry icon="change" actor="BriefReady" line={<>flags: <strong className="font-semibold text-ink">this changes a decision</strong> ({change.decision}). You choose.</>}>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg border border-out-line bg-out-card px-3 py-2">
              <p className={`${monoLabel} text-[11px] text-out-fg`}>Before</p>
              <p className="text-[15px] text-ink">
                “{change.before.quote}” <span className="font-mono text-[12px] font-medium text-teal">{change.before.sentenceId}</span>
              </p>
            </div>
            <div className="rounded-lg border border-ok-bg bg-white px-3 py-2">
              <p className={`${monoLabel} text-[11px] text-ok-fg`}>After</p>
              <p className="text-[15px] text-ink">
                “{change.after.quote}” <span className="font-mono text-[12px] font-medium text-teal">{change.after.sentenceId}</span>
              </p>
            </div>
          </div>
          <p className="mt-1.5 text-sm text-muted">“Use the reply” or “Keep the original”: nothing changes until you pick.</p>
        </Entry>
        <Entry
          icon="brief"
          actor="Brief ready"
          line={`${brief.settled} of ${brief.decisions} decisions settled, ${plural(brief.deliverables, "deliverable")}, every line traced to the client’s words.`}
        />
      </ol>
      <p className="mt-5 flex flex-wrap items-center gap-x-3 text-[13px] text-muted">
        Example run on the built-in bakery request.
        <button type="button" data-story-replay onClick={replay} className="inline-flex min-h-11 items-center font-medium text-teal underline-offset-2 hover:underline pointer-fine:min-h-6">
          Replay
        </button>
      </p>
    </section>
  );
}

/** Google's terms for the unpaid Gemini API: content may improve Google's products; reviewers may read it. */
export const GEMINI_TERMS = "https://ai.google.dev/gemini-api/terms";

/** Facts from the code: briefs.ts (localStorage), the API routes (server-side key), result-cache.ts (memory only). */
export const PRIVACY: { title: string; body: ReactNode }[] = [
  { title: "No account", body: "No sign-up and no login. Open the page and paste." },
  {
    title: "Saved only in this browser",
    body: "Briefs are kept in this browser’s local storage, not on our server. Delete any brief from My briefs at any time.",
  },
  {
    title: "Sent to Google Gemini only to analyse it",
    body: (
      <>
        The message (or screenshot) goes to Google Gemini to be read; the API key stays on our server. On Gemini’s free tier,{" "}
        <a href={GEMINI_TERMS} target="_blank" rel="noopener noreferrer" className="underline decoration-line-strong underline-offset-2 hover:text-teal">
          Google may use it to improve its products and people may review it
        </a>
        , so avoid pasting confidential or personal details.
      </>
    ),
  },
  {
    title: "No database",
    body: "Nothing is written to a database or to disk. To skip repeat AI calls, the server keeps results in memory for up to 24 hours, then drops them. Screenshots aren’t kept.",
  },
];

export function PrivacySection() {
  return (
    <section id="privacy" aria-labelledby="privacy-heading" className="scroll-mt-6">
      <h2 id="privacy-heading" className="font-display text-[26px] font-extrabold tracking-[-0.02em] text-ink">
        Your client’s words stay yours
      </h2>
      <ul className="mt-5 grid gap-x-10 gap-y-5 sm:grid-cols-2">
        {PRIVACY.map(({ title, body }) => (
          <li key={title} className="flex min-w-0 flex-col gap-1">
            <h3 className="font-display text-lg font-bold text-ink">{title}</h3>
            <p className="text-[15px] leading-relaxed text-body">{body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Checked against the app's behaviour. No numbers: anything countable lives in
 * the example data, not here (a test keeps digits out).
 */
export const FAQ: [string, string][] = [
  ["What can I paste?", "An email, chat, call notes, a two-sided WhatsApp chat or a WhatsApp screenshot. English and Hinglish both work."],
  [
    "How do I know a requirement wasn’t made up?",
    "Every evidence-backed item quotes the client’s exact words, and code checks that quote is really in the message. No match, no “Confirmed”.",
  ],
  [
    "What counts as unclear?",
    "Wanted but not defined, like “something modern” or “ASAP”, or said loosely, like “maybe a blog later”. Undefined ones get a question to settle them; things put off for later are listed as Later.",
  ],
  ["Will it change my brief on its own?", "No. A client reply only proposes changes. You accept or reject each one, and can undo."],
  ["Can I send the questions straight to my client?", "Yes. Tick the ones you want and copy them as one ready-to-send message."],
  [
    "What happens when the client replies?",
    "Paste the reply. Each answer is matched to the item it settles; lines that answer nothing are set aside. If it changes a decision, you see before and after and choose.",
  ],
  ["Does it mix up my lines with the client’s?", "No. In a two-sided chat, your own lines are context only, never evidence."],
  ["Do I need an account?", "No. Briefs are saved in this browser only."],
  ["What can I export?", "Copy, PDF or Markdown."],
  ["Does it work for apps or design jobs?", "Websites only, for now: the checklist of decisions it checks for is a website one."],
];

export function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-heading" className="grid scroll-mt-6 gap-x-14 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <h2 id="faq-heading" className="font-display text-[26px] leading-tight font-extrabold tracking-[-0.02em] text-ink">
        Questions people ask first
      </h2>
      <div className="divide-y divide-line border-y border-line">
        {FAQ.map(([q, a]) => (
          <details key={q} className="group">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 py-3 text-[17px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
              {q}
              {/* + when closed, × when open (the same glyph turned 45°). */}
              <span aria-hidden className="shrink-0 font-mono text-xl leading-none text-teal transition-transform group-open:rotate-45">
                +
              </span>
            </summary>
            <p className="pb-4 text-[15px] leading-relaxed text-body">{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
