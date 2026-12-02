// What an agent writes when it records a person's decision. A person decides; their agent writes it down, so
// what it writes is defined here, once, for every command that takes a person's words (an approval or
// send-back, a comment, a project or its template, a skill, an agent's settings, the person's own
// language and sessions, the workspace's name).
//
// A person's words often only answer the agent's question ("yes", "go with what you suggest"), so a decision
// keeps three things: the question the agent asked, word for word; the person's words, word for word; and the
// agent's summary of what was decided, one line in the person's language, shown first and marked as the
// agent's. The question and the words are the evidence; the summary is how it reads, and says no more than
// the two allow.
import { z } from "zod";

export const SAID_MAX = 2000;
export const ASKED_MAX = 2000;
export const SUMMARY_MAX = 200;

/** How an agent hands on its person's decision, as commands and errors print it; at an approval the approval's question stands. */
export const WORDS_FLAGS = `--said "<their words>" --asked "<your question, word for word>" --summary "<what they decided, in a line>"`;
export const APPROVAL_WORDS_FLAGS = `--said "<their words>" --summary "<what they decided, in a line>"`;

/** The fields every input that takes a person's words carries. `asked: "none"`: they said it unasked. */
export const personWords = {
  said: z.string().trim().min(1).max(SAID_MAX).optional(),
  asked: z.string().trim().min(1).max(ASKED_MAX).optional(),
  summary: z.string().trim().min(1).max(SUMMARY_MAX).optional(),
};
export type PersonWordsInput = { said?: string; asked?: string; summary?: string };

/** A person's decision as it's kept: on whichever event records it, beside what that event is about. */
export interface PersonWords {
  said: string;
  /** The question they answered, as the agent asked it; null when they said it unasked, or at an approval, whose question it answers. */
  asked: string | null;
  /** The agent's, not theirs. */
  summary: string;
}

/** What's missing from or wrong with a person's words, as an agent gave them. */
export type WordsProblem = { code: "words_missing" | "words_unclear"; message: string };

/**
 * A placeholder Trail itself prints where the person's words go ("<your person's words>", "<the question>",
 * "…"), or nothing but punctuation: text an agent copied from a template instead of asking. An emoji or a
 * symbol ("👍", "✅") is an answer.
 */
export function isPlaceholder(text: string): boolean {
  const t = text.trim();
  if (!t || /^[\s\p{P}]*$/u.test(t)) return true;
  return /<[a-z][a-z'’,.|/-]*(?:\s+[a-z'’,.|/-]+)+>/i.test(t);
}

const UPGRADE = " No --asked or --summary in your trail? Run: trail upgrade";

/**
 * Whether an agent's account of its person's decision is complete. `atApproval`: the decision answers the question
 * the record waits at its approval with, so the question needn't be approved again (it may be, when it was asked
 * otherwise). `cliBehind`: the caller's CLI is older than the server's, so it may not know --asked and
 * --summary yet; the CLI checking its own flags never is. Null when it's fine, or when there are no words
 * (whether those are needed is the caller's call).
 */
export function wordsProblem(w: PersonWordsInput, opts: { atApproval?: boolean; cliBehind?: boolean } = {}): WordsProblem | null {
  const upgrade = opts.cliBehind ? UPGRADE : "";
  const unclear = (message: string): WordsProblem => ({ code: "words_unclear", message });
  const missing = (message: string): WordsProblem => ({ code: "words_missing", message });
  if (!w.said) return w.asked || w.summary ? missing(`--asked and --summary go with your person's words: --said "<their words>".`) : null;
  if (isPlaceholder(w.said))
    return unclear(`"${w.said}" is a placeholder, not your person's words. Ask them, and put what they said, as they said it, in --said.`);
  const unasked = w.asked?.toLowerCase() === "none";
  if (!w.asked && !opts.atApproval)
    return missing(
      `Put the question you asked them, word for word, in --asked (or --asked none if they said it unasked): their words often only answer it, and without it nobody can tell later what they decided.${upgrade}`,
    );
  if (w.asked && !unasked && isPlaceholder(w.asked)) return unclear(`"${w.asked}" is a placeholder: put the question you really asked them, word for word.`);
  if (w.asked && w.asked.trim() === w.said.trim()) return unclear("Their words repeat your question: put what they answered in --said.");
  if (!w.summary)
    return missing(
      `Say what they decided in one line, in their language, in --summary: it's shown first, marked as yours, with the question and their words under it, so it says no more than those do.${upgrade}`,
    );
  if (isPlaceholder(w.summary)) return unclear(`"${w.summary}" is a placeholder: say what they decided, in a line of your own.`);
  return null;
}

/** Words as they read: case, spaces and punctuation aside. */
const bare = (s: string) => s.toLowerCase().replace(/[\s\p{P}]+/gu, "");

/**
 * What may be wrong with words wordsProblem lets through: a summary that only repeats the person's words ("👍" for
 * "👍") says nothing of what they decided. A guess from the words, so a warning, never a refusal. Null when fine.
 */
export function wordsWarning(w: PersonWordsInput): string | null {
  if (!w.said || !w.summary || bare(w.summary) !== bare(w.said)) return null;
  return `Your --summary only repeats their words, so it doesn't say what they decided. Kept as it is; next time say what their answer was to, in a line ("Release v2 now").`;
}

/** The words as kept, once wordsProblem has let them through: the summary is one line, its line breaks run together. */
export function keptWords(w: PersonWordsInput): PersonWords | null {
  if (!w.said || !w.summary) return null;
  const asked = w.asked && w.asked.toLowerCase() !== "none" ? w.asked : null;
  return { said: w.said, asked, summary: w.summary.replace(/\s*\n\s*/g, " ").trim() };
}
