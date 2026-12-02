// A record and its project as text: one line, in full, and what can be done with it next.
import { basename } from "node:path";
import {
  APPROVAL_WORDS_FLAGS,
  WORDS_FLAGS,
  broughtHere,
  clientLabel,
  CLOUD_URL,
  type Item,
  type ItemDetail,
  type Language,
  type LikelyProject,
  LONG_RESULT,
  MAX_CHANGED_FILES,
  moveLabel,
  type MoveOption,
  needsRepo,
  type Project,
  type Related,
  type Relation,
  TEMPLATES,
  type TemplateId,
  relationLabel,
  type GoneQuiet,
  type ResultFile,
  resumeCommand,
  type SessionPointer,
  type Skill,
  type SkillRef,
  verbOf,
  type Piece,
  pieceLine,
  PIECE_STATE_WORDS,
  screenLanguage,
  recordName,
} from "@trail/core";
import type { Ctx } from "./context.ts";
import { ago, fileSize, localTime, pad, statLine, thousands, who, zoneOf } from "./format.ts";
import { call } from "./http.ts";
import { keepLanguage, keepZone, machine } from "./identity.ts";
import { named, say, shownName, speaks } from "../words.ts";

export function line(i: Item): string {
  const stage = i.stage.type === "waiting" ? `⏸ ${i.stage.name}` : i.stage.name;
  return `${pad(i.key, 6)} ${i.priority} ${pad(i.kind_name ?? i.kind, 9)} ${pad(stage, 20)} ${pad(i.project.slug, 12)} ${i.title}  · ${who(i.created_by)} · ${ago(i.updated_at)}`;
}

/** Where a record opens on any device the person is signed in on. */
export const webOf = (ctx: Ctx, key: string) => `${ctx.identity?.url.replace(/\/+$/, "") ?? CLOUD_URL}/r/${key}`;

