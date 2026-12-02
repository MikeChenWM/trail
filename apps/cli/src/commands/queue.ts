// What to do now and where everything stands: trail next and trail status.
import {
  type BriefInfo,
  BRIEF_DAYS,
  type DoneSession,
  type Elsewhere,
  type ApprovalReached,
  type ItemDetail,
  jobLabel,
  type Language,
  type NextEntry,
  type Piece,
  ownSessionLines,
  recordName,
  type Reminder,
  type RemindReason,
  type RepoEntry,
  sizeLabel,
  type Skill,
  type SkillRef,
  type Status,
  type StatusProject,
  type StatusRow,
  tidyHandle,
  tidyLines,
  type WaitingEntry,
} from "@trail/core";
import { type Ctx, sinceParam } from "../lib/context.ts";
import { savePictures } from "../lib/files.ts";
import { ago, firstLines, instructionsBlock, languageLines, localTime, oneLine, pad, personLabel, print, who, zoneOf } from "../lib/format.ts";
import { git } from "../lib/git.ts";
import { call } from "../lib/http.ts";
import { lookForUpdate } from "../lib/update.ts";
import { keepLanguage, keepZone, machine, session } from "../lib/identity.ts";
import { projectsHere } from "../lib/projects.ts";
import {
  belongsLine,
  decideSkill,
  elsewhereLine,
  filedLine,
  handoff,
  line,
  pieceText,
  proposalLine,
  QUIET_ASK,
  quietLine,
  resumeLine,
  fitLines,
  theirLanguage,
} from "../lib/record.ts";
import { keepList } from "./skills.ts";
import { showNames, speaks } from "../words.ts";

