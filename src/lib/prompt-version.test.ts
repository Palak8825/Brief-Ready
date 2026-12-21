import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FREELANCER_NOTE, SYSTEM_INSTRUCTION } from "./prompt";
import { PROMPT_VERSION } from "./prompt-version";
import { geminiMatchSchema, MATCH_INSTRUCTION } from "./reply-match";
import { geminiReviewSchema, REVIEW_INSTRUCTION } from "./review";
import { geminiResponseSchema } from "./schema";

const fingerprint = createHash("sha256")
  .update(
    JSON.stringify([SYSTEM_INSTRUCTION, FREELANCER_NOTE, geminiResponseSchema, REVIEW_INSTRUCTION, geminiReviewSchema, MATCH_INSTRUCTION, geminiMatchSchema]),
  )
  .digest("hex")
  .slice(0, 16);

describe("PROMPT_VERSION", () => {
  it("is bumped whenever a prompt or response schema changes (then update the fingerprint here)", () => {
    // If this fails, you changed a prompt: bump PROMPT_VERSION so cached results made
    // with the old wording are not served, and copy the new fingerprint below.
    expect({ PROMPT_VERSION, fingerprint }).toEqual({ PROMPT_VERSION: "2g-1", fingerprint: "fac43cb9251c86e2" });
  });
});