export function detail(ctx: Ctx, i: ItemDetail): string {
  const at = (iso: string) => localTime(iso, zoneOf(ctx));
  const out = [
    `${i.key}  ${i.title}`,
    `${i.project.name} · ${i.stage.name}${i.stage.type === "waiting" ? " (approval)" : ""} · ${i.priority} · ${i.kind_name ?? i.kind} · created by ${who(i.created_by)} ${at(i.created_at)} · version ${i.version}`,
    ...(i.project_repo
      ? [`Code: ${i.project_repo} (its repository's rules say what it merges into and runs before shipping)`]
      : i.project_needs_repo
        ? [`${i.project.name} doesn't say where its code is. From its checkout: trail project repo ${i.project.slug}`]
        : []),
  ];
  if (i.body.trim()) out.push("", i.body.trim());
  out.push(...pickupLines(i, at));
  if (i.result) {
    const r = i.result;
    const cut = r.length > r.excerpt.length;
    out.push(
      "",
      `Result${r.rev > 1 ? ` (version ${r.rev})` : ""}  ${who(r.by, r.model)} ${at(r.at)} · ${r.length} characters`,
      `  ${r.excerpt.replace(/\n/g, "\n  ")}`,
    );
    if (r.length >= LONG_RESULT) out.push(`  … ${r.length} characters: read its outline first, trail result ${i.key} --outline, then --part <n>`);
    else if (cut) out.push(`  … all of it: trail result ${i.key}`);
    if (r.files?.length) out.push(`  Files: ${r.files.map(fileSize).join(", ")} (trail show ${i.key} --save <folder>)`);
  }
  if (i.links.length) out.push("", "Links", ...i.links.map((l) => `  ${l.title ? `${l.title} ` : ""}${l.url}`));
  if (i.related?.length) out.push("", "Related", ...(i.piece ? [`  ${pieceText(i.piece, !!ctx.agent)}`] : []), ...relatedLines(i.related));
  if (i.changes) {
    const shown = i.changes.files.slice(0, 20);
    out.push(
      "",
      `Changes  ${statLine(i.changes)}${i.changes.head ? ` · at ${i.changes.head}` : ""}`,
      ...(i.changes.log ?? []).map((c) => `  ${c.sha}  ${c.subject}`),
      ...shown.map((f) => `  ${f.binary ? "binary" : `+${f.added} −${f.removed}`.padEnd(12)} ${f.path}${f.untracked ? " (untracked)" : ""}`),
    );
    if (i.changes.log && i.changes.commits > i.changes.log.length) out.push(`  … ${i.changes.commits - i.changes.log.length} older commits`);
    if (i.changes.file_count > shown.length)
      out.push(`  … ${i.changes.file_count - shown.length} more (trail show ${i.key} --json has up to ${MAX_CHANGED_FILES})`);
  }
  out.push("", "History");
  for (const e of i.events) {
    const when = at(e.created_at);
    let what: string;
    if (e.type === "created") what = `created in ${e.to_stage?.name ?? "?"}`;
    else if (e.type === "transition" && e.action === "move" && e.from_stage && e.from_stage.key === e.to_stage?.key) what = `asked again at ${e.to_stage.name}`;
    else if (e.type === "transition")
      what = `${e.action && e.to_stage ? moveLabel(e.action, e.to_stage) : "moved"}: ${e.from_stage?.name ?? "?"} → ${e.to_stage?.name ?? "?"}`;
    else if (e.data?.result) what = e.data.rev === 1 ? "sent the result" : `replaced the result (version ${String(e.data.rev)})`;
    else if (e.type === "comment") what = "commented";
    else if (e.type === "link" && e.data?.relation)
      what = `${e.data.removed ? "took away" : "marked"}: ${relationLabel(e.data.relation as Relation, true)} ${String(e.data.to)}`;
    else if (e.type === "link") what = `${e.data?.removed ? "took away the link" : "linked"} ${String(e.data?.url ?? "")}`;
    else if (e.data?.from && e.data.to) {
      const rest = ((e.data.fields as string[]) ?? []).filter((f) => f !== "project");
      what = `moved from ${String(e.data.from)} to ${String(e.data.to)}${e.from_stage && e.to_stage && e.from_stage.name !== e.to_stage.name ? `: ${e.from_stage.name} → ${e.to_stage.name}` : ""}${rest.length ? `, edited ${rest.join(", ")}` : ""}`;
    } else what = `edited ${((e.data?.fields as string[]) ?? []).join(", ")}`;
    // A decision an agent handed on shows whose it was, in their words.
    // From a machine of the agent's own, it's the agent's account of their words.
    // Its summary comes first, marked as the agent's, then the question it asked and their words (decided.ts).
    const person = e.actor.owner?.name ?? "Their person";
    const said =
      typeof e.data?.said === "string" && (e.data.said !== e.note || e.data.summary)
        ? [
            ...(typeof e.data.summary === "string" ? [`${e.actor.name}'s summary: ${e.data.summary}`] : []),
            ...(typeof e.data.asked === "string" ? [`${e.actor.name} asked: "${e.data.asked}"`] : []),
            `${person} said${e.data.alone ? `, as ${e.actor.name} handed it on from a machine of its own` : ""}: "${e.data.said}"`,
          ]
            .map((l) => `\n      ${l}`)
            .join("")
        : "";
    const forWhom = typeof e.data?.said === "string" ? ` for ${e.actor.owner?.name ?? "their person"}` : "";
    const files = [...(e.pictures ?? []), ...(e.files ?? [])];
    out.push(
      `  ${when}  ${who(e.actor, e.model)}  ${what}${forWhom}${e.note ? `\n      ${e.note.replace(/\n/g, "\n      ")}` : ""}${said}${files.length ? `\n      Files: ${files.map(fileSize).join(", ")}` : ""}`,
    );
  }
  if (i.events.some((e) => e.pictures?.length || e.files?.length) || i.result?.files?.length)
    out.push(`  Every file on it: trail show ${i.key} --save <folder>`);
  if (i.events.some((e) => e.type === "transition" && (e.action === "approve" || e.action === "send_back")))
    out.push(`  What each decision was decided from: trail decisions ${i.key}`);
  if (i.skills_used?.length) out.push("", `Skills read: ${i.skills_used.map((k) => `${k.name} (version ${k.version})`).join(", ")}`);
  const skills = fitLines(i.skills, i.skills_others, i.key);
  if (skills.length) out.push("", ...skills);
  out.push("", ...nextLines(ctx, i));
  return out.join("\n");
}

