import { describe, expect, it } from "vitest";
import { z } from "zod";
import { invalidInput } from "./index";

const words = (schema: z.ZodTypeAny, v: unknown) => {
  const r = schema.safeParse(v);
  return r.success ? null : invalidInput(r.error.issues);
};

describe("invalidInput: a request that doesn't fit, in words", () => {
  it("names the allowed values, never the validator's own words", () =>
    expect(words(z.object({ priority: z.enum(["P0", "P1", "P2", "P3"]) }), { priority: "P5" })).toEqual({
      message: 'priority is P0, P1, P2 or P3, not "P5".',
      fields: ["priority"],
    }));
  it("says what's empty, missing, too long or of the wrong type", () => {
    const s = z.object({ said: z.string().min(1).optional(), title: z.string().max(5), n: z.number().optional() });
    expect(words(s, { said: "", title: "x" })?.message).toBe("said can't be empty.");
    expect(words(s, {})?.message).toBe("title is missing.");
    expect(words(s, { title: "toolong" })?.message).toBe("title holds at most 5 characters.");
    expect(words(s, { title: "x", n: "1" })?.message).toBe("n is a number, not a string.");
  });
  it("keeps what the schema itself says", () =>
    expect(
      words(
        z.object({ a: z.string().optional() }).refine((v) => v.a, "Nothing to change: give a."),
        {},
      ),
    ).toEqual({
      message: "Nothing to change: give a.",
      fields: [],
    }));
  it("never hands on zod's words", () => {
    const r = words(z.object({ url: z.string().url() }), { url: "nope" });
    expect(r?.message).toBe("url isn't a valid url.");
  });
});
