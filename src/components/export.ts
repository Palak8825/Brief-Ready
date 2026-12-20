"use client";

import { briefFileName, briefPrintTitle } from "@/lib/export";

/** Browser only: saves the brief as Markdown through a temporary download link. */
export function downloadMarkdown(project: string, markdown: string): void {
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = briefFileName(project);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Browser only: opens the print dialog ("Save as PDF"). The print stylesheet
 * shows the brief alone; the page title becomes the suggested file name.
 */
export function printBrief(project: string): void {
  const title = document.title;
  document.title = briefPrintTitle(project);
  window.addEventListener("afterprint", () => (document.title = title), { once: true });
  window.print();
}