/** Why work in progress may need picking up: its agent has said nothing on it for a while. */
export function quietLine(q: GoneQuiet): string {
  const elsewhere = q.agent_seen && q.agent_seen > q.since ? `; ${q.agent.name} was last heard from elsewhere ${ago(q.agent_seen)}` : "";
  return `Nothing on it from ${q.agent.name} for ${ago(q.since).replace(/ ago$/, "")}${elsewhere}.`;
}

/** How to go on with it from here: resume its session on this machine, or start from what the record says. */
export function resumeLine(key: string, s: SessionPointer | null | undefined): string {
  const run = s && s.host === machine() ? resumeCommand(s) : null;
  if (run) return `Resume it: ${run}`;
  return `${s ? `Its session ran in ${clientLabel(s.client)} on ${s.host}, not here. ` : ""}Pick it up from what the record says: trail show ${key}`;
}

/** What an agent that isn't working on it does with work gone quiet: it may only be slow. */
export const QUIET_ASK = "Tell your person in a line; take it up only when they say so.";

/** What the next session starts from, at the top of a record's details. */
function pickupLines(i: ItemDetail, at: (iso: string) => string): string[] {
  const p = i.pickup;
  if (!p && !i.quiet) return [];
  const out = ["", "Pick up"];
  if (i.quiet) out.push(`  ${quietLine(i.quiet)}`);
  if (!p) return out;
  if (p.note) out.push(`  Last said by ${who(p.note.by)} ${at(p.note.at)}:`, `    ${p.note.text.replace(/\n/g, "\n    ")}`);
  if (p.session) {
    const s = p.session;
    const run = resumeCommand(s);
    out.push(`  Last session: ${clientLabel(s.client)} on ${s.host}, ${s.folder}${s.branch ? ` (${s.branch})` : ""}`);
    if (s.host === machine() && run) out.push(`    Resume it: ${run}`);
    else out.push(`    Can't be resumed from here; start from ${p.note ? "what it said" : "the history"}.`);
  }
  return out;
}

/** The most records a piece's line names for what's stuck or not started, each whole: to save room, fewer. */
const PIECE_KEYS_MAX = 5;

/**
 * A record and all its follow-ups as one line: how much of it is where, naming what's stuck and what nobody
 * started, since those are what somebody has to do something about. Each by what it is, not its key alone.
 */
export function pieceText(p: Piece, agent: boolean): string {
  const n = p.members.length - 1;
  const head = `${recordName(p.root)} and its ${n === 1 ? "follow-up" : `${n} follow-ups`}`;
  if (p.done) return `${head}: all ${p.members.length} done`;
  const keys = (state: Piece["members"][number]["state"], label: string) => {
    const ks = p.members.filter((m) => m.state === state).map((m) => recordName(m));
    return ks.length
      ? [`${label}: ${ks.slice(0, PIECE_KEYS_MAX).join(", ")}${ks.length > PIECE_KEYS_MAX ? ` and ${ks.length - PIECE_KEYS_MAX} more` : ""}`]
      : [];
  };
  const words = agent ? PIECE_STATE_WORDS : { ...PIECE_STATE_WORDS, waiting_you: "waiting for you" };
  return [`${head}: ${pieceLine(p, words)}`, ...keys("stuck", "stuck"), ...keys("not_started", "not started")].join(" · ");
}

/** The records one belongs with, each with what it found. */
export function relatedLines(rs: Related[]): string[] {
  return rs.map(
    (r) =>
      `  ${relationLabel(r.relation, r.outgoing)} ${r.key}  ${r.title} · ${r.stage.name}\n      ${r.result ? `${r.result.line}${r.result.length >= LONG_RESULT ? ` (${thousands(r.result.length)} characters: --outline)` : ""}` : "No result yet."}`,
  );
}

/** The last lines of every receipt: what the caller can do with this record now. */
export function nextLines(ctx: Ctx, i: ItemDetail): string[] {
  return [...readFirstLines(i), ...movesFrom(ctx, i)];
}

/**
 * While nobody has read how to write what a person decides from: before anything goes to the person, read it
 * first; once a result or an approval did, check what went against it.
 */