/** `trail next`: what to do now in this folder's project, and what to bring up with the person. */
export async function next(ctx: Ctx) {
  const newer = lookForUpdate(ctx);
  // A person looks at everything of theirs; an agent at the project it's in.
  const asked = ctx.agent || ctx.opt.project ? await projectsHere(ctx) : null;
  const res = await nextHere(ctx, asked);
  // Its lines are made before they print, so Trail's names in it are put in the person's language now (--json keeps them as stored).
  if (!ctx.opt.json) showNames(res);
  const scope = asked;
  // What this folder is about, to name the projects of records from elsewhere.
  const folderOf = ctx.agent ? (asked ?? (await projectsHere(ctx, true).catch(() => null))) : null;
  if (ctx.agent) await keepList(ctx, res.skills);
  const why: Record<string, string> = {
    sent_back: "sent back",
    go_ahead: "approved, go ahead",
    approved: "approved",
    captured: "new capture",
    in_progress: "in progress",
    not_started: "not started",
    awaiting_approval: ctx.agent ? "with your person" : "waiting for you",
    repo_needed: "where its code is",
  };
  // An agent reads it at the start of every session: what waits on someone else is a line, the rest in full.
  const long = !ctx.agent || ctx.opt.long;
  const what = (e: (typeof res.next)[number]) => {
    if ("item" in e) {
      const sub = (l: string) => `\n${" ".repeat(21)}${l}`;
      // Named plainly where it's from, and where it likely belongs.
      // Where it likely belongs names where it is too.
      const where = ctx.agent ? (e.belongs ? belongsLine(e.item, e.belongs) : elsewhereLine(e.item, folderOf)).map(sub).join("") : "";
      if (e.reason === "captured" && e.unsorted)
        return `${line(e.item)}${where || sub(`Where does it belong? trail edit ${e.item.key} --project <slug>; or leave it there`)}`;
      // Gone quiet: what Trail knows, and how to go on with it, every time: it's the reason it's here.
      if ("quiet" in e && e.quiet) return `${line(e.item)}${where}${sub(quietLine(e.quiet))}${sub(resumeLine(e.item.key, e.last_session))}${sub(QUIET_ASK)}`;
      const n = (ctx.agent && e.reason === "awaiting_approval" && e.item.last?.pictures) || 0;
      if (!long) return `${line(e.item)}${where}`;
      return `${line(e.item)}${where}${n ? sub(`${n === 1 ? "A picture" : `${n} pictures`} to decide by: trail show ${e.item.key} saves ${n === 1 ? "it" : "them"}; show ${n === 1 ? "it" : "them"} when you remind your person`) : ""}`;
    }
    const { slug, name } = e.project;
    return `${name}: a code project that doesn't say where its code is. From its checkout: trail project repo ${slug}`;
  };
  const row = (reason: string, text: string, note: string | null | undefined) =>
    `${pad(reason, 20)} ${text}${note ? `\n${" ".repeat(21)}↳ ${note.replace(/\n/g, " ")}` : ""}`;
  /** The note under a row. What waits on the person is its ask, whole, on one line: trail show has the pictures. */
  const noteOf = (e: (typeof res.next)[number]) => {
    if (!("item" in e) || e.reason !== "awaiting_approval") return e.note;
    const note = e.item.last?.note;
    const n = e.item.last?.pictures ?? 0;
    return long || !note ? note : `${oneLine(note)}${n ? ` (${n === 1 ? "a picture" : `${n} pictures`}: trail show ${e.item.key})` : ""}`;
  };
  // Where the code is is read from its checkout: outside one there's nothing to read it from.
  const outside = ctx.agent && !git(["rev-parse", "--show-toplevel"]);
  const unproposable = (e: (typeof res.next)[number]) => outside && e.reason === "repo_needed";
  // What somebody can start now, for a schedule to ask: nothing to wait for, nobody else's.
  if (ctx.opt.ready) {
    const ready = res.next.filter(
      (e) =>
        !("item" in e && e.reason === "captured" && e.unsorted) &&
        !unproposable(e) &&
        ["sent_back", "go_ahead", "captured", "not_started", "repo_needed"].includes(e.reason),
    );
    const more = res.not_started_more ?? 0;
    print(ctx, { ready, ...(more ? { not_started_more: more } : {}), ...(scope ? { projects: scope.slugs } : {}) }, () =>
      ready.length
        ? [...ready.map((e) => row(why[e.reason]!, what(e), e.note)), ...(more ? [moreLine(more, res.next)] : [])].join("\n")
        : `Nothing to start${scope ? ` in ${scope.names.join(", ") || "this folder's projects"}` : ""}.`,
    );
    return;
  }
  const rows = [
    ...(res.skills_sent_back ?? []).map((s) =>
      row("skill sent back", `${s.name}: change it and propose it again (trail skills add <folder>), or trail skills withdraw ${s.name}`, s.sent_back?.note),
    ),
    // What a newer server adds that this CLI doesn't know is left out, not a reason to stop.
    ...res.next
      .filter((e) => e.reason in why && !unproposable(e))
      .map((e) =>
        row(
          "quiet" in e && e.quiet
            ? "gone quiet"
            : e.reason === "in_progress" && e.session
              ? e.session === "this"
                ? "yours, in progress"
                : "another session's"
              : why[e.reason]!,
          what(e),
          noteOf(e),
        ),
      ),
    ...(res.skills_waiting ?? []).map((s) =>
      row(ctx.agent ? "with your person" : "a skill", `${proposalLine(s)}\n${" ".repeat(21)}${decideSkill(ctx, s)}`, s.proposal?.note),
    ),
  ];
  const more = res.not_started_more ? [moreLine(res.not_started_more, res.next)] : [];
  const where = scope ? ` in ${scope.names.join(", ") || "this folder's projects"}` : "";
  // A person only decides: nothing waiting for them is all there is to say.
  const list = rows.length
    ? [...rows, ...more].join("\n")
    : ctx.agent
      ? `Nothing waiting${where}. Capture or pick up work with trail ls.`
      : `Nothing waits for you${where}.`;
  const others = (res.elsewhere ?? []).length
    ? [`Other projects: ${res.elsewhere!.map((p) => `${p.name} ${p.count}`).join(", ")}. Not yours to bring up here; trail next --all if your person asks.`]
    : [];
  // With nothing listed, how to take records up and that nothing above needs bringing up say nothing.
  const remind = ctx.agent ? remindLines(res.remind, res.person?.name, rows.length > 0) : [];
  const approvals = await approvalsHandedOn(ctx, res.approvals, res.person);
  const update = await newer();
  const about = [
    ...(jobLabel(res.person?.job) ? [`You work for ${personLabel(res.person!)}.`] : []),
    ...(ctx.agent && res.person ? languageLines(res.person) : []),
    ...(ctx.agent && res.person?.own_sessions && rows.length ? [ownSessionLines(ctx.agent, res.person.name).join("\n")] : []),
    ...(res.instructions ? [instructionsBlock(undefined, res.instructions)] : []),
  ];
  const skills = res.skills_fit ? [fitLines(res.skills_fit, res.skills_others, undefined, long).join("\n")].filter(Boolean) : [];
  // Who they are, their language and how to take up records say what to do without a command: --json says it too.
  const told = about.filter((l) => !l.startsWith("You work for") && !l.startsWith("Instructions from"));
  const answer = {
    ...res,
    ...(scope ? { projects: scope.slugs } : {}),
    ...(res.approvals ? { approvals: approvals.json } : {}),
    ...(told.length ? { hints: told.flatMap((l) => l.split("\n")) } : {}),
    ...(update ? { update: { ...update.news, say: update.line } } : {}),
  };
  print(ctx, answer, () =>
    [
      ...approvals.lines,
      ...(update ? [update.line] : []),
      ...about,
      ...(ctx.agent && res.brief ? [briefLines(res.brief, long)].filter(Boolean) : []),
      ...(res.pieces?.length ? [res.pieces.map((p) => pieceText(p, !!ctx.agent)).join("\n")] : []),
      ...(scope ? [`In ${scope.names.join(", ")}:`] : []).map((h) => `${h}\n${list}`),
      ...(scope ? [] : [list]),
      ...(ctx.agent ? others : others.map((o) => o.replace("Not yours to bring up here; trail next --all if your person asks.", "trail next for all."))),
      ...(remind.length ? [remind.join("\n")] : []),
      ...tidyBlock(ctx, res.tidy, res.person?.name),
      ...skills,
    ].join("\n\n"),
  );
  // Shown: what it told once (a yes nobody carries on, approvals reached elsewhere, sessions to tidy) isn't told
  // again, and what it reminded the person of waits a day. A schedule asking what it can start (--ready) says nothing.
  await looked(ctx, { at: res.looked_at, reminded: (res.remind ?? []).map((r) => r.item.number) });
}

