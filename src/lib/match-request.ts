import { z } from "zod";
import { CHECKLIST_DECISIONS } from "./checklist";
import { MAX_REPLY_CHARS, MIN_REPLY_CHARS } from "./reply";

const MAX_QUESTIONS = 60;

/**
 * The /api/match-reply body. Keeps every MatchQuestion flag: settled, dormant
 * (a decision not in the brief yet) and isNew (the NEW entry). Zod drops
 * unknown keys, so a missing flag here turns those entries into "open
 * questions" on the server.
 */
export const matchRequestSchema = z.object({
  reply: z
    .string({ error: "Field \"reply\" must be a string" })
    .max(MAX_REPLY_CHARS, { error: `Reply must be at most ${MAX_REPLY_CHARS} characters` })
    .refine((t) => t.trim().length >= MIN_REPLY_CHARS, { error: "Paste the client's reply first" }),
  questions: z
    .array(
      z.object({
        id: z.string().min(1).max(20),
        decision: z.enum(CHECKLIST_DECISIONS),
        text: z.string().min(1).max(500),
        state: z.enum(["Settled", "Unclear", "Missing", "Dormant"]),
        evidence: z
          .array(
            z.object({
              sentenceId: z.string().max(20),
              quote: z.string().max(1000),
              status: z.enum(["Confirmed", "Unclear", "OutOfScope", "Rejected", "Superseded"]),
            }),
          )
          .max(20),
        settled: z.boolean().optional(),
        dormant: z.boolean().optional(),
        isNew: z.boolean().optional(),
      }),
    )
    .min(1, { error: "There are no open questions to match" })
    .max(MAX_QUESTIONS),
  firstSentence: z.number().int().min(1).max(10_000).default(1),
});
