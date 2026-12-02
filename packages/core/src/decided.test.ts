import { describe, expect, it } from "vitest";
import { isPlaceholder, keptWords, wordsProblem, wordsWarning } from "./index";

const code = (c: string) => expect.objectContaining({ code: c });

describe("what an agent writes for a person's decision", () => {
  it("is their words, the question it asked them, and its own summary in a line", () => {
    const w = { said: "是的", asked: "只建项目，挂靠的代码先不做？", summary: "只建项目，不上挂靠代码" };
    expect(wordsProblem(w)).toBeNull();
    expect(keptWords(w)).toEqual(w);
  });

  it("asks for the question outside an approval, and lets the approval's own question stand at one", () => {
    expect(wordsProblem({ said: "是的", summary: "只建项目" })).toEqual(code("words_missing"));
    expect(wordsProblem({ said: "是的", summary: "通过" }, { atApproval: true })).toBeNull();
    expect(keptWords({ said: "是的", summary: "通过" })).toEqual({ said: "是的", asked: null, summary: "通过" });
  });

  it("tells only a CLI older than the server's to upgrade for --asked and --summary", () => {
    const missing = { said: "是的", asked: "关掉？" };
    expect(wordsProblem(missing)).toEqual(expect.objectContaining({ message: expect.not.stringContaining("trail upgrade") }));
    expect(wordsProblem(missing, { cliBehind: true })).toEqual(expect.objectContaining({ message: expect.stringContaining("Run: trail upgrade") }));
  });

  it("takes words said unasked as such", () => {
    expect(wordsProblem({ said: "以后都用中文", asked: "none", summary: "用中文" })).toBeNull();
    expect(keptWords({ said: "以后都用中文", asked: "None", summary: "用中文" })?.asked).toBeNull();
  });

  it("always needs the summary, and keeps it as one line", () => {
    expect(wordsProblem({ said: "ship it", asked: "Ship it now?" })).toEqual(code("words_missing"));
    const w = { said: "ship it", asked: "Ship it now?", summary: "Ship now.\n  And tell Sam." };
    expect(wordsProblem(w)).toBeNull();
    expect(keptWords(w)?.summary).toBe("Ship now. And tell Sam.");
  });

  it("takes an emoji or a symbol as an answer", () => {
    for (const said of ["👍", "✅", "👌🏻", "+1", "→ B"]) expect(wordsProblem({ said, asked: "Ship it?", summary: "Ship" }), said).toBeNull();
  });

  it("refuses Trail's own placeholders and words that only repeat the question", () => {
    for (const said of ["…", "...", "<your person's words>", "  <their words>  ", "<what they decided, in a line>", "?!"])
      expect(wordsProblem({ said, asked: "Ship it?", summary: "Ship" }), said).toEqual(code("words_unclear"));
    expect(wordsProblem({ said: "ok", asked: "<the question>", summary: "Ship" })).toEqual(code("words_unclear"));
    expect(wordsProblem({ said: "ok", asked: "Ship it?", summary: "<what they decided>" })).toEqual(code("words_unclear"));
    expect(wordsProblem({ said: "Ship it?", asked: "Ship it?", summary: "Ship" })).toEqual(code("words_unclear"));
  });

  it("keeps real words that happen to hold angle brackets or punctuation", () => {
    expect(isPlaceholder("把 <Button> 改成蓝色")).toBe(false);
    expect(isPlaceholder("好！")).toBe(false);
    expect(isPlaceholder("ok")).toBe(false);
  });

  it("takes no question or summary without the words", () => {
    expect(wordsProblem({})).toBeNull();
    expect(wordsProblem({ summary: "Ship" })).toEqual(code("words_missing"));
  });

  // A guess from the words, so a warning: a summary that only repeats the person's words says nothing of what they decided.
  it("warns, never refuses, a summary that only repeats their words", () => {
    for (const [said, summary] of [
      ["👍", "👍"],
      ["Yes.", "yes"],
      ["发布吧", "发布吧！"],
    ]) {
      expect(wordsProblem({ said, summary }, { atApproval: true }), said).toBeNull();
      expect(wordsWarning({ said, summary }), said).toMatch(/only repeats their words/);
    }
    expect(wordsWarning({ said: "yes", summary: "Release v2 now" })).toBeNull();
    expect(wordsWarning({ said: "yes" })).toBeNull();
  });
});
