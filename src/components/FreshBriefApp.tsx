"use client";

import { useRouter } from "next/navigation";
import BriefApp from "@/components/BriefApp";

/**
 * With Cache Components, Next keeps "/" alive (React Activity) when you go to
 * My briefs and back, so BriefApp's state would survive a Link to /?new or
 * /?brief=<id>. Keyed on bfcacheId, it starts fresh on every Link navigation
 * and keeps its state on browser Back/Forward. Nothing is lost either way:
 * the open brief autosaves.
 */
export default function FreshBriefApp() {
  const { bfcacheId } = useRouter();
  return <BriefApp key={bfcacheId} />;
}
