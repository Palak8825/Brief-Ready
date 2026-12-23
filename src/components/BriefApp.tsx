"use client";

import { use, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { browser } from "react-dom";
import { useSearchParams } from "next/navigation";
import { AppHeader, type View } from "@/components/AppHeader";
import { BriefScreen } from "@/components/BriefScreen";
import { ExampleBanner } from "@/components/ExampleBanner";
import { InputScreen } from "@/components/InputScreen";
import { hideTourStep, showHint, showTourStep } from "@/components/tour";
import { ReplyScreen } from "@/components/ReplyScreen";
import { ReviewScreen } from "@/components/ReviewScreen";
import { proposalCardId } from "@/components/ClientMessage";
import { StepBar } from "@/components/StepBar";
import { activeStep, goToStep, type Step } from "@/lib/steps";
import { createAutoTourGate, HINT_TEXT, NOTOUR_PARAM, recordTourEnd, takeHint, tourSelector, type Hint } from "@/lib/tour";
import {
  advanceTour,
  guidedSteps,
  startIndexFor,
  type ReplyTourCommand,
  type TourEffect,
  type TourEvent,
  type TourState,
} from "@/lib/guided-tour";
import { applyEdit, buildBriefDoc, EMPTY_EDITS, type BriefEdits, type EditAction } from "@/lib/brief-doc";
import { browserStorage } from "@/lib/draft";
import { briefIdFor, capVictim, createBrief, defaultTitle, headerTitle, renameBrief, openingState, startNewRequest, readStore, SAVE_ERROR, updateBrief, updateStore, type SaveResult } from "@/lib/briefs";
import { EXAMPLE_REQUEST, isExampleRequest, SAMPLE_REPLY } from "@/lib/example";
import { importScreenshot } from "@/lib/screenshot-client";
import { dismissExampleBanner, showExampleBanner, startExample } from "@/lib/example-intro";
import {
  addMatchResult,
  applyReplyAction,
  EMPTY_REPLIES,
  tourConflictAction,
  matchContext,
  withReplies,
  type ReplyAction,
  type ReplyState,
} from "@/lib/reply";
import type { AnalyzeResponse } from "@/lib/types";
import { analyzeText, matchText } from "@/lib/api-client";
import { buildDecisionHistory, type HistoryBrief } from "@/lib/decision-history";

const timesOf = (b: HistoryBrief): HistoryBrief => ({
  createdAt: b.createdAt,
  ...(b.messageCopiedAt && { messageCopiedAt: b.messageCopiedAt }),
  ...(b.lastReplyAt && { lastReplyAt: b.lastReplyAt }),
});

/** One per page load: with storage blocked, the guided tour still auto-starts at most once per load. */
const autoTour = createAutoTourGate();

/** Renders only in the browser: it restores the draft from localStorage on first render. */
export default function BriefApp() {
  use(browser("The draft is restored from localStorage."));

  // From My briefs: /?brief=<id> opens a brief, /?new starts a new request, /?example runs the example.
  const params = useSearchParams();
  // The saved briefs (v4; a v3 draft is migrated on first read). The open brief is restored.
  // A fresh navigation remounts this component (keyed on bfcacheId in FreshBriefApp), so this runs each time.
  const [store] = useState(() => readStore(browserStorage()));
  const [opening] = useState(() => openingState(store, params));
  const { intent, brief: initial } = opening;
  const fromLink = Boolean(intent.open || intent.fresh);
  const [currentId, setCurrentId] = useState<string | null>(initial?.id ?? null);
  // The open brief's stored title (the header shows it for the example brief).
  const [briefTitle, setBriefTitle] = useState<string | null>(initial?.title ?? null);
  const [text, setText] = useState(opening.text);
  const [result, setResult] = useState<AnalyzeResponse | null>(initial?.analysis ?? null);
  const [edits, setEdits] = useState<BriefEdits>(initial?.edits ?? EMPTY_EDITS);
  const [replies, setReplies] = useState<ReplyState>(initial?.replies ?? EMPTY_REPLIES);
  const [restored, setRestored] = useState(opening.restored);
  const [briefCount, setBriefCount] = useState(store.briefs.length);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Screenshot import: fills the box only; the user checks the text and presses Analyze.
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [atCap, setAtCap] = useState(() => capVictim(store));

  // The open brief's saved timestamps, for the Decision history (read from the store, never written from here).
  const [times, setTimes] = useState<HistoryBrief | null>(initial ? timesOf(initial) : null);

  /** Every write goes through the latest saved list; a failure shows a clear message instead of failing silently. */
  function persist(change: Parameters<typeof updateStore>[1]): SaveResult {
    const { store: next, result: saved } = updateStore(browserStorage(), change);
    const open = next.briefs.find((b) => b.id === next.currentId);
    setTimes(open ? timesOf(open) : null);
    setSaveError(saved.ok ? null : SAVE_ERROR[saved.reason]);
    setAtCap(capVictim(next));
    setBriefCount(next.briefs.length);
    return saved;
  }
  const [loading, setLoading] = useState(false);
  // "Try an example": the example text shows in the box briefly before its brief opens.
  const [openingExample, setOpeningExample] = useState(false);
  // Example brief only: the intro banner, until dismissed (remembered per brief).
  const [bannerDismissed, setBannerDismissed] = useState<string | null>(null);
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

  // One guided tour across the tabs: Review → Client reply → Brief. It starts by itself once per browser,
  // the first time a brief's Review tab is on screen; "How it works" runs it again from the current tab.
  // ?notour (screenshots) stops it starting by itself. Skipping on any step ends the whole tour.
  const [notour] = useState(() => params.has(NOTOUR_PARAM));
  const [tour, setTourState] = useState<TourState | null>(null);
  // driver.js buttons call back long after their render: they read the tour from here.
  const tourRef = useRef<TourState | null>(null);
  // The tour's "Fill it for me" / "Match it for me", passed to the reply box.
  const [replyCommand, setReplyCommand] = useState<ReplyTourCommand | null>(null);

  function setTour(next: TourState | null) {
    tourRef.current = next;
    setTourState(next);
  }

  function beginTour(auto: boolean) {
    if (!result) return;
    const confirmed = withReplies(result, replies).items.find((i) => i.status === "Confirmed" && i.offsets);
    const example = isExampleRequest(text);
    const steps = guidedSteps({
      sampleAvailable: example,
      hasReply: replies.texts.length > 0,
      isExample: example,
      confirmedSentenceId: confirmed?.sentenceId,
    });
    setTour({ steps, index: auto ? 0 : startIndexFor(steps, view), auto });
  }

  /** "How it works": the full tour, from the tab on screen. */
  function requestTour() {
    hideTourStep();
    beginTour(false);
  }

  function runTourEffect(effect: TourEffect, auto: boolean) {
    switch (effect.type) {
      case "switchTab":
        showView(effect.to);
        return;
      case "fillSample":
      case "match": {
        const kind = effect.type === "fillSample" ? "fill" : "match";
        setReplyCommand((prev) => ({ kind, n: (prev?.n ?? 0) + 1 }));
        return;
      }
      case "acceptClear":
        replyAction({ type: "acceptClear" });
        return;
      case "useReply": {
        const action = effective && tourConflictAction(replies, effective);
        if (action) replyAction(action);
        return;
      }
      case "navigate":
        window.location.assign(effect.href);
        return;
      case "ended":
        hideTourStep();
        // A skip at any step (auto or replay) turns off every automatic overlay; see recordTourEnd.
        recordTourEnd(browserStorage(), { auto, completed: effect.completed });
        return;
    }
  }

  function sendTourEvent(event: TourEvent) {
    const current = tourRef.current;
    if (!current) return;
    const { state, effects } = advanceTour(current, event);
    if (state !== current) setTour(state);
    for (const effect of effects) runTourEffect(effect, current.auto);
  }
  // Effects (and the driver.js buttons they create) see the latest tour, text and replies through these.
  const onTourEvent = useEffectEvent((event: TourEvent) => sendTourEvent(event));
  const autoStartTour = useEffectEvent(() => beginTour(true));

  // The first time any brief's Review tab is shown in this browser, once the brief is on screen
  // (never during "Opening the example…": that is the landing page). Remembered before it runs.
  useEffect(() => {
    if (view !== "review" || !result || loading || tourRef.current) return;
    if (!autoTour.shouldStart(browserStorage(), { notour })) return;
    autoTour.started(browserStorage());
    // Starting the tour is this effect's outcome: the first step shows after the next render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    autoStartTour();
  }, [view, result, loading, notour]);

  // Shows the current step once its tab has rendered (two frames). A step whose element is missing is passed over.
  const shownTour = useRef<TourState | null>(null);
  useEffect(() => {
    if (!tour || shownTour.current === tour) return;
    const step = tour.steps[tour.index];
    if (step.tab !== view) {
      // The tour moved to another tab's steps (a step there was skipped): open that tab first.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      showView(step.tab);
      return;
    }
    let cancelled = false;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        if (cancelled) return;
        shownTour.current = tour;
        const action = step.action;
        const shown = showTourStep(step, {
          primary: action.kind === "next" ? "Next" : action.label,
          onPrimary: () => onTourEvent({ type: "primary" }),
          secondary: action.kind === "finish" ? action.closeLabel : undefined,
          onClose: () => onTourEvent({ type: "close" }),
        });
        if (!shown) onTourEvent({ type: "missing" });
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [tour, view]);

  // A reply was matched (by the visitor, or by "Match it for me"): the waiting step moves on.
  const replyCount = useRef(replies.texts.length);
  useEffect(() => {
    const before = replyCount.current;
    replyCount.current = replies.texts.length;
    if (replies.texts.length > before) onTourEvent({ type: "matched" });
  }, [replies.texts.length]);

  // Leaving the page (another brief, My briefs): no popover is left behind.
  useEffect(() => () => hideTourStep(), []);

  /** A one-time hint, only once its element is on the page. */
  function hintOnce(hint: Hint) {
    const { anchor, title, text: hintText } = HINT_TEXT[hint];
    if (!document.querySelector(tourSelector(anchor))) return;
    if (takeHint(browserStorage(), hint)) showHint(anchor, title, hintText);
  }

  // After the first reply match: point at the first Accept button.
  useEffect(() => {
    if (replies.texts.length > 0 && view === "reply" && !tour) hintOnce("accept");
  }, [replies.texts.length, view, tour]);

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
      // The example never calls Gemini: its committed precomputed analysis is used (live call if stale).
      const analysis = await analyzeText(input);
      setImportNote(null);
      setImportError(null);
      // Each analysis is a new saved brief, and the open one.
      // The example always reuses its one brief (reset to a fresh run); any other request gets a new one.
      const id = briefIdFor(input);
      persist((s) => createBrief(s, { request: input, analysis }, new Date(), id).store);
      setCurrentId(id);
      setBriefTitle(defaultTitle(input, analysis));
      setResult(analysis);
      setEdits(EMPTY_EDITS);
      setReplies(EMPTY_REPLIES);
      setReplyOpen(false);
      setRestored(false);
      setView("review");
      setMessageCopied(false);
      setBriefOpened(false);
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

  /** "Try an example": the example text fills the box (visible), "Opening the example…", then its precomputed brief. */
  function runExample() {
    if (openingExample || analyzing.current) return;
    void startExample(EXAMPLE_REQUEST, { setText, setOpening: setOpeningExample, analyze });
  }

  function dispatch(action: EditAction) {
    if (!effective) return;
    setEdits((prev) => applyEdit(prev, buildBriefDoc(effective, prev), action));
  }

  /**
   * A chat's "Which one is you?": analyse the same request again with that
   * speaker's lines as context only. The brief keeps its id and title; its
   * edits and matched replies belong to the old reading, so they are reset
   * (after a confirm, when there are any). A failure throws to the selector.
   */
  async function chooseYou(name: string) {
    const hasWork = JSON.stringify(edits) !== JSON.stringify(EMPTY_EDITS) || replies.texts.length > 0;
    if (hasWork && !window.confirm("Analysing again resets your edits and matched replies on this brief. Continue?")) return;
    const analysis = await analyzeText(text, fetch, name);
    setResult(analysis);
    setEdits(EMPTY_EDITS);
    setReplies(EMPTY_REPLIES);
    setMessageCopied(false);
  }

  async function matchClientReply(reply: string) {
    if (!result || !effective || !doc) return;
    const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
    const questions = matchContext(effective, (id) => shown.get(id));
    if (questions.length === 0) throw new Error("There are no open questions to match this reply against.");
    const matched = await matchText(reply, questions, replies.sentences.length + 1);
    setReplies((prev) => addMatchResult(prev, effective, reply, matched));
  }

  function replyAction(action: ReplyAction) {
    if (!result) return;
    const changed = applyReplyAction(replies, result, action) !== replies;
    setReplies((prev) => applyReplyAction(prev, result, action));
    // The guided tour waits on these two (clicked by the visitor, or by its own button).
    if (!changed) return;
    if (action.type === "acceptClear") sendTourEvent({ type: "acceptedClear" });
    if (action.type === "useReply" || action.type === "keepOriginal" || action.type === "choose") sendTourEvent({ type: "conflictChosen" });
  }

  /** The Brief's heading: the saved brief's title, as on My briefs. */
  function renameOpenBrief(title: string) {
    if (!currentId) return;
    persist((s) => renameBrief(s, currentId, title));
    const clean = title.trim().replace(/\s+/g, " ").slice(0, 120);
    if (clean) setBriefTitle(clean);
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
        openingExample={openingExample}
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

  // Reply words on the Review tab: open the Client reply tab at that proposal (unfolding "Reviewed" if it is there).
  const openProposal = (id: string) => {
    showView("reply");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const card = document.getElementById(proposalCardId(id));
        if (!card) return;
        const fold = card.closest("details");
        if (fold) fold.open = true;
        card.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        card.focus({ preventScroll: true });
      }),
    );
  };

  return (
    <div className="flex flex-1 flex-col">
      <AppHeader project={headerTitle(currentId, briefTitle, doc)} view={view} onView={showView} onNewRequest={startOver} onHowItWorks={requestTour} pendingReplies={pending} briefCount={briefCount} />
      <div className="mx-auto flex w-full max-w-[1360px] flex-col px-[3%] pb-16 break-words print:p-0">
        {saveNotice}
        {restoredNotice}
        <div className="flex flex-col gap-8 pt-6 print:gap-0 print:pt-0">
          {/* The step bar leads every tab; each step opens its own tab. */}
          {view === "review" && currentId && bannerDismissed !== currentId && showExampleBanner(browserStorage(), currentId) && (
            <ExampleBanner
              onDismiss={() => {
                dismissExampleBanner(browserStorage(), currentId);
                setBannerDismissed(currentId);
              }}
            />
          )}
          <StepBar active={step} onStep={onStep} pending={pending} />
          {view === "review" && (
            <ReviewScreen
              result={effective}
              doc={doc}
              dispatch={dispatch}
              replySentences={replies.sentences}
              onMessageCopied={messageWasCopied}
              onChooseYou={chooseYou}
              proposals={replies.proposals}
              onOpenProposal={openProposal}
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
                onSampleFilled: () => sendTourEvent({ type: "sampleFilled" }),
                tourCommand: replyCommand,
              }}
            />
          )}
          {view === "brief" && (
            <BriefScreen
              result={effective}
              doc={doc}
              edits={edits}
              dispatch={dispatch}
              // The same title as the header; renaming it here renames the saved brief (My briefs too).
              title={headerTitle(currentId, briefTitle, doc)}
              onRename={renameOpenBrief}
              date={new Date()}
              replies={replies}
              pendingReplies={pending}
              onMatchReply={() => {
                setView("reply");
                setReplyOpen(true);
              }}
              onMessageCopied={messageWasCopied}
              history={times ? buildDecisionHistory(times, replies) : undefined}
            />
          )}
        </div>
      </div>
    </div>
  );
}