export const readFirstLines = (i: ItemDetail) =>
  !i.read_first
    ? []
    : i.result || i.stage.type === "waiting"
      ? [
          `Not read for ${i.key} yet: how to write what your person decides from. trail skill ${i.read_first.name} --for ${i.key}, then check what you sent against it.`,
        ]
      : [`Before you write the result or the ask for approval, read how: trail skill ${i.read_first.name} --for ${i.key}`];

/**
 * At an approval whose question came before the result's newest version: an agent asks again before it hands on an
 * approval; a person may still approve, on what's there now, and it's marked so.
 */
function outdatedLines(ctx: Ctx, i: ItemDetail): string[] {
  if (i.stage.type !== "waiting" || !i.outdated_ask) return [];
  if (!ctx.agent) return [`A new version of the result came after the question at "${i.stage.name}". Approving now approves what's there now, marked so:`];
  return [
    `A new version of the result came after your question at "${i.stage.name}", so your person wasn't asked about it. Ask again, with what's new (a new --note and --show):`,
    `  trail move ${i.key} ${i.stage.key}`,
  ];
}

function movesFrom(ctx: Ctx, i: ItemDetail): string[] {
  if (i.outdated_ask && i.stage.type === "waiting") return [...outdatedLines(ctx, i), ...i.actions.map((m) => `  ${command(i, m)}`)];
  if (i.stage.type === "waiting" && i.actions.every((m) => m.said_required))
    return [
      ...warnedLines(i.warnings),
      `Awaiting approval at "${i.stage.name}": a person decides. Ask yours; when they say, record it:`,
      ...i.actions.map((m) => `  ${command(i, m)}`),
    ];
  if (i.actions.length) return ["Next:", ...i.actions.map((m) => `  ${command(i, m)}`)];
  if (i.stage.type === "waiting") return [`Awaiting approval at "${i.stage.name}" by a person. Post progress with: trail comment ${i.key} "<text>"`];
  if (i.stage.type === "done" || i.stage.type === "dropped") return ["Finished."];
  return ["Nothing for you to move here; agents move it."];
}

/**
 * What may be wrong with how an approval was asked: it went in, and the person's card is marked. Said whenever the
 * agent meets it, so asking again the same way, or picking the record up later, still shows it.
 */
export function warnedLines(warnings: ItemDetail["warnings"]): string[] {
  return (warnings ?? []).map((w) => `Asked, but: ${w.message}`);
}

export function command(i: ItemDetail, m: MoveOption): string {
  // A decision an agent hands on: the person's words carry it (and what needs to change).
  if (m.said_required) return `trail ${verb(m.action)} ${i.key} ${APPROVAL_WORDS_FLAGS}   (when they decide)`;
  const note = m.note_required
    ? ` --note "<${m.action === "send_back" ? "what needs to change" : m.to.type === "waiting" ? "the question, what you suggest, what shows it" : "why"}>"`
    : "";
  if (m.action === "move") return `trail move ${i.key} ${m.to.key}${note}${m.show_required ? " --show <picture>|none" : ""}`;
  return `trail ${verb(m.action)} ${i.key}${note}`;
}

/** Sending back is "send_back" in the API; people and agents type send-back. */
const verb = (action: MoveOption["action"]) => verbOf(action);

/** What a person typed to decide, as the API's action. */
export const decision = (typed: string | undefined) => (typed === "approve" ? "approve" : typed === "send-back" ? "send_back" : null);

/** The pictures the person decides by at the approval the record is at. */
export const shownAt = (i: ItemDetail): ResultFile[] => (i.stage.type === "waiting" ? (broughtHere(i.events, i.stage.key)?.pictures ?? []) : []);

/**
 * The language of the person an agent hands an approval on to, from the server: the agent's person, or the person
 * signed in. Null when it isn't said or can't be had; then the message stays in Trail's English.
 */
export async function theirLanguage(ctx: Ctx): Promise<Language | null> {
  const me = await call<{ kind: string; language?: Language | null; owner?: { language?: Language | null; time_zone?: string | null } | null }>(
    ctx,
    "GET",
    "/me",
  ).catch(() => null);
  keepZone(ctx, me?.owner?.time_zone);
  const theirs = (me?.kind === "agent" ? me.owner?.language : me?.language) ?? null;
  keepLanguage(ctx, theirs?.tag);
  return theirs;
}