/** `trail status`: where everything stands, across projects, for an agent to tell its person in a few sentences. */
export async function status(ctx: Ctx) {
  const q = new URLSearchParams();
  sinceParam(ctx, q);
  if (ctx.opt.project) q.set("project", ctx.opt.project);
  asSession(ctx, q);
  const newer = lookForUpdate(ctx);
  const res = await call<Status>(ctx, "GET", `/status${q.size ? `?${q}` : ""}`);
  // As in next: its lines are made before they print.
  if (!ctx.opt.json) showNames(res);
  const approvals = await approvalsHandedOn(ctx, res.approvals, res.person);
  const update = await newer();
  const busy = res.projects.filter((p) => p.rows.length);
  const quiet = res.projects.filter((p) => !busy.includes(p));
  const from =
    res.since_from === "given"
      ? `since ${localTime(res.since, zoneOf(ctx))}`
      : res.since_from === "last_asked"
        ? `since ${ctx.agent ? "your person" : "you"} last asked, ${ago(res.since)}`
        : "in the last day";
  const answer = { ...res, ...(res.approvals ? { approvals: approvals.json } : {}), ...(update ? { update: { ...update.news, say: update.line } } : {}) };
  print(ctx, answer, () =>
    [
      ...approvals.lines,
      ...(update ? [update.line] : []),
      `Where everything stands; finished ${from}.`,
      ...(res.pieces?.length ? [res.pieces.map((p) => pieceText(p, !!ctx.agent)).join("\n")] : []),
      ...busy.map((p) => statusProjectLines(ctx, p, res.person.id)),
      ...(quiet.length
        ? [`Nothing moving in ${quiet.map((p) => `${p.name}${p.not_started ? ` (${notStartedLabel(p, "written down by a person")})` : ""}`).join(", ")}.`]
        : []),
      ...(res.left_out
        ? [`${res.left_out} more records weren't looked at: there are too many open or just finished. trail ls --project <slug> for one project.`]
        : []),
      ...(!res.projects.length ? ["No projects yet."] : []),
      ...(res.database
        ? [
            res.database.used < res.database.limit
              ? `Trail's database holds ${sizeLabel(res.database.used)} of ${sizeLabel(res.database.limit)}; past that it takes only short writes (results, skills and long notes are refused).`
              : `Trail's database holds ${sizeLabel(res.database.used)}, past its ${sizeLabel(res.database.limit)}: for now it takes only short writes (results, skills and long notes are refused).`,
          ]
        : []),
      ...(ctx.agent && busy.length ? [statusTellLine(!!res.pieces?.length)] : []),
      ...tidyBlock(ctx, res.tidy, res.person.name),
    ].join("\n\n"),
  );
  // Shown: what it told once isn't told again, and the person heard where everything stands, so the next ask says
  // what finished since now. Not when asked about one project or since a time of its own, which leave that as it was.
  await looked(ctx, { at: res.looked_at, status: !ctx.opt.since && !ctx.opt.project });
}

