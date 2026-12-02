// What a request that doesn't fit says: in words an agent acts on (the allowed values, the field to fix),
// never the validator's own ("Invalid enum value. Expected 'P0' | 'P1'…").
import type { ZodIssue } from "zod";

/** "a, b or c". */
const either = (xs: readonly unknown[]) => {
  const s = xs.map(String);
  return s.length > 1 ? `${s.slice(0, -1).join(", ")} or ${s.at(-1)}` : (s[0] ?? "");
};

/** zod's own words, which say nothing about this field: what's said here instead. */
const ZOD_WORDS = /^(Invalid|Required|Expected|String must|Number must|Array must|Unrecognized key)/;

function words(i: ZodIssue, field: string): string {
  const it = field || "The request";
  switch (i.code) {
    case "invalid_enum_value":
      return `${it} is ${either(i.options)}, not "${String(i.received)}".`;
    case "invalid_literal":
      return `${it} is ${JSON.stringify(i.expected)}.`;
    case "invalid_type":
      return i.received === "undefined" ? `${it} is missing.` : `${it} is a ${i.expected}, not a ${i.received}.`;
    case "too_small":
      if (i.type === "string") return Number(i.minimum) <= 1 ? `${it} can't be empty.` : `${it} needs at least ${i.minimum} characters.`;
      if (i.type === "array") return `${it} needs at least ${i.minimum}.`;
      return `${it} is at least ${i.minimum}.`;
    case "too_big":
      if (i.type === "string") return `${it} holds at most ${i.maximum} characters.`;
      if (i.type === "array") return `${it} takes at most ${i.maximum}.`;
      return `${it} is at most ${i.maximum}.`;
    case "unrecognized_keys":
      return `${either(i.keys)} ${i.keys.length > 1 ? "aren't" : "isn't"} taken here.`;
    case "invalid_string":
      if (!ZOD_WORDS.test(i.message)) return field && !i.message.startsWith(field) ? `${field}: ${i.message}` : i.message;
      return typeof i.validation === "string" && i.validation !== "regex" ? `${it} isn't a valid ${i.validation}.` : `${it} isn't in a form that's taken.`;
    case "invalid_union":
      return i.unionErrors[0]?.issues[0] ? words(i.unionErrors[0].issues[0], field) : `${it} isn't in a form that's taken.`;
    default:
      // A message the schema gave says what's wanted; zod's own don't.
      if (ZOD_WORDS.test(i.message)) return `${it} isn't in a form that's taken.`;
      return field && !i.message.startsWith(field) ? `${field}: ${i.message}` : i.message;
  }
}

/** A failed check of a request, as Trail says it: one sentence per field, and the fields, so a caller names its flags. */
export function invalidInput(issues: readonly ZodIssue[]): { message: string; fields: string[] } {
  const fields = [...new Set(issues.map((i) => i.path.join(".")).filter(Boolean))];
  const message = [...new Set(issues.map((i) => words(i, i.path.join("."))))].join(" ");
  return { message, fields };
}
