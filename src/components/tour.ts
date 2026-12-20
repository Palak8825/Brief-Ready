"use client";

import { driver, type Config, type Driver, type DriveStep } from "driver.js";
import "driver.js/dist/driver.css";
import { presentSteps, tourSelector, type TourStep } from "@/lib/tour";

/** driver.js adapter: browser only. Content and rules live in lib/tour.ts. */

let active: Driver | null = null;

const media = (query: string) => typeof window !== "undefined" && window.matchMedia(query).matches;
/** Phones: the popover goes above or below the element, never beside it (it would leave the screen). */
const narrow = () => media("(max-width: 639px)");

function baseConfig(): Config {
  const still = media("(prefers-reduced-motion: reduce)");
  return {
    animate: !still,
    smoothScroll: !still,
    // The element is scrolled into view before the popover is placed.
    scrollIntoView: { block: "center" },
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
    element: tourSelector(step.anchor),
    popover: {
      title: step.title || undefined,
      description: step.description,
      ...(narrow() && { side: "bottom", align: "center" }),
    },
  };
}

/**
 * Starts the tour on the steps whose anchors are on the page. Returns false
 * when none are (nothing to show).
 */
export function startTour(steps: readonly TourStep[]): boolean {
  const present = presentSteps(steps, (selector) => document.querySelector(selector) !== null);
  if (present.length === 0) return false;
  active?.destroy();
  const tour = driver({
    ...baseConfig(),
    steps: present.map(toDriveStep),
    showProgress: true,
    progressText: "{{current}} of {{total}}",
    showButtons: ["next", "previous"],
    nextBtnText: "Next",
    prevBtnText: "Back",
    doneBtnText: "Done",
    onPopoverRender: (popover, { driver: d }) => {
      if (d.isLastStep()) return;
      const skip = document.createElement("button");
      skip.type = "button";
      skip.className = "br-tour-skip";
      skip.textContent = "Skip tour";
      skip.addEventListener("click", () => d.destroy());
      popover.footerButtons.prepend(skip);
    },
    onDestroyed: () => {
      active = null;
    },
  });
  active = tour;
  tour.drive();
  return true;
}

/** One popover on one element, with "Got it". False if the element is missing or the tour is running. */
export function showHint(anchor: string, text: string): boolean {
  if (active?.isActive()) return false;
  if (!document.querySelector(tourSelector(anchor))) return false;
  const hint = driver({
    ...baseConfig(),
    steps: [toDriveStep({ anchor, title: "", description: text })],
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