/**
 * What an agent puts to its person when a record comes up for approval: what to judge by, and where each answer
 * leads. In the person's language when Trail's words come in it, so it's handed on as it is.
 */
export function handoff(ctx: Ctx, i: ItemDetail, pictures: string[], language?: Language | null) {
  const link = `trail://item/${i.key}`;
  // The app's link opens it on this machine; the web one anywhere the person is signed in.
  const web = webOf(ctx, i.key);
  const tag = language && speaks(language.tag) ? screenLanguage(language.tag) : "en";
  const to = (action: "approve" | "send_back") => named(i.actions.find((m) => m.action === action)?.to.name ?? "", tag);
  const see = [
    ...pictures.map((p) => basename(p)),
    ...(i.result ? [say("the result and everything else", undefined, tag)] : []),
    say("{url} (any device)", { url: web }, tag),
    say("{url} (the app)", { url: link }, tag),
    ...(i.links.length ? [i.links.at(-1)!.url] : []),
  ];
  return {
    link,
    web,
    ...(pictures.length ? { pictures } : {}),
    language: tag,
    message: [
      say(
        '{key} "{title}" needs your approval at "{stage}" ({project}).',
        { key: i.key, title: i.title, stage: named(i.stage.name, tag), project: named(i.project.name, tag) },
        tag,
      ),
      ...(i.last?.note ? [i.last.note] : []),
      say("See it: {where}", { where: see.join(" · ") }, tag),
      say(
        'Approve: it goes to "{next}". Send back: say what\'s wrong, it goes back to "{back}" and I work from that.',
        { next: to("approve"), back: to("send_back") },
        tag,
      ),
    ].join("\n"),
  };
}

/** What a handed-on approval adds when the record looks filed in the wrong project: in the message's language. */
export function filedLine(i: Item, b: LikelyProject, tag: string): string {
  const vars = { project: named(i.project.name, tag), name: b.name };
  return b.because === "checkout"
    ? say("It's filed in {project}, but its work ran in {name}'s checkout: it likely belongs in {name}.", vars, tag)
    : say("It's filed in {project}, but its title names {name}: it likely belongs in {name}.", vars, tag);
}

/** How an agent puts a record awaiting approval to its person: the pictures where the question is, then the words. */
export function askLines(ctx: Ctx, i: ItemDetail, pictures: string[], language?: Language | null): string[] {
  const h = handoff(ctx, i, pictures, language);
  const lead = "It now waits for a person, who answers from what's in front of them. In your conversation";
  // Trail's words come in their language: the message is ready, and the note in it is the agent's own
  // (in theirs, or the move warned). Else the agent says it in theirs.
  const words = !language
    ? `${lead}, in their language:`
    : !speaks(language.tag)
      ? `${lead}, in ${language.name}:`
      : language.tag.startsWith("en")
        ? `${lead}, as it is:`
        : `${lead}, as it is (Trail's lines around your note are in ${language.name}, theirs):`;
  return [
    words,
    ...(pictures.length
      ? [
          `1. Show ${pictures.length === 1 ? "this picture" : "these pictures"}, not described but seen (put the image in your reply, or send the file):`,
          ...pictures.map((p) => `     ${p}`),
        ]
      : []),
    `${pictures.length ? "2. Right below, all" : "All"} of this, with the question in it (never just "approve?"):`,
    `     ${h.message.replace(/\n/g, "\n     ")}`,
  ];
}

/** How to put the ask to the person, without the ask itself (handoff has it): what --json says beside it. */
export const askHints = (ctx: Ctx, i: ItemDetail, pictures: string[], language?: Language | null) =>
  askLines(ctx, i, pictures, language).filter((l) => !l.startsWith("     "));

