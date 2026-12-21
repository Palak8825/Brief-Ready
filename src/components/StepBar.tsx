"use client";

import { monoLabel } from "@/components/ui";
import { stepDisplay, STEPS, type Step } from "@/lib/steps";

/**
 * "What happens next": four steps, the active one highlighted with a one-line
 * hint. Sticky from md up; on phones only numbered dots and the active label.
 */
export function StepBar({ active, onStep, pending = 0 }: { active: Step; onStep: (step: Step) => void; /** Proposals still waiting for a decision. */ pending?: number }) {
  const current = { ...STEPS[active - 1], label: stepDisplay(active, active, pending).label };
  return (
    <nav
      aria-label="What happens next"
      data-tour="steps"
      className="z-10 -mx-[3%] border-b border-line bg-paper/95 px-[3%] py-3 backdrop-blur-sm md:sticky md:top-0 print:hidden"
    >
      <p className={`${monoLabel} text-muted`}>What happens next</p>
      <ol className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-1">
        {STEPS.map(({ step }) => {
          const { state, label } = stepDisplay(step, active, pending);
          return (
            <li key={step} className="flex items-center gap-1">
              <button
                type="button"
                data-step={step}
                data-state={state}
                aria-current={state === "active" ? "step" : undefined}
                aria-label={`Step ${step} of 4: ${label}${state === "done" ? ", done" : ""}`}
                className="flex min-h-11 items-center gap-2 rounded-lg px-1.5 text-left hover:bg-field"
                onClick={() => onStep(step)}
              >
                <span
                  aria-hidden
                  className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full font-mono text-sm font-semibold ${
                    state === "active"
                      ? "bg-teal text-paper"
                      : state === "done"
                        ? "border border-teal text-teal"
                        : "border border-line-strong text-muted"
                  }`}
                >
                  {state === "done" ? "✓" : step}
                </span>
                <span
                  aria-hidden
                  className={`hidden text-[15px] sm:inline ${state === "active" ? "font-semibold text-ink" : "text-body"}`}
                >
                  {label}
                </span>
              </button>
              {step < 4 && (
                <span aria-hidden className="text-muted">
                  →
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <p className="mt-1 text-sm text-body" aria-live="polite">
        <span className="font-semibold text-ink sm:hidden">{current.label}: </span>
        {current.hint}
      </p>
    </nav>
  );
}
