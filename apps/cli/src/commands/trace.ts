// What a decision was decided from: every decision on a record with the ask it answered, and from a commit
// or a line of code back to the record and the approval that let it ship. Git is read here; only a commit's id and
// subject go to the server, never code.
import { existsSync } from "node:fs";
import { type DecisionTrace, decisionFor, type Item, keysIn, type ShippedBy } from "@trail/core";
import { type Ctx, ref } from "../lib/context.ts";
import { CliError, usage } from "../lib/errors.ts";
import { localTime, print, zoneOf } from "../lib/format.ts";
import { git } from "../lib/git.ts";
import { call } from "../lib/http.ts";
import { webOf } from "../lib/record.ts";

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const COMMITS_SHOWN = 5;

/** Where a decision opens on the record's page. */
const decisionUrl = (ctx: Ctx, key: string, d: Pick<DecisionTrace, "id">) => `${webOf(ctx, key)}#d-${d.id.slice(0, 8)}`;

const WHAT: Record<DecisionTrace["kind"], string> = {
  approved: "approved",
  sent_back: "sent back",
  said: "said",
};

/** One decision and what it was decided from, as a few lines. */
function traceLines(ctx: Ctx, key: string, d: DecisionTrace): string[] {
  const when = (iso: string) => localTime(iso, zoneOf(ctx));
  const where = d.approval ? ` at ${d.approval.name}${d.to ? ` → ${d.to.name}` : ""}` : "";
  const how = d.via ? ` via ${d.via.name}${d.via.alone ? "'s own machine" : ""}` : d.kind === "said" ? "" : " in the app";
  const out = [`${when(d.at)}  ${WHAT[d.kind]}${where} · ${d.person.name}${how}`];
  // The agent's summary first, then the evidence: the question it asked and the person's words (decided.ts).
  if (d.summary) out.push(`  ${d.via?.name ?? "Their agent"}'s summary: ${oneLine(d.summary)}`);
  // At an approval the question is the one asked when the record was brought there.
  const a = d.ask;
  if (a) out.push(`  Asked ${when(a.at)} by ${a.by.name}${a.note ? `: ${oneLine(a.note)}` : ""}`);
  if (d.asked) out.push(`  ${d.via?.name ?? "Their agent"} asked: "${oneLine(d.asked)}"`);
  if (d.words) out.push(d.summary || d.asked ? `  ${d.person.name} said: "${oneLine(d.words)}"` : `  "${oneLine(d.words)}"`);
  if (d.note) out.push(`  ${d.via?.name ?? "Its agent"}'s note: ${oneLine(d.note)}`);
  if (a) {
    const on = [
      a.result ? `result version ${a.result.rev}` : "no result",
      ...(a.pictures.length ? [`${a.pictures.length} ${a.pictures.length === 1 ? "picture" : "pictures"} (${a.pictures.map((f) => f.name).join(", ")})`] : []),
      ...(a.changes
        ? [`${a.changes.commits} ${a.changes.commits === 1 ? "commit" : "commits"} on ${a.changes.branch}${a.changes.head ? ` at ${a.changes.head}` : ""}`]
        : []),
      ...a.links.map((l) => l.url),
    ];
    out.push(`  ${a.kept ? "On" : "On (read from the order of events: asked before Trail kept it)"}: ${on.join(" · ")}`);
    const log = a.changes?.log ?? [];
    out.push(...log.slice(0, COMMITS_SHOWN).map((c) => `    ${c.sha}  ${c.subject}`));
    if (log.length > COMMITS_SHOWN) out.push(`    … ${log.length - COMMITS_SHOWN} more`);
  } else if (d.kind !== "said") out.push("  No question was asked at this approval.");
  if (d.after) {
    const came = [
      ...(d.after.results.length ? [`result version ${d.after.results.join(", ")}`] : []),
      ...(d.after.files ? [`${d.after.files} ${d.after.files === 1 ? "file" : "files"}`] : []),
    ];
    out.push(`  Came after the question, before this: ${came.join(", ")}`);
  }
  out.push(`  ${decisionUrl(ctx, key, d)}`);
  return out;
}

type Traced = { item: Item; decisions: DecisionTrace[] };

/** `trail decisions <ref>`: every decision on one record, oldest first, with what each was decided from. */
export async function onRecord(ctx: Ctx) {
  const res = await call<Traced>(ctx, "GET", `/items/${ref(ctx)}/decisions`);
  print(ctx, res, () => {
    const head = `${res.item.key}  ${res.item.title} · ${res.item.stage.name}`;
    if (!res.decisions.length) return `${head}\nNobody has decided anything on it yet.`;
    return [head, "", ...res.decisions.flatMap((d) => [...traceLines(ctx, res.item.key, d), ""])].join("\n").trimEnd();
  });
}

