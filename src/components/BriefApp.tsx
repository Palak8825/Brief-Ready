"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import { browser } from "react-dom";
import { useSearchParams } from "next/navigation";
import { AppHeader, projectName, type View } from "@/components/AppHeader";
import { BriefScreen } from "@/components/BriefScreen";
import { InputScreen } from "@/components/InputScreen";
import { showHint, startTour } from "@/components/tour";
import { TourOffer } from "@/components/TourOffer";
import { ReplyScreen } from "@/components/ReplyScreen";
import { ReviewScreen } from "@/components/ReviewScreen";
import { StepBar } from "@/components/StepBar";
import { activeStep, goToStep, type Step } from "@/lib/steps";
import { HINT_TEXT, recordTourChoice, shouldOfferTour, takeHint, tourSelector, tourStepsFor, type Hint } from "@/lib/tour";
import { applyEdit, buildBriefDoc, EMPTY_EDITS, type BriefEdits, type EditAction } from "@/lib/brief-doc";
import { browserStorage } from "@/lib/draft";
import { capVictim, createBrief, newBriefId, startNewRequest, readStore, SAVE_ERROR, updateBrief, updateStore, type SaveResult } from "@/lib/briefs";
import { EXAMPLE_REQUEST, isExampleRequest, SAMPLE_REPLY } from "@/lib/example";
import { importScreenshot } from "@/lib/screenshot-client";
import { acceptedReplyCount } from "@/lib/export";
import {
  addMatchResult,
  applyReplyAction,
  EMPTY_REPLIES,
  matchContext,
  withReplies,
  type MatchErrorResponse,
  type MatchQuestion,
  type MatchResult,
  type ReplyAction,
  type ReplyState,
} from "@/lib/reply";
import type { AnalyzeErrorResponse, AnalyzeResponse } from "@/lib/types";

async function requestAnalysis(text: string): Promise<AnalyzeResponse> {
  const res = await fetch("/api/analyze", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (data as AnalyzeErrorResponse | null)?.error;
    throw new Error(message ?? `Request failed (${res.status}), try again`);
  }
  return data as AnalyzeResponse;
}

async function requestMatch(reply: string, questions: MatchQuestion[], firstSentence: number): Promise<MatchResult> {
  const res = await fetch("/api/match-reply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reply, questions, firstSentence }),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (data as MatchErrorResponse | null)?.error;
    throw new Error(message ?? `Request failed (${res.status}), try again`);
  }
  return data as MatchResult;
}