/** What's not started past the first few, and how to see all of it. */
function moreLine(n: number, listed: NextAnswer["next"]): string {
  // Named by the project the first few are in, when it's one.
  const slugs = new Set(listed.flatMap((e) => ("item" in e && e.reason === "not_started" ? [e.item.project.slug] : [])));
  const project = slugs.size === 1 ? `--project ${[...slugs][0]} ` : "";
  return `${pad("", 20)} ${n} more not started: trail ls ${project}--type todo`;
}

type NextBrief = {
  project: { slug: string; name: string };
  info: BriefInfo | null;
  /** By its age alone (`briefDue`): said every time it's due, the same on every machine, until an agent writes it. */
  due: "write" | "update" | null;
};

type NextAnswer = {
  person?: { name: string; job: string | null; own_sessions?: boolean; language?: Language | null; time_zone?: string | null } | null;
  instructions?: string;
  next: (NextEntry | RepoEntry | WaitingEntry)[];
  /** Not started past the first few listed. */
  not_started_more?: number;
  elsewhere?: Elsewhere[];
  brief?: NextBrief | null;
  remind?: Reminder[];
  /** Every skill an agent could read here, for the rules file. */
  skills?: SkillRef[];
  /** Of the person's and the projects' skills, those that fit the records listed, with their keys. */
  skills_fit?: (SkillRef & { fits: string[] })[];
  skills_others?: number;
  skills_sent_back?: Skill[];
  skills_waiting?: Skill[];
  tidy?: DoneSession[];
  approvals?: ApprovalReached[];
  approvals_held?: boolean;
  looked_at?: string;
  /** A record and all its follow-ups, each as one piece of work. */
  pieces?: Piece[];
};

export async function nextHere(ctx: Ctx, scope: { slugs: string[] } | null): Promise<NextAnswer> {
  const q = new URLSearchParams();
  if (scope) q.set("project", scope.slugs.join(","));
  asSession(ctx, q);
  const res = await call<NextAnswer>(ctx, "GET", `/next${q.size ? `?${q}` : ""}`);
  keepLanguage(ctx, res.person?.language?.tag);
  keepZone(ctx, res.person?.time_zone);
  return res;
}

/** Which session asks, and, where its tool can archive sessions, that it hears which of its own are done. */
function asSession(ctx: Ctx, q: URLSearchParams) {
  const s = session(ctx);
  if (!s) return;
  q.set("session", s.id);
  // The commit it's on now, so a record it works on counts as code work once it commits.
  if (s.head) q.set("head", s.head);
  if (tidyHandle(s)) q.set("tidy", "1");
}

/**
 * That a look was shown (`POST /looked`), since looks only read: for an agent, its session's look at the server's
 * time the look answered with (what it told once counts from there next time) and the records it brought up with
 * its person (each once a day, whichever session says it); for anyone, that the person heard where everything stood
 * when that status answered.
 */
export async function looked(ctx: Ctx, look: { at?: string; reminded?: number[]; status?: boolean }) {
  const s = session(ctx);
  const body = {
    ...((ctx.agent || look.status) && look.at ? { at: look.at, ...(ctx.agent && s ? { session: s.id } : {}) } : {}),
    ...(ctx.agent && look.reminded?.length ? { reminded: look.reminded.slice(0, 20) } : {}),
    ...(look.status ? { status: true } : {}),
  };
  if (Object.keys(body).length) await call(ctx, "POST", "/looked", body).catch(() => undefined);
}

/** The sessions the one asking can tidy away, said in its person's name. */
const tidyBlock = (ctx: Ctx, done: DoneSession[] | undefined, person: string | undefined) => {
  const s = session(ctx);
  const lines = done?.length && s ? tidyLines(done, s, person ?? "your person") : [];
  return lines.length ? [lines.join("\n")] : [];
};

/**
 * Approvals the person's other sessions reached since this one last looked: the asks a main session hands on
 * in its next answer, before anything else, each once. Built as a move into an approval builds it, pictures saved
 * as trail show saves them.
 */