const FOUND: Record<ShippedBy, string> = {
  commit: "its question carried this commit",
  subject: "its question carried a commit with this subject (rebased since)",
  time: "the first approval asked after this commit; the question doesn't name it",
};

interface Commit {
  sha: string;
  short: string;
  at: string;
  subject: string;
  body: string;
}

/** The commit `target` names: a commit, or the one that last changed a file's line (git blame). */
function commitOf(target: string): Commit {
  if (!git(["rev-parse", "--git-dir"])) usage("not_a_checkout", "trail why runs in a git checkout.");
  let rev = target;
  const line = /^(.+):(\d+)$/.exec(target);
  if (line && existsSync(line[1]!)) {
    const blame = git(["blame", "--porcelain", "-L", `${line[2]},${line[2]}`, "--", line[1]!]);
    if (!blame) usage("no_blame", `git blame can't read line ${line[2]} of ${line[1]}.`);
    rev = blame.split(" ")[0]!;
    if (/^0+$/.test(rev)) throw new CliError("not_committed", `Line ${line[2]} of ${line[1]} isn't committed yet, so no decision let it ship.`);
  }
  const shown = git(["show", "-s", "--format=%H%x00%h%x00%cI%x00%s%x00%b", `${rev}^{commit}`]);
  if (!shown) usage("unknown_commit", `No commit ${target} here. trail why takes a commit (abc1234, HEAD~2) or a file's line (src/app.ts:42).`);
  const [sha, short, at, subject, body] = shown.split("\0");
  return { sha: sha!, short: short!, at: at!, subject: subject!, body: body ?? "" };
}

/** What's true of a record no approval let this commit ship on: approved before it was made, approved without a question, or never. */
function notShipped(ctx: Ctx, decisions: readonly DecisionTrace[], commit: Commit): string[] {
  const approved = decisions.filter((d) => d.kind === "approved");
  const last = approved.at(-1);
  if (!last) return ["Nobody has approved it yet."];
  const who = `${last.person.name}${last.via ? ` via ${last.via.name}` : ""}`;
  const when = `${localTime(last.at, zoneOf(ctx))}${last.approval ? ` at ${last.approval.name}` : ""}`;
  if (Date.parse(last.at) < Date.parse(commit.at)) return [`Approved ${when} by ${who}, before this commit was made: no approval since has covered it.`];
  // An approval after it, on a question asked after it, would have let it ship (decisionFor).
  if (last.ask) return [`Approved ${when} by ${who}, on a question asked before this commit was made: no approval has covered it.`];
  return [`Approved ${when} by ${who}, with no question asked at the approval, so nothing says it covered this commit.`];
}

/** `trail why <commit | file:line>`: the record a change was for and the decision that let it ship. */
export async function why(ctx: Ctx) {
  const target = ctx.args[1];
  if (!target) usage("missing_target", "Say which commit or line: trail why abc1234, or trail why src/app.ts:42.");
  const commit = commitOf(target);
  // The record its message names (commits carry the key), else the moves on this Trail that carried it.
  const keys = keysIn(`${commit.subject}\n${commit.body}`);
  const traced: Traced[] = [];
  for (const key of keys) {
    try {
      traced.push(await call<Traced>(ctx, "GET", `/items/${encodeURIComponent(key)}/decisions`));
    } catch (e) {
      if (!(e instanceof CliError && e.status === 404)) throw e;
    }
  }
  if (!traced.length) {
    const q = new URLSearchParams({ subject: commit.subject });
    const { records } = await call<{ records: Item[] }>(ctx, "GET", `/commits/${commit.sha}?${q}`);
    for (const r of records) traced.push(await call<Traced>(ctx, "GET", `/items/${encodeURIComponent(r.key)}/decisions`));
  }
  const found = traced.map((t) => ({ ...t, shipped: decisionFor(t.decisions, commit) }));
  print(ctx, { commit: { sha: commit.sha, at: commit.at, subject: commit.subject }, records: found }, () => {
    const head = `${commit.short}  ${commit.subject} (${localTime(commit.at, zoneOf(ctx))})`;
    if (!found.length)
      return `${head}\nNo record on this Trail names it: its message has no key${keys.length ? ` of this workspace (${keys.join(", ")})` : ""}, and no move here carried it.`;
    return [
      head,
      ...found.flatMap((t) => [
        "",
        `${t.item.key}  ${t.item.title} · ${t.item.stage.name}`,
        ...(t.shipped ? [`Let it ship: ${FOUND[t.shipped.by]}.`, ...traceLines(ctx, t.item.key, t.shipped.decision)] : notShipped(ctx, t.decisions, commit)),
        `Every decision on it: trail decisions ${t.item.key}`,
      ]),
    ].join("\n");
  });
}
