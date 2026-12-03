// trail doctor: what on this machine keeps agents from using Trail.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { AGENT_TOOLS, clientLabel, WORDS_FLAGS } from "@trail/core";
import { findAgentTools, RULES_LINE } from "../agentRules.ts";
import { loadConfig, type Profile, resolveProfile } from "../config.mjs";
import type { Ctx } from "../lib/context.ts";
import { pad, print } from "../lib/format.ts";
import { baseRef, git } from "../lib/git.ts";
import { call } from "../lib/http.ts";
import { agentProfileName } from "../lib/identity.ts";
import { serverHasNewer } from "../lib/update.ts";
import { APP_DOWNLOAD, FROM_APP, FROM_PREVIEW, VERSION } from "../lib/version.ts";
import * as outbox from "../outbox.ts";

/** `trail doctor`: this machine's sign-in, server, agents and git. Agent CLIs are only asked their version: no sign-in, no session. */
export async function doctor(ctx: Ctx) {
  type Check = { name: string; ok: boolean | null; detail: string };
  const checks: Check[] = [];
  const add = (name: string, ok: boolean | null, detail: string) => checks.push({ name, ok, detail });

  add("Trail", true, FROM_APP ? `${VERSION}, from the Trail app (Node ${process.versions.node})` : `${VERSION} on Node ${process.versions.node}`);
  const person = resolveProfile(ctx.opt.profile);
  if (!person) add("Signed in", false, "No sign-in on this machine. Run: trail login --server <server>");
  else {
    const health = await fetch(new URL("/api/health", person.url))
      .then((r) => (r.ok ? (r.json() as Promise<{ cli_version: string | null }>) : null))
      .catch(() => null);
    if (!health) add("Server", false, `Can't reach ${person.url}`);
    else {
      add("Server", true, person.url);
      if (serverHasNewer(VERSION, health.cli_version, FROM_APP))
        add(
          "Up to date",
          false,
          FROM_PREVIEW
            ? `The server runs ${health.cli_version}. This CLI came with a preview of the Trail app; a newer app: ${APP_DOWNLOAD}`
            : FROM_APP
              ? `The server runs ${health.cli_version}. The Trail app updates itself, and this CLI with it`
              : `The server hands out ${health.cli_version}. Run: trail upgrade`,
        );
      const me = await call<{ name: string; kind: string; workspace: { name: string } }>(ctx, "GET", "/me", undefined, person).catch((e: Error) => e);
      if (me instanceof Error) add("Signed in", false, `${me.message} Run: trail login --server ${person.url}`);
      else add("Signed in", true, `${me.name} in ${me.workspace.name} (profile ${person.name})`);
    }
  }

  const held = outbox.waiting();
  if (held.length) add("Outbox", null, `${held.length} new record${held.length === 1 ? "" : "s"} waiting to be sent: trail outbox`);

  // Agents run `trail` by name, so a shell that can't find it leaves them without it, and one that finds
  // another install runs that one, not this.
  const onPath = spawnSync("sh", ["-c", "command -v trail"], { encoding: "utf8" });
  const found = onPath.status === 0 ? onPath.stdout.trim() : null;
  const self = process.argv[1] ? realOf(process.argv[1]) : null;
  if (!found) add("On PATH", false, "No `trail` on PATH, so agents here can't run it. Add its folder to PATH (the installer says which)");
  else if (self && !runs(found, self)) add("On PATH", null, `${found} is another trail than this one (${self}); agents here run that one`);
  else add("On PATH", true, found);

  if (!ctx.agent) add("Running inside", null, "no agent: Trail acts as you");
  else {
    // The agent's own sign-in, if it has one: who it's for, and whether it may act.
    const name = person && agentProfileName(ctx.agent, person.name);
    const own: Profile | undefined =
      (person && (loadConfig().profiles?.[person.name]?.agent ? person : name ? loadConfig().profiles?.[name] : undefined)) || undefined;
    const me = own && (await call<{ name: string; owner?: { name: string } | null }>(ctx, "GET", "/me", undefined, own).catch((e: Error) => e));
    if (!own) add("Running inside", true, `${clientLabel(ctx.agent)}: Trail registers it on first use`);
    else if (me instanceof Error) add("Running inside", false, `${clientLabel(ctx.agent)}: ${me.message}`);
    else
      add(
        "Running inside",
        person && own.url !== person.url ? false : true,
        `${clientLabel(ctx.agent)}: Trail acts as ${me!.name}${me!.owner ? `, for ${me!.owner.name}` : ""}${person && own.url !== person.url ? `, on ${own.url} and not ${person.url}. Run: trail login --server ${person.url}` : ""}`,
      );
  }
  const tools = await findAgentTools();
  // On a machine of an agent's own, trail login gave rules to that agent's tool only: any other would act as it.
  const own = person?.agent && person.agent !== "agent" ? person.agent : null;
  for (const t of tools) {
    const theirs = !own || t.client === own;
    const rules = !theirs
      ? `not using Trail: this machine is ${clientLabel(own!)}'s own, so it would act as ${clientLabel(own!)}`
      : t.rules
        ? t.uses_trail
          ? `uses Trail (${t.rules}${t.shares_with?.length ? `, the same file as ${t.shares_with.map(clientLabel).join("/")}'s` : ""})`
          : ctx.agent
            ? `not using Trail: it's your person's call. Ask them; when they say yes: trail rules on ${t.client} ${WORDS_FLAGS}`
            : `not using Trail: trail rules on ${t.client}`
        : t.skill
          ? `${t.uses_trail ? `has Trail's skill (${t.skill})` : `not using Trail: trail rules on ${t.client}`}; no rules file, so add this line to its rules in its settings: ${RULES_LINE}`
          : `not using Trail: no rules file Trail can write to; add this line to its instructions: ${RULES_LINE}`;
    add(clientLabel(t.client), theirs && t.uses_trail ? true : null, `${t.version ?? t.path} · ${rules}`);
  }
  if (!tools.length) add("Agents", null, `None found (${AGENT_TOOLS.map((a) => a.bin).join(", ")}, or their apps)`);

  if (git(["rev-parse", "--is-inside-work-tree"]) === "true") {
    const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]) ?? "?";
    const base = baseRef(ctx.opt.base, branch);
    add(
      "Git",
      base ? true : null,
      base
        ? `${branch}, measured against ${base.replace(/^origin\//, "")} on moves`
        : `${branch}: no base branch found; moves attach only what isn't committed (add --base)`,
    );
  } else add("Git", null, "Not in a git checkout; moves attach no changes");

  const failed = checks.some((c) => c.ok === false);
  print(ctx, { ok: !failed, checks }, () => checks.map((c) => `${c.ok === true ? "✓" : c.ok === false ? "✗" : "·"} ${pad(c.name, 16)} ${c.detail}`).join("\n"));
  if (failed) process.exitCode = 1;
}

function realOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Whether the `trail` at `found` runs `self`: it is it, or a small script that runs it (the installer's, the app's). */
function runs(found: string, self: string): boolean {
  const real = realOf(found);
  if (real === self) return true;
  try {
    if (statSync(real).size > 16_384) return false;
    const text = readFileSync(real, "utf8");
    return text.includes(self) || text.includes(process.argv[1]!);
  } catch {
    return false;
  }
}