async function approvalsHandedOn(
  ctx: Ctx,
  approvals: ApprovalReached[] | undefined,
  person: { name: string; language?: Language | null } | null | undefined,
): Promise<{ lines: string[]; json: unknown[] }> {
  if (!ctx.agent || !approvals?.length) return { lines: [], json: [] };
  // trail next says the person's language; trail status doesn't, so it's asked for.
  const language = person?.language !== undefined ? person.language : await theirLanguage(ctx);
  const lines = [
    `Came up for approval in another of your sessions since you last looked. Put each to ${person?.name ?? "your person"} in your next answer, first, with its pictures shown (in your reply, not described): ${language && speaks(language.tag) ? "all of it as it is" : "the ask as it is, the lines around it in their language"}. They decide; record what they say with --said.`,
  ];
  const json: unknown[] = [];
  for (const g of approvals) {
    const { item } = await call<{ item: ItemDetail }>(ctx, "GET", `/items/${g.item.key}`);
    const pictures = await savePictures(ctx, item);
    const h = handoff(ctx, item, pictures, language);
    const b = g.belongs;
    const message = [h.message, ...(b ? [filedLine(item, b, h.language)] : [])].join("\n");
    json.push({ ...g, handoff: { ...h, message } });
    lines.push(
      `  ${item.key} · ${item.project.name} · ${ago(g.at)}`,
      ...pictures.map((p, n) => `    ${n ? "      " : "Show: "}${p}`),
      `    ${message.replace(/\n/g, "\n    ")}`,
      ...(b ? [`    If they agree, after they decide: trail edit ${item.key} --project ${b.slug}`] : []),
    );
  }
  return { lines: [lines.join("\n")], json };
}

/** What an agent new to the project starts from, and that its first or an update is due (`briefDue`, by age). */
function briefLines(b: NextBrief, long: boolean): string {
  const { slug, name } = b.project;
  if (!b.info)
    return b.due === "write"
      ? `${name} has had work in it for ${BRIEF_DAYS} days and no brief yet. Writing its first is yours, before you finish here, not your person's: what it's for, where it stands, what was decided (with record keys), what's next, for an agent that knows nothing. From its records (trail ls --project ${slug} --type all, trail results): trail brief ${slug} --file <brief.md>`
      : "";
  const stale =
    b.due === "update"
      ? `\n  It's ${ago(b.info.at).replace(" ago", "")} old and work went on since. Bringing it up to date is yours, before you finish here: read all of it (trail brief ${slug}), then trail brief ${slug} --file <brief.md> --rev ${b.info.rev}`
      : "";
  const start = long ? b.info.excerpt : firstLines(b.info.excerpt, 300);
  return `${name}, in brief (version ${b.info.rev}, ${ago(b.info.at)}). All of it, before you start: trail brief ${slug}\n  ${start.replace(/\n+/g, "\n  ")}${stale}`;
}

/**
 * How an agent names work to its person: they follow it in the conversation, not in Trail, so each record comes with
 * what it is and how it stands, and its key is only a reference.
 */
const SAY_EACH = "(what the work is, how it stands, what you suggest; its key only beside that)";

/** The last line of trail status for an agent: what to tell its person, in a few sentences of their own. */
export const statusTellLine = (pieces: boolean) =>
  `Tell your person in a few sentences, the most pressing first${pieces ? ", a record and its follow-ups as one" : ""}: what waits for them and what you suggest, what was sent back, what's moving and who has it, what finished. Each by what its work is and how it stands, its key only beside that: they shouldn't need Trail to follow you. trail show <key> for more on any.`;

const REMIND_WHY: Record<RemindReason, string> = {
  waiting: "waiting for their call",
  sent_back: "sent back, nobody picked it up",
  stalled: "in progress, nothing has happened",
  captured: "captured, nobody looked at it",
};

/** What to bring up with the person, said once a day per record whichever session asks (`looked` says it was). */
export function remindLines(remind: Reminder[] | undefined, person: string | undefined, listed = true): string[] {
  if (!remind) return [];
  // Said outright while something is listed: it would be brought up in every session otherwise.
  if (!remind.length) return listed ? [`Nothing to bring up with ${person ?? "your person"}: what waits above is recent, or they heard of it today.`] : [];
  return [
    `Nobody has followed up on ${remind.length === 1 ? "this" : "these"}. Tell ${person ?? "your person"} in a line each ${SAY_EACH}, then get on with their work:`,
    ...remind.map(
      (r) =>
        `  ${pad(r.item.key, 6)} ${REMIND_WHY[r.reason] ?? r.reason} for ${ago(r.since).replace(" ago", "")}: ${r.item.title}${r.item.stage.type === "waiting" && r.item.last?.pictures ? ` (decided by looking: trail show ${r.item.key} has what to show them)` : ""}`,
    ),
  ];
}

