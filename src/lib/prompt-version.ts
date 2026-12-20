/**
 * Part of every result-cache key. Bump it whenever a prompt or a model
 * response schema changes (extraction, review or match), so no result made
 * with the old wording is served. prompt-version.test.ts fails until you do.
 */
export const PROMPT_VERSION = "2f-6";
