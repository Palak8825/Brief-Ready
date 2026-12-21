import { describe, expect, it } from "vitest";
import { isOptionWord, STYLE_OPTIONS_FOLLOW_UP, styleChoice, VISUAL_STYLE_QUESTION } from "./style";

describe("visual-style question", () => {
  it("the agreed wording", () => {
    expect(VISUAL_STYLE_QUESTION).toBe(
      "Which feel suits you best? 1) Clean and minimal 2) Warm and friendly 3) Bold and colourful 4) Not sure: I'll suggest 2–3 options for you to pick from. Any website you like also helps.",
    );
    expect(STYLE_OPTIONS_FOLLOW_UP).toBe("I'll send 2–3 style options to choose from.");
  });

  it.each([
    ["2", "Warm and friendly"],
    ["2)", "Warm and friendly"],
    ["Option 3", "Bold and colourful"],
    ["number 1.", "Clean and minimal"],
    ["#1", "Clean and minimal"],
    ["The second one", "Warm and friendly"],
    ["I'd go with the third option", "Bold and colourful"],
    ["option two please", "Warm and friendly"],
  ])("a number answers it: %s → %s", (text, option) => {
    expect(styleChoice(text)).toEqual({ kind: "option", option, byNumber: true });
  });

  it.each([
    ["Clean and minimal, please", "Clean and minimal"],
    ["Something warm and friendly", "Warm and friendly"],
    ["We like bold and colorful", "Bold and colourful"],
    ["Minimalist", "Clean and minimal"],
  ])("the option words answer it: %s → %s", (text, option) => {
    expect(styleChoice(text)).toEqual({ kind: "option", option, byNumber: false });
  });

  it.each(["You decide", "You can suggest something", "Up to you", "4", "Option 4", "Not sure", "I don't know"])(
    "leaving it to you is delegation: %s",
    (text) => {
      expect(styleChoice(text)?.kind).toBe("delegated");
    },
  );

  it("several options, or none, are not a choice: the usual checks apply", () => {
    expect(styleChoice("Clean but bold")).toBeNull();
    expect(styleChoice("Something modern")).toBeNull();
    expect(styleChoice("We have 2 shops")).toBeNull();
  });

  it("option words", () => {
    expect(["clean", "minimal", "warm", "friendly", "bold", "colourful", "colorful"].every(isOptionWord)).toBe(true);
    expect(isOptionWord("modern")).toBe(false);
  });
});