/** Renders only in the browser: it restores the draft from localStorage on first render. */
export default function BriefApp() {
  use(browser("The draft is restored from localStorage."));

  // From My briefs: /?brief=<id> opens a brief, /?new starts a new request, /?example runs the example.
  const params = useSearchParams();
  const [intent] = useState(() => ({ open: params.get("brief"), fresh: params.has("new") || params.has("example"), example: params.has("example") }));
  const fromLink = Boolean(intent.open || intent.fresh);

  // The saved briefs (v4; a v3 draft is migrated on first read). The open brief is restored.
  const [store] = useState(() => readStore(browserStorage()));
  const initial = intent.fresh ? null : (store.briefs.find((b) => b.id === (intent.open ?? store.currentId)) ?? null);
  const [currentId, setCurrentId] = useState<string | null>(initial?.id ?? null);
  const [text, setText] = useState(initial?.request ?? (intent.fresh ? "" : store.pendingRequest));
  const [result, setResult] = useState<AnalyzeResponse | null>(initial?.analysis ?? null);
  const [edits, setEdits] = useState<BriefEdits>(initial?.edits ?? EMPTY_EDITS);
  const [replies, setReplies] = useState<ReplyState>(initial?.replies ?? EMPTY_REPLIES);
  const [restored, setRestored] = useState(!fromLink && Boolean(initial || store.pendingRequest));
  const [briefCount, setBriefCount] = useState(store.briefs.length);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Screenshot import: fills the box only; the user checks the text and presses Analyze.
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [atCap, setAtCap] = useState(() => capVictim(store));

  /** Every write goes through the latest saved list; a failure shows a clear message instead of failing silently. */
  function persist(change: Parameters<typeof updateStore>[1]): SaveResult {
    const { store: next, result: saved } = updateStore(browserStorage(), change);
    setSaveError(saved.ok ? null : SAVE_ERROR[saved.reason]);
    setAtCap(capVictim(next));
    setBriefCount(next.briefs.length);
    return saved;
  }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("review");
  const [replyOpen, setReplyOpen] = useState(false);
  // Step bar: what the user has done since this analysis (not saved with the draft).
  const [messageCopied, setMessageCopied] = useState(false);
  const [briefOpened, setBriefOpened] = useState(false);

  function showView(next: View) {
    setView(next);
    if (next === "brief") setBriefOpened(true);
  }

  // Guided tour: offered once after the first analysis; "How it works" replays it.
  const [offerTour, setOfferTour] = useState(false);
  const [tourRequested, setTourRequested] = useState(false);

  /** "How it works" is tab-aware: the Brief tour on the Brief tab, the Review tour on Review. */
  function requestTour() {
    setOfferTour(false);
    setTourRequested(true);
  }

  // Runs once the tab has rendered: steps whose anchors are missing are skipped.
  useEffect(() => {
    if (!tourRequested || !result) return;
    const confirmed = withReplies(result, replies).items.find((i) => i.status === "Confirmed" && i.offsets);
    startTour(tourStepsFor(view, { isExample: isExampleRequest(text), confirmedSentenceId: confirmed?.sentenceId }));
    // Starting the tour is the external effect; the request is then done.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTourRequested(false);
  }, [tourRequested, view, result, replies, text]);

  /** A one-time hint, only once its element is on the page. */
  function hintOnce(hint: Hint) {
    const { anchor, title, text: hintText } = HINT_TEXT[hint];
    if (!document.querySelector(tourSelector(anchor))) return;
    if (takeHint(browserStorage(), hint)) showHint(anchor, title, hintText);
  }

  // After the first reply match: point at the first Accept button.
  useEffect(() => {
    if (replies.texts.length > 0 && view === "reply") hintOnce("accept");
  }, [replies.texts.length, view]);

  // The first time the Brief tab opens.
  useEffect(() => {
    if (view === "brief") hintOnce("brief");
  }, [view]);

  // Autosave the open brief (or the request being written): localStorage is the external system being synchronised.
  // persist() records the write's outcome (saved, full, blocked) in state: the external system reporting back.
  // React bails out when the outcome is unchanged, so this does not cascade.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (currentId && result) persist((s) => ({ ...updateBrief(s, currentId, { request: text, analysis: result, edits, replies }), currentId }));
    else persist((s) => ({ ...s, currentId: null, pendingRequest: text }));
  }, [currentId, text, result, edits, replies]);

  // The analysis plus accepted reply answers: what both screens and the brief show.
  const effective = useMemo(() => (result ? withReplies(result, replies) : null), [result, replies]);
  const doc = useMemo(() => (effective ? buildBriefDoc(effective, edits) : null), [effective, edits]);

  // A second click before React re-renders the disabled button must not send a second request.
  const analyzing = useRef(false);

  // The link's intent is read once; the address bar goes back to "/" and "Try the example" runs.
  const intentHandled = useRef(false);
  useEffect(() => {
    if (intentHandled.current || !fromLink) return;
    intentHandled.current = true;
    window.history.replaceState(null, "", "/");
    if (intent.example) runExample();
  });

  /** `input`: the example passes its text, because the state isn't updated until the next render. */
  async function analyze(input: string = text) {
    if (analyzing.current) return;
    analyzing.current = true;
    setLoading(true);
    setError(null);
    try {
      const analysis = await requestAnalysis(input);
      setImportNote(null);
      setImportError(null);
      // Each analysis is a new saved brief, and the open one.
      const id = newBriefId();
      persist((s) => createBrief(s, { request: input, analysis }, new Date(), id).store);
      setCurrentId(id);
      setResult(analysis);
      setEdits(EMPTY_EDITS);
      setReplies(EMPTY_REPLIES);
      setReplyOpen(false);
      setRestored(false);
      setView("review");
      setMessageCopied(false);
      setBriefOpened(false);
      setOfferTour(shouldOfferTour(browserStorage()));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong, try again");
    } finally {
      analyzing.current = false;
      setLoading(false);
    }
  }

  async function importFromScreenshot(file: File) {
    setImporting(true);
    setImportError(null);
    setImportNote(null);
    const outcome = await importScreenshot(file);
    setImporting(false);
    if (!outcome.ok) {
      setImportError(outcome.error);
      return;
    }
    setText(outcome.text);
    setImportNote(outcome.note);
  }

  /** "Try an example" fills the box and runs straight away. */
  function runExample() {
    setText(EXAMPLE_REQUEST);
    void analyze(EXAMPLE_REQUEST);
  }

  function dispatch(action: EditAction) {
    if (!effective) return;
    setEdits((prev) => applyEdit(prev, buildBriefDoc(effective, prev), action));
  }

  async function matchClientReply(reply: string) {
    if (!result || !effective || !doc) return;
    const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
    const questions = matchContext(effective, (id) => shown.get(id));
    if (questions.length === 0) throw new Error("There are no open questions to match this reply against.");
    const matched = await requestMatch(reply, questions, replies.sentences.length + 1);
    setReplies((prev) => addMatchResult(prev, effective, reply, matched));
  }

  function replyAction(action: ReplyAction) {
    if (!result) return;
    setReplies((prev) => applyReplyAction(prev, result, action));
  }

  /** Copy client message: the questions went out (the dashboard then reads "Waiting for reply"). */
  function messageWasCopied() {
    setMessageCopied(true);
    if (currentId) persist((s) => updateBrief(s, currentId, { messageCopiedAt: new Date().toISOString() }));
  }

  /** New request: a new brief. The open one stays on My briefs, so nothing is lost (and nothing to confirm). */
  function startOver() {
    persist(startNewRequest);
    setImportNote(null);
    setImportError(null);
    setCurrentId(null);
    setText("");
    setResult(null);
    setEdits(EMPTY_EDITS);
    setReplies(EMPTY_REPLIES);
    setReplyOpen(false);
    setError(null);
    setRestored(false);
    setMessageCopied(false);
    setBriefOpened(false);
    setOfferTour(false);
  }

  const restoredNotice = restored && (
    <p role="status" className="mt-6 flex flex-wrap items-center gap-3 self-start rounded-xl print:hidden border border-line bg-white px-4 py-2 text-body">
      Restored your last draft from this browser.
      <button type="button" className="min-h-11 px-2 font-medium text-teal underline-offset-4 hover:underline" onClick={() => setRestored(false)}>
        Dismiss
      </button>
    </p>
  );

  const saveNotice = saveError && (
    <p role="alert" className="mt-6 self-start rounded-xl border border-out-line bg-out-card px-4 py-3 text-out-fg print:hidden">
      {saveError}
    </p>
  );

  if (!result || !effective || !doc) {
    return (
      <InputScreen
        text={text}
        onTextChange={setText}
        onExample={runExample}
        savedBriefs={briefCount}
        onImportScreenshot={(file) => void importFromScreenshot(file)}
        importing={importing}
        importNote={importNote}
        importError={importError}
        onAnalyze={() => void analyze()}
        loading={loading}
        error={error}
        notice={
          <>
            {saveNotice}
            {restoredNotice}
          </>
        }
        capWarning={atCap ? { title: atCap.title, updatedAt: atCap.updatedAt } : null}
      />
    );
  }

  const edited = JSON.stringify(edits) !== JSON.stringify(EMPTY_EDITS);
  const step = activeStep({
    edited,
    messageCopied,
    replies: replies.texts.length,
    pending: replies.proposals.filter((p) => p.state === "pending").length,
    briefOpened,
  });
  const pending = replies.proposals.filter((p) => p.state === "pending").length;
  // Step bar: open the step's tab, then scroll to its section once that tab has rendered.
  const onStep = (target: Step) =>
    goToStep(target, {
      getElement: (id) => document.getElementById(id),
      openView: showView,
      afterRender: (fn) => requestAnimationFrame(() => requestAnimationFrame(fn)),
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });

  return (
    <div className="flex flex-1 flex-col">
      <AppHeader project={projectName(doc)} view={view} onView={showView} onNewRequest={startOver} onHowItWorks={requestTour} pendingReplies={pending} briefCount={briefCount} />
      <div className="mx-auto flex w-full max-w-[1360px] flex-col px-[3%] pb-16 break-words">
        {saveNotice}
        {restoredNotice}
        <div className="flex flex-col gap-8 pt-6">
          {/* The step bar leads every tab; each step opens its own tab. */}
          <StepBar active={step} onStep={onStep} />
          {view === "review" && (
            <ReviewScreen
              result={effective}
              doc={doc}
              dispatch={dispatch}
              replySentences={replies.sentences}
              onMessageCopied={messageWasCopied}
            />
          )}
          {view === "reply" && (
            <ReplyScreen
              result={effective}
              reply={{
                replies,
                replyOpen,
                onReplyOpenChange: setReplyOpen,
                onMatchReply: matchClientReply,
                onReplyAction: replyAction,
                onOpenBrief: () => showView("brief"),
                sampleReply: isExampleRequest(text) ? SAMPLE_REPLY : undefined,
              }}
            />
          )}
          {view === "brief" && (
            <BriefScreen
              result={effective}
              doc={doc}
              dispatch={dispatch}
              pendingReplies={pending}
              acceptedReplies={acceptedReplyCount(replies)}
              onMatchReply={() => {
                setView("reply");
                setReplyOpen(true);
              }}
              onMessageCopied={messageWasCopied}
            />
          )}
        </div>
      </div>
      {offerTour && (
        <TourOffer
          onStart={() => {
            recordTourChoice(browserStorage(), "started");
            requestTour();
          }}
          onDecline={() => {
            recordTourChoice(browserStorage(), "declined");
            setOfferTour(false);
          }}
        />
      )}
    </div>
  );
}
