"use client";

import { driver, type Config, type Driver, type DriveStep } from "driver.js";
import "driver.js/dist/driver.css";
import { tourScrollTop, tourSelector, type TourStep } from "@/lib/tour";

/** driver.js adapter: browser only. Content and rules live in lib/tour.ts. */

let active: Driver | null = null;

const media = (query: string) => typeof window !== "undefined" && window.matchMedia(query).matches;
/** Phones: the popover goes above or below the element, never beside it (it would leave the screen). */
const narrow = () => media("(max-width: 639px)");

/** The step bar's height while it sticks to the top (md and up); 0 when it scrolls away with the page. */
function stickyBarHeight(): number {
  const bar = document.querySelector<HTMLElement>('[data-tour="steps"]');
  if (!bar || getComputedStyle(bar).position !== "sticky") return 0;
  return bar.getBoundingClientRect().height;
}

/**
 * Scrolls the step's element so it isn't hidden by the sticky step bar: a tall
 * element, or one under the bar, gets its top just below the bar. driver.js
 * then follows the scroll and places the popover.
 */
function scrollForStep(element: Element | undefined, smooth: boolean): void {
  // Floating steps get driver.js's centred placeholder: nothing to scroll to.
  if (!element || element.id === "driver-dummy-element") return;
  const r = element.getBoundingClientRect();
  const top = tourScrollTop({
    top: r.top,
    height: r.height,
    viewportHeight: window.innerHeight,
    scrollY: window.scrollY,
    barHeight: stickyBarHeight(),
  });
  if (top !== null) window.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
}

function baseConfig(): Config {
  const still = media("(prefers-reduced-motion: reduce)");
  return {
    animate: !still,
    smoothScroll: !still,
    // Our own scroll replaces driver.js's (which ignores the sticky step bar).
    scrollIntoView: false,
    onHighlightStarted: (element) => scrollForStep(element, !still),
    allowClose: true, // Esc and a click outside close it
    allowKeyboardControl: true, // ← → move between steps
    focus: "popover", // keyboard focus moves into the popover
    overlayOpacity: 0.55,
    stagePadding: 6,
    stageRadius: 10,
    popoverClass: "br-tour",
  };
}

function toDriveStep(step: TourStep): DriveStep {
  return {
    // A floating step (anchor "") is a centred popover with no highlight.
    ...(step.anchor && { element: tourSelector(step.anchor) }),
    popover: {
      title: step.title,
      description: step.description,
      ...(step.anchor ? step.placement : undefined),
      ...(narrow() && { side: "bottom", align: "center" }),
    },
  };
}

/** The buttons of one guided-tour step. */
export interface StepButtons {
  /** The main button ("Next", "Fill it for me", "Next: the final brief →", "Done. Try your own request →"). */
  primary: string;
  onPrimary: () => void;
  /** The last step's "Close" beside the main button. */
  secondary?: string;
  /** ×, "Skip tour", Esc or a click outside: the visitor ended the tour here. */
  onClose: () => void;
}

/** Closes the step on screen without reporting it as the visitor's choice (the tour moved on). */
export function hideTourStep(): void {
  const current = active;
  if (!current) return;
  quiet = true;
  current.destroy();
  quiet = false;
}

/** True while the visitor ended it; false while code is moving to the next step. */
let quiet = false;

/**
 * Shows one guided-tour step: its element highlighted (it stays clickable, so
 * "Try a sample reply" can be pressed for real), or centred when it floats.
 * Every step has a close (×) and "Skip tour"; returns false when its element
 * isn't on the page.
 */
export function showTourStep(step: TourStep, buttons: StepButtons): boolean {
  const floating = !step.anchor || document.querySelector(tourSelector(step.anchor)) === null;
  if (floating && !step.floating) return false;
  hideTourStep();
  const shown = floating ? { ...step, anchor: "" } : step;
  const tour = driver({
    ...baseConfig(),
    steps: [toDriveStep(shown)],
    showProgress: false,
    showButtons: ["close"],
    onPopoverRender: (popover) => {
      const add = (label: string, className: string, onClick: () => void) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = className;
        b.textContent = label;
        b.addEventListener("click", onClick);
        popover.footerButtons.append(b);
      };
      popover.footerButtons.replaceChildren();
      if (!buttons.secondary) add("Skip tour", "br-tour-skip", () => tour.destroy());
      if (buttons.secondary) add(buttons.secondary, "br-tour-skip", () => tour.destroy());
      add(buttons.primary, "br-tour-primary", buttons.onPrimary);
      popover.footer.style.display = "flex";
    },
    onDestroyed: () => {
      if (active === tour) active = null;
      if (!quiet) buttons.onClose();
    },
  });
  active = tour;
  tour.drive();
  return true;
}

/** One popover on one element, with a title and "Got it". False if the element is missing or the tour is running. */
export function showHint(anchor: string, title: string, text: string): boolean {
  if (active?.isActive()) return false;
  if (!document.querySelector(tourSelector(anchor))) return false;
  const hint = driver({
    ...baseConfig(),
    steps: [toDriveStep({ anchor, title, description: text })],
    showProgress: false,
    showButtons: ["next"],
    doneBtnText: "Got it",
    onDestroyed: () => {
      active = null;
    },
  });
  active = hint;
  hint.drive();
  return true;
}

export const isTourAvailable = (anchor: string) =>
  typeof document !== "undefined" && document.querySelector(tourSelector(anchor)) !== null;