/** A record filed in the default project that its work says is another's: say so plainly, and how to move it. */
export function belongsLine(i: { key: string; stage: { type: string }; project: { name: string } }, b: LikelyProject | null | undefined): string[] {
  if (!b) return [];
  const why = b.because === "checkout" ? `its work ran in ${b.name}'s checkout` : `its title names ${b.name}`;
  const after = i.stage.type === "waiting" ? ", once your person has decided this approval" : "";
  // Nothing says yet whether it changes code: both ways, as they are.
  if (b.or) {
    const other = b.or.name === i.project.name ? `if not, it stays in ${i.project.name}` : `if not, ${b.or.name}'s: trail edit ${i.key} --project ${b.or.slug}`;
    return [`Filed in ${i.project.name}; ${why}. ${b.name}'s if it changes code: trail edit ${i.key} --project ${b.slug}${after}; ${other}.`];
  }
  return [`Filed in ${i.project.name}, likely ${b.name}'s (${why}). Say so plainly; move it: trail edit ${i.key} --project ${b.slug}${after}.`];
}

/** A record from a project this folder isn't about: named plainly, so nobody calls it "not ours". */
export function elsewhereLine(i: Item, here: { slugs: string[]; names: string[] } | null): string[] {
  if (!here?.slugs.length || here.slugs.includes(i.project.slug)) return [];
  return [`In ${i.project.name}, not ${here.names.join(" or ")}: say which project when you bring it up.`];
}

/** Where a project's code is, for `trail projects`. */
export function repoState(p: Project): string {
  if (p.repo) return p.repo;
  if (!needsRepo(p.template)) return "none (not a code project)";
  return `not set. From its checkout: trail project repo ${p.slug}`;
}

/** A project's template as the app names it, with the id to type: "Everyday (personal)". */
export function templateLine(id: TemplateId): string {
  const t = (TEMPLATES as Partial<Record<string, { name: string }>>)[id];
  return t ? `${shownName(t.name)} (${id})` : id;
}

/** "rocket, orange", or "letter" while nothing was picked. */
export function markLine(p: Project): string {
  return `${p.icon ?? "letter"}${p.color ? `, ${p.color}` : ""}`;
}

export function stagesLine(p: Project): string {
  const main = p.stages.filter((s) => s.type !== "dropped").map((s) => (s.type === "waiting" ? `[${s.key}]` : s.key));
  const dropped = p.stages.find((s) => s.type === "dropped");
  return `${main.join(" → ")}${dropped ? `  · ${dropped.key}` : ""}`;
}

/** The skills an agent could read, and how. */
export function skillLines(skills: SkillRef[], key?: string, long = true): string[] {
  return [
    `Skills: does one fit this work? Read it first: trail skill <name> --for ${key ?? "<ref>"}`,
    ...skills.map((s) => `  ${pad(s.name, 22)} ${s.description}${s.project ? ` (${s.project.name})` : ""}`),
  ];
}

/** The skills that fit a record (`key`) or the records listed, or, when none does, that there are others. */
export function fitLines(fit: (SkillRef & { fits?: string[] })[], others: number | undefined, key?: string, long = true): string[] {
  if (fit.length)
    return [
      `Skills that fit ${key ?? "this work"}: read the one you use first, trail skill <name> --for ${key ?? "<ref>"}`,
      ...fit.map(
        (s) => `  ${pad(s.name, 22)} ${s.description}${s.project ? ` (${s.project.name})` : ""}${!key && s.fits?.length ? ` · ${s.fits.join(", ")}` : ""}`,
      ),
      ...(others ? [`  ${others} more: trail skills`] : []),
    ];
  return others ? [`Skills: none of the ${others} your person or the project keeps clearly fits ${key ?? "these records"}. trail skills lists them.`] : [];
}

export function proposalLine(s: Skill): string {
  const p = s.proposal!;
  const where = s.project ? s.project.name : "for all your person's work";
  return `${p.change ? "Change" : "New"} skill ${s.name}${p.change ? ` (+${p.added} −${p.removed})` : ""} · ${where}${p.runs_code ? " · runs code: approved in the app only" : ""}`;
}

export function decideSkill(ctx: Ctx, s: Skill): string {
  const words = ctx.agent ? ` ${WORDS_FLAGS}` : "";
  const back = `trail skills send-back ${s.name}${ctx.agent ? words : " --note …"}`;
  return s.proposal!.runs_code
    ? `${ctx.agent ? "your person reads and approves it in the app" : "read and approve it in the app"}  |  ${back}`
    : `trail skills approve ${s.name}${words}  |  ${back}`;
}
