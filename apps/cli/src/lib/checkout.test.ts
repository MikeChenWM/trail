import { homedir } from "node:os";
import { join } from "node:path";
import type { Project } from "@trail/core";
import { describe, expect, it } from "vitest";
import { codeProjectFor, isCheckout } from "./checkout.ts";

const project = (slug: string, repo: string | null, kinds = ["task", "bug"]) =>
  ({
    slug,
    name: slug,
    repo,
    is_default: slug === "general",
    kinds: kinds.map((k) => ({ key: k, name: k[0]!.toUpperCase() + k.slice(1) })),
  }) as unknown as Project;

describe("which project a checkout is the code of", () => {
  const at = { remote: "github.com/acme/app", root: join(homedir(), "code", "app") };
  const all = [project("general", null), project("app", "github.com/acme/app", ["task", "spike"]), project("site", "local only: ~/code/site")];

  it("knows a checkout by its remote, or by where it is when it has none", () => {
    expect(isCheckout("https://github.com/acme/app.git", at)).toBe(true);
    expect(isCheckout("local only: ~/code/app", { remote: null, root: at.root })).toBe(true);
    expect(isCheckout("local only: ~/code/app/", { remote: null, root: at.root })).toBe(true);
    expect(isCheckout("local only: ~/code/site", at)).toBe(false);
    expect(isCheckout("github.com/acme/app", null)).toBe(false);
  });

  it("files a record in that project when it has the kind, in the one that has it otherwise, else still there", () => {
    expect(codeProjectFor(all, at, undefined)?.slug).toBe("app");
    expect(codeProjectFor(all, at, "Spike")?.slug).toBe("app");
    expect(codeProjectFor(all, at, "bug")?.slug).toBe("general");
    expect(codeProjectFor([...all, project("notes", null, ["report"])], at, "report")?.slug).toBe("notes");
    // none, or several but not the default, have it: it stays, and the refusal says where it is
    expect(codeProjectFor(all, at, "report")?.slug).toBe("app");
    expect(codeProjectFor([...all, project("a", null, ["report"]), project("b", null, ["report"])], at, "report")?.slug).toBe("app");
    expect(codeProjectFor(all, { remote: "github.com/acme/other", root: null }, undefined)).toBeUndefined();
    // gone by the time it's sent: the default
    expect(
      codeProjectFor(
        all.filter((p) => p.slug !== "app"),
        at,
        undefined,
      ),
    ).toBeUndefined();
    // two projects claim it: nothing says which
    expect(codeProjectFor([...all, project("app2", "github.com/acme/app")], at, undefined)).toBeUndefined();
  });
});
