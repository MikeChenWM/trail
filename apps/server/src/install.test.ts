// The install script, run as `curl … | sh` runs it, in a home of its own: what it links, what it prints,
// and that it changes no file of the person's.
import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installScript } from "./install";

const URL = "https://trail.example";

describe("the install script", () => {
  let root: string;
  let home: string;
  let tools: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "trail-install-"));
    home = join(root, "home");
    tools = join(root, "tools");
    mkdirSync(home);
    mkdirSync(tools);
    // What it downloads, and the commands it runs: curl hands out a CLI that only says what it was asked.
    writeFileSync(join(root, "trail.mjs"), `console.log(process.argv.includes("--version") ? "0.0.0" : "ran " + process.argv.slice(2).join(" "));\n`);
    writeFileSync(join(tools, "curl"), `#!/bin/sh\nwhile [ "$1" != -o ]; do shift; done\ncp "${join(root, "trail.mjs")}" "$2"\n`, { mode: 0o755 });
    symlinkSync(process.execPath, join(tools, "node"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** Runs it with no terminal (as an agent does), with these folders on PATH besides the system's. */
  const install = (path: string[], env: Record<string, string> = {}) =>
    new Promise<string>((resolve, reject) => {
      // Its own session: no terminal to sign in at, so it only says how.
      const sh = spawn("sh", ["-c", installScript(URL)], {
        detached: true,
        env: { HOME: home, PATH: [...path, tools, "/usr/bin", "/bin"].join(":"), SHELL: "/bin/bash", ...env },
      });
      let out = "";
      sh.stdout.on("data", (b) => (out += b));
      sh.stderr.on("data", (b) => (out += b));
      sh.on("error", reject);
      sh.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`exit ${code}: ${out}`))));
    });

  it("shows how to sign in, with the choices in plain sight", async () => {
    const out = await install([]);
    const bin = join(home, ".local/bin/trail");
    expect(out).toContain(`${bin} login --server ${URL}\n      as you; also adds Trail's rules`);
    expect(out).toContain(`${bin} login --server ${URL} --no-rules\n`);
    expect(out).toContain(`${bin} login --server ${URL} --agent <client>\n      on a machine an agent has to itself`);
    expect(out).not.toContain("ran login");
  });

  it("links trail from a folder of the person's on PATH, so it runs at once", async () => {
    const mine = join(home, ".npm-global/bin");
    mkdirSync(mine, { recursive: true });
    const out = await install([mine]);
    expect(out).toContain(`Linked it from ${mine}, which is on your PATH`);
    expect(readlinkSync(join(mine, "trail"))).toBe(join(home, ".local/bin/trail"));
    expect(out).toContain(`  trail login --server ${URL}\n`);
    expect(out).not.toContain("One thing left");
  });

  it("never replaces a trail that's there, nor links into a version manager's shims", async () => {
    const shims = join(home, ".pyenv/shims");
    const other = join(home, "bin");
    mkdirSync(shims, { recursive: true });
    mkdirSync(other);
    writeFileSync(join(other, "trail"), "someone else's\n");
    const out = await install([shims, other]);
    expect(existsSync(join(shims, "trail"))).toBe(false);
    expect(readFileSync(join(other, "trail"), "utf8")).toBe("someone else's\n");
    expect(lstatSync(join(other, "trail")).isSymbolicLink()).toBe(false);
    expect(out).not.toContain("Linked it");
  });

  it("where nothing on PATH is theirs to write, names it by its full path and changes no startup file", async () => {
    writeFileSync(join(home, ".bashrc"), "# theirs\n");
    const out = await install([]);
    const bin = join(home, ".local/bin/trail");
    expect(out).toContain(`Your shell doesn't find trail yet: run it as ${bin}`);
    expect(out).toContain(
      `One thing left: trail isn't on your PATH yet. Run this line:\n  echo 'export PATH="${join(home, ".local/bin")}:$PATH"' >> ${home}/.bash`,
    );
    expect(out).toContain(`Until then: ${bin}`);
    expect(readFileSync(join(home, ".bashrc"), "utf8")).toBe("# theirs\n");
  });

  it("says a new login is enough where the profile adds ~/.local/bin", async () => {
    writeFileSync(join(home, ".profile"), 'if [ -d "$HOME/.local/bin" ] ; then\n    PATH="$HOME/.local/bin:$PATH"\nfi\n');
    const out = await install([]);
    expect(out).toContain(`your ~/.profile adds ${join(home, ".local/bin")} to your PATH at login, so log in again.`);
    expect(out).not.toContain("Run this line");
  });
});
