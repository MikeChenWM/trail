// Every package carries the license docs/design.md gives it ("Licenses"): its license file, the same text
// in every folder under that license, and the `license` field in its package.json. A package the section
// doesn't name fails, so a new one is given a license before it lands.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { read, repo } from "./files.ts";

const section = /^### Licenses\n([\s\S]*?)\n### /m.exec(read("docs/design.md"))?.[1] ?? "";
/** The folders a bullet of that section names, written as code: `apps/cli`, `skills/`. */
const named = (bullet: RegExp) =>
  [...(section.split("\n").find((l) => bullet.test(l)) ?? "").matchAll(/`((?:apps|packages|skills)[\w/-]*?)\/?`/g)].map((m) => m[1]!);

const LICENSES = {
  MIT: { folders: named(/^- \*\*What runs on a person's machine is MIT\*\*/), file: "LICENSE", first: "MIT License" },
  "FSL-1.1-ALv2": {
    folders: named(/^- \*\*The server, the pages and the apps are FSL-1\.1-ALv2\*\*/),
    file: "LICENSE.md",
    first: "# Functional Source License, Version 1.1, ALv2 Future License",
  },
} as const;

/** What stays private, under no license, and never goes into the public repository. */
const UNLICENSED = named(/^- \*\*The cloud's website, `apps\/site`, is under no license\*\*/);

/** Every folder pnpm-workspace.yaml makes a package. */
const packages = [...read("pnpm-workspace.yaml").matchAll(/^ {2}- (\w+)\/\*$/gm)].flatMap((m) =>
  readdirSync(join(repo, m[1]!), { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(repo, m[1]!, d.name, "package.json")))
    .map((d) => `${m[1]}/${d.name}`),
);
const holder = /^Copyright 2026 (.+)$/m.exec(read("LICENSE.md"))?.[1];

describe("licenses", () => {
  it("finds what it checks", () => {
    expect(LICENSES.MIT.folders).toEqual(expect.arrayContaining(["apps/cli", "packages/core", "skills"]));
    expect(LICENSES["FSL-1.1-ALv2"].folders.length).toBeGreaterThanOrEqual(4);
    expect(packages.length).toBeGreaterThanOrEqual(6);
    expect(holder).toBeTruthy();
  });

  it("every package is under exactly one of them", () => {
    const all = [...Object.values(LICENSES).flatMap((l) => l.folders), ...UNLICENSED];
    expect(
      packages.filter((p) => all.filter((f) => f === p).length !== 1),
      "Give it a license in design.md's Licenses",
    ).toEqual([]);
  });

  describe.each(Object.entries(LICENSES))("%s", (id, { folders, file, first }) => {
    const texts = folders.map((f) => (existsSync(join(repo, f, file)) ? read(join(f, file)) : ""));

    it.each(folders)("%s carries its license file", (f) => {
      expect(existsSync(join(repo, f, file)), `${f}/${file}`).toBe(true);
      expect(read(join(f, file)).split("\n")[0]).toBe(first);
    });
    it("in the same words everywhere, with the same copyright holder as LICENSE.md", () => {
      expect(new Set(texts).size).toBe(1);
      expect(texts[0]).toMatch(new RegExp(`^Copyright (\\(c\\) )?2026 ${holder}$`, "m"));
    });
    it.each(folders.filter((f) => existsSync(join(repo, f, "package.json"))))("%s's package.json says so", (f) => {
      expect((JSON.parse(read(join(f, "package.json"))) as { license?: string }).license).toBe(id);
    });
    it.each(folders)("LICENSE.md lists %s under it", (f) => {
      expect(read("LICENSE.md")).toMatch(new RegExp(`^\\| \\[\`${f}\`\\]\\(${f}/${file}\\) \\|[^\\n]*\\| ${id} \\|$`, "m"));
    });
  });

  it("what stays private says so, and carries no license file", () => {
    expect(UNLICENSED).toEqual(["apps/site"]);
    for (const f of UNLICENSED.filter((f) => existsSync(join(repo, f, "package.json")))) {
      expect((JSON.parse(read(join(f, "package.json"))) as { license?: string }).license, f).toBe("UNLICENSED");
      expect(
        readdirSync(join(repo, f)).filter((n) => /^licen[cs]e/i.test(n)),
        f,
      ).toEqual([]);
    }
  });

  it("the trademark policy and the contribution terms name the same holder", () => {
    for (const doc of ["TRADEMARK.md", "CONTRIBUTING.md"]) expect(read(doc), doc).toContain(holder!);
  });
});
