import type { ItemDetail } from "@trail/core";
import { describe, expect, it } from "vitest";
import type { Ctx } from "./context.ts";
import { askLines, belongsLine, filedLine, handoff } from "./record.ts";

const ctx = { identity: { name: "default", url: "https://trail.example.com", token: "x" } } as unknown as Ctx;
const at = (to: string) => ({ action: "move", to: { key: to, name: to, type: "active" } });
const item = {
  key: "A-7",
  title: "Fix the sign-in redirect",
  stage: { key: "shipped", name: "Shipped, to verify", type: "waiting" },
  project: { slug: "app", name: "General" },
  last: { note: "Verify the fix? I'd approve it." },
  result: null,
  links: [],
  actions: [
    { ...at("verified"), action: "approve", to: { key: "verified", name: "Verified", type: "done" }, said_required: true },
    { ...at("in-progress"), action: "send_back", to: { key: "in-progress", name: "In progress", type: "active" }, said_required: true },
  ],
} as unknown as ItemDetail;

describe("handoff", () => {
  it("is in Trail's English when the person's language isn't known", () => {
    const h = handoff(ctx, item, [], null);
    expect(h.language).toBe("en");
    expect(h.message).toBe(
      [
        'A-7 "Fix the sign-in redirect" needs your approval at "Shipped, to verify" (General).',
        "Verify the fix? I'd approve it.",
        "See it: https://trail.example.com/r/A-7 (any device) · trail://item/A-7 (the app)",
        'Approve: it goes to "Verified". Send back: say what\'s wrong, it goes back to "In progress" and I work from that.',
      ].join("\n"),
    );
  });

  it("is in the person's language, the names Trail gave things too, and the agent's note as written", () => {
    const h = handoff(ctx, item, [], { tag: "zh-CN", name: "简体中文" });
    expect(h.language).toBe("zh-CN");
    const [first, note, see, answers] = h.message.split("\n");
    expect(first).toContain("A-7");
    expect(first).toContain("Fix the sign-in redirect");
    expect(first).not.toMatch(/waits for you|Shipped|General/);
    expect(note).toBe("Verify the fix? I'd approve it.");
    expect(see).toContain("https://trail.example.com/r/A-7");
    expect(see).not.toMatch(/See it|any device|the app/);
    expect(answers).not.toMatch(/Yes:|Verified|In progress/);
  });

  it("stays in English for a language Trail has no words in, and tells the agent to say it in theirs", () => {
    const he = { tag: "he", name: "Hebrew" } as const;
    expect(handoff(ctx, item, [], he).language).toBe("en");
    expect(askLines(ctx, item, [], he)[0]).toMatch(/in Hebrew:$/);
    expect(askLines(ctx, item, [], { tag: "zh-CN", name: "Chinese" })[0]).toMatch(/as it is \(Trail's lines around your note are in Chinese, theirs\):$/);
    expect(askLines(ctx, item, [], { tag: "en-GB", name: "English (UK)" })[0]).toMatch(/, as it is:$/);
  });

  it("says where a record likely belongs in the message's language", () => {
    expect(filedLine(item, { slug: "site", name: "Site", because: "title" }, "en")).toBe(
      "It's filed in General, but its title names Site: it likely belongs in Site.",
    );
    expect(filedLine(item, { slug: "site", name: "Site", because: "checkout" }, "ja")).not.toMatch(/filed in|General/);
  });

  it("tells an agent where a record likely belongs, and both ways while nobody knows whether it changes code", () => {
    const at = { key: "T-14", stage: { type: "active" }, project: { name: "General" } };
    expect(belongsLine(at, { slug: "site", name: "Site", because: "checkout" })).toEqual([
      "Filed in General, likely Site's (its work ran in Site's checkout). Say so plainly; move it: trail edit T-14 --project site.",
    ]);
    expect(belongsLine(at, { slug: "site", name: "Site", because: "checkout", or: { slug: "general", name: "General" } })).toEqual([
      "Filed in General; its work ran in Site's checkout. Site's if it changes code: trail edit T-14 --project site; if not, it stays in General.",
    ]);
  });
});