/** What isn't listed of each reason: "12 more waiting (trail ls …)". */
const statusMore = (ctx: Ctx): Record<StatusRow["reason"], string> => ({
  waiting: `waiting for ${ctx.agent ? "your person" : "you"} (trail next --all)`,
  sent_back: "sent back",
  go_ahead: "approved and not taken up",
  quiet: "quiet",
  moving: "in progress",
  finished: "finished",
  dropped: "dropped",
});

/**
 * '3 not started: T-4 "Logo", T-9 "Landing"', the most pressing first, each by what it is, and how to see the rest
 * when they're not all named.
 */
export function notStartedLabel(p: StatusProject, captured: string): string {
  const records = p.not_started_records ?? [];
  const named = records.length
    ? `: ${records.map((r) => recordName(r)).join(", ")}${p.not_started > records.length ? `, … (trail ls --project ${p.slug} --type todo)` : ""}`
    : "";
  return `${p.not_started} not started${p.captured ? `, ${p.captured} ${captured}` : ""}${named}`;
}

function statusProjectLines(ctx: Ctx, p: StatusProject, person: string): string {
  const head = p.brief ? briefHead(p.brief.excerpt) : [];
  const due = p.brief_due ?? null;
  const stale = p.brief && due === "update" ? "; due an update: trail brief" : "";
  const counts = [
    ...Object.entries(p.more).map(([reason, n]) => `${n} more ${statusMore(ctx)[reason as StatusRow["reason"]]}`),
    ...(p.not_started ? [notStartedLabel(p, "of them written down by a person and not picked up")] : []),
  ];
  return [
    `${p.name}${p.brief ? ` (brief v${p.brief.rev}, ${ago(p.brief.at)}${stale})` : due === "write" ? ` (no brief yet: trail brief ${p.slug} --file <brief.md>)` : ""}`,
    ...head.map((l) => `  │ ${l}`),
    ...p.rows.map((r) => statusRowLine(ctx, r, person, p.name)),
    ...(counts.length ? [`  ${counts.join("; ")}`] : []),
  ].join("\n");
}

export function statusRowLine(ctx: Ctx, r: StatusRow, person: string, projectName: string): string {
  // The person's own agents are theirs: their name is enough.
  const by = r.by.kind === "agent" && r.by.owner?.id === person ? `⚙ ${r.by.name}` : who(r.by);
  const label =
    r.reason === "waiting"
      ? ctx.agent
        ? "with your person"
        : "waits for you"
      : r.reason === "moving"
        ? r.session === "this"
          ? "this session's"
          : r.session === "other"
            ? "another session's"
            : "in progress"
        : { sent_back: "sent back", go_ahead: "approved, not taken up", quiet: "quiet", finished: "finished", dropped: "won't do" }[r.reason];
  // Where it is in the project's workflow, when that isn't what the label says.
  const stage = r.reason === "moving" || r.reason === "quiet" ? ` · ${r.record.stage.name}` : "";
  const w = r.where && r.session !== "this" && (r.reason === "moving" || r.reason === "quiet") ? r.where : null;
  const where = w ? [w.host !== machine() ? ` on ${w.host}` : "", w.branch ? ` (${w.branch})` : ""].join("") : "";
  const note = r.note && r.reason !== "moving" && r.reason !== "quiet" ? ` · "${oneLine(r.note)}"` : "";
  const belongs =
    ctx.agent && r.belongs
      ? `\n  ${" ".repeat(21)}${belongsLine({ key: r.record.key, stage: r.record.stage, project: { name: projectName } }, r.belongs)[0]}`
      : "";
  return `  ${pad(label, 20)} ${pad(r.record.key, 6)} ${oneLine(r.record.title)}${stage} · ${by}${where} · ${ago(r.at)}${note}${belongs}`;
}

/** A brief's first lines without its headings: where the project is at, as its agents last wrote it. */
export function briefHead(excerpt: string): string[] {
  const out: string[] = [];
  for (const raw of excerpt.split("\n")) {
    const l = raw.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").trim();
    // Its first section: the next heading ends it.
    if (l.startsWith("#") && out.length) break;
    if (l && !l.startsWith("#")) out.push(l);
    if (out.length === 3) break;
  }
  return out;
}
