/**
 * Getting the brief out: what the copy toast says, and the names of the
 * downloaded files. Pure; the browser parts are in components/export.ts.
 */

import type { ReplyState } from "@/lib/reply";

export const BRIEF_COPY_HINT = "Paste into email, Google Docs or Notion.";
export const BRIEF_COPIED_TOAST = "Brief copied. Paste it anywhere.";

/** "Sweet Crumbs Bakery website" → "sweet-crumbs-bakery-website"; empty names fall back to "project". */
export function fileSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug || "project";
}

/** The .md file's name, and the print dialog's suggested PDF name (from the page title). */
export const briefFileName = (project: string) => `${fileSlug(project)}-brief.md`;
export const briefPrintTitle = (project: string) => `${project.trim() || "Project"} brief`;

/** Replies with at least one accepted update: the brief's header names them as a source. */
export function acceptedReplyCount(replies: Pick<ReplyState, "proposals">): number {
  return new Set(replies.proposals.filter((p) => p.state === "accepted").map((p) => p.round)).size;
}

/** "From the client’s message", then "… and 2 client replies" once a reply update is accepted. */
export function briefSourceLine(acceptedReplies: number): string {
  if (acceptedReplies <= 0) return "From the client’s message";
  return `From the client’s message and ${acceptedReplies} client ${acceptedReplies === 1 ? "reply" : "replies"}`;
}
