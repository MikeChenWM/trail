import type { GoneQuiet } from "./attention.ts";
import { z } from "zod";
import { APPROVAL_WORDS_FLAGS, personWords } from "./decided.ts";
import type { SkillRef } from "./skills.ts";
import { itemRef, type Related } from "./reading.ts";
import type { Outdated } from "./trace.ts";
import type { Piece } from "./pieces.ts";
import { inAnotherLanguage, languageInput, type Language } from "./language.ts";
import { namedChoices, pickNamed } from "./names.ts";

export * from "./skills.ts";
export * from "./skillImport.ts";
export * from "./projectDrawings.ts";
export * from "./language.ts";
export * from "./reading.ts";
export * from "./trace.ts";
export * from "./decided.ts";
export * from "./duplicates.ts";
export * from "./names.ts";
export * from "./relevance.ts";
export * from "./agentStats.ts";
export * from "./invalid.ts";
export * from "./pieces.ts";
export * from "./agentWork.ts";
export * from "./attention.ts";
export * from "./outbox.ts";

// ---- Vocabulary -----------------------------------------------------------

/**
 * What a record is belongs to its project, like its stages: an engineering project has tasks, bugs and
 * features, a publishing project tasks, campaigns and content. A kind is its key ("bug").
 */
export type Kind = string;
/** The cloud edition: where the CLI and the apps sign in unless a self-hosted server is named. */
export const CLOUD_URL = "https://ontrail.si";
/**
 * The web app's home, Needs you. `/` is a page of its own on the cloud (the landing), so the app is never
 * there: where it's asked for anyway (an old link, a self-hosted server's `/`), it's sent on here.
 */
export const HOME_ADDRESS = "/needs-you";

/** The app's lists, each at its own address (/needs-you). */
export const APP_VIEWS = ["needs-you", "open", "finished", "agents", "skills"] as const;
export type AppView = (typeof APP_VIEWS)[number];
/** The app's pages outside its lists: signing in, and signing in a CLI from another device. */
export const APP_PAGES: readonly string[] = ["/signin", "/device"];

/** What an address in the web app names. */
export type AppAddress = { home: true } | { page: string } | { view: AppView } | { record: string } | { skill: string } | { project: string };

function decoded(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * What an address in the web app names, or null when it names nothing there: the app routes on the client,
 * and the server answers any other address as not found.
 */
export function appAddressAt(path: string): AppAddress | null {
  if (APP_PAGES.includes(path)) return { page: path };
  const [head, name, more] = path.split("/").filter(Boolean).map(decoded);
  if (more !== undefined) return null;
  // `/` (the landing's, on the cloud), and the Overview page, which was taken out: both land at home.
  if (head === undefined || (head === "overview" && name === undefined)) return { home: true };
  if (name === undefined) return (APP_VIEWS as readonly string[]).includes(head) ? { view: head as AppView } : null;
  if (head === "r") return { record: name };
  if (head === "skills") return { skill: name };
  if (head === "projects") return { project: name };
  return null;
}

export const KIND_RE = /^[a-z0-9][a-z0-9-]{0,29}$/;
export interface ProjectKind {
  key: string;
  name: string;
}
const kind = (key: string, name: string): ProjectKind => ({ key, name });

export const PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PRINCIPAL_KINDS = ["human", "agent"] as const;
export type PrincipalKind = (typeof PRINCIPAL_KINDS)[number];

// ---- Stages and workflows -------------------------------------------------

/**
 * Every stage has one of these types. Projects name their stages freely; overview, lists and
 * reminders only ever look at the type. A `waiting` stage awaits approval: only a person moves a
 * record out of it, approving it or sending it back.
 */
export const STAGE_TYPES = ["todo", "active", "waiting", "done", "dropped"] as const;
export type StageType = (typeof STAGE_TYPES)[number];

export const STAGE_TYPE_LABEL: Record<StageType, string> = {
  todo: "Not started",
  active: "In progress",
  waiting: "Awaiting approval",
  done: "Done",
  dropped: "Won't do",
};

/** Stage types that still need someone's attention. */
export const OPEN_STAGE_TYPES: readonly StageType[] = ["todo", "active", "waiting"];

export interface StageRef {
  key: string;
  name: string;
  type: StageType;
}

/** A stage of a project's workflow, in order. */
export interface Stage extends StageRef {
  position: number;
}

const stage = (key: string, name: string, type: StageType): StageRef => ({ key, name, type });

/** Workflows a new project can start from. */
export const TEMPLATES = {
  engineering: {
    name: "Engineering",
    code: true,
    kinds: [kind("task", "Task"), kind("bug", "Bug"), kind("feature", "Feature")],
    stages: [
      stage("todo", "Todo", "todo"),
      stage("in-progress", "In progress", "active"),
      stage("shipped", "Shipped, to verify", "waiting"),
      stage("verified", "Verified", "done"),
      stage("wont-do", "Won't do", "dropped"),
    ],
  },
  // For code that ships to production: a person lets the change merge, and after release the agent
  // checks it online and a person confirms that evidence. Sending online acceptance back sends the record
  // back to Releasing; the agent moves it to In progress itself when the fix needs new code.
  release: {
    name: "Engineering, accepted online",
    code: true,
    kinds: [kind("task", "Task"), kind("bug", "Bug"), kind("feature", "Feature")],
    stages: [
      stage("todo", "Todo", "todo"),
      stage("in-progress", "In progress", "active"),
      stage("ready-to-merge", "Ready to merge", "waiting"),
      stage("releasing", "Releasing", "active"),
      stage("accepted-online", "Accepted online, to confirm", "waiting"),
      stage("verified", "Verified", "done"),
      stage("wont-do", "Won't do", "dropped"),
    ],
  },
  // For what goes out to others (campaigns, posts, emails): a person confirms it before it's published.
  publishing: {
    name: "Publishing",
    kinds: [kind("task", "Task"), kind("campaign", "Campaign"), kind("content", "Content")],
    stages: [
      stage("todo", "Todo", "todo"),
      stage("preparing", "Preparing", "active"),
      stage("confirm", "Confirm before publishing", "waiting"),
      stage("published", "Published", "done"),
      stage("wont-do", "Won't do", "dropped"),
    ],
  },
  personal: {
    name: "Everyday",
    kinds: [kind("task", "Task"), kind("idea", "Idea")],
    stages: [
      stage("todo", "Todo", "todo"),
      stage("following-up", "Following up", "active"),
      stage("my-call", "Needs my call", "waiting"),
      stage("done", "Done", "done"),
      stage("wont-do", "Won't do", "dropped"),
    ],
  },
} as const satisfies Record<string, { name: string; code?: boolean; kinds: readonly ProjectKind[]; stages: readonly StageRef[] }>;

export type TemplateId = keyof typeof TEMPLATES;
/** What a workspace's default project starts from: most of what people hand their agents isn't code. */
export const DEFAULT_TEMPLATE: TemplateId = "personal";
export const TEMPLATE_IDS = Object.keys(TEMPLATES) as TemplateId[];

// What a person does. It picks what the default project starts as, and tells their agents who they work
// for. Agents read it; only the person sets it.
const everyday = (...more: ProjectKind[]) => [kind("task", "Task"), kind("idea", "Idea"), ...more];
export const JOBS = {
  founder: { name: "Founder", template: "personal", kinds: everyday(kind("decision", "Decision")) },
  product: { name: "Product", template: "personal", kinds: everyday(kind("spec", "Spec")) },
  engineer: { name: "Engineer", template: "engineering", kinds: [...TEMPLATES.engineering.kinds] },
  marketing: { name: "Marketing", template: "publishing", kinds: [...TEMPLATES.publishing.kinds] },
  operations: { name: "Operations", template: "personal", kinds: everyday(kind("process", "Process")) },
  research: { name: "Research", template: "personal", kinds: [kind("task", "Task"), kind("question", "Question"), kind("report", "Report")] },
  design: { name: "Design", template: "personal", kinds: everyday(kind("design", "Design")) },
  other: { name: "Something else", template: "personal", kinds: everyday() },
} as const satisfies Record<string, { name: string; template: TemplateId; kinds: readonly ProjectKind[] }>;
export type JobId = keyof typeof JOBS;
export const JOB_IDS = Object.keys(JOBS) as JobId[];

/** "Sam, founder": how an agent reads about its person. Nothing when they didn't say. */
export function jobLabel(job: string | null | undefined): string | null {
  const j = job && job !== "other" ? JOBS[job as JobId] : undefined;
  return j ? j.name.toLowerCase() : null;
}

/**
 * A change to a person's own settings, `PATCH /me` with only the fields that change: what they do (theirs
 * alone), the language their agents use with them and whether each record gets a session of its own (theirs,
 * or their agent's with their words, `said`).
 */
export const meInput = z
  .object({
    job: z
      .enum(JOB_IDS as [JobId, ...JobId[]])
      .nullable()
      .optional(),
    language: languageInput.shape.language.optional(),
    own_sessions: z.boolean().optional(),
    /** Where the person is, as their own device knows it: an IANA name such as Asia/Shanghai. */
    time_zone: z.string().trim().min(1).max(64).refine(isTimeZone, "an IANA time zone, such as Asia/Shanghai").optional(),
    ...personWords,
  })
  .refine((m) => m.job !== undefined || m.language !== undefined || m.own_sessions !== undefined || m.time_zone !== undefined, {
    message: "Say what to change: job, language, own_sessions or time_zone.",
  });

/**
 * A machine as people name it: "Sams-MacBook-Pro.local", "sams-macbook-pro" and "Sams-MacBook-Pro.lan" are one
 * machine, since a Mac's hostname changes with the network it's on.
 */
export function machineName(host: string): string {
  return host
    .trim()
    .replace(/\.$/, "")
    .replace(/\.(local|lan|home|localdomain|home\.arpa)$/i, "");
}

/** Whether two hosts an agent said it runs on are the same machine (machineName); none is only none. */
export function sameMachine(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return machineName(a).toLowerCase() === machineName(b).toLowerCase();
}

/** A time zone this runtime knows by its IANA name (Asia/Shanghai, UTC). */
export function isTimeZone(zone: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** A project about code knows where its code is (its repo); a project for other work doesn't. */
export function needsRepo(template: TemplateId): boolean {
  return "code" in TEMPLATES[template] && TEMPLATES[template].code === true;
}

/** Stages of a template, with positions. */
export function templateStages(id: TemplateId): Stage[] {
  return TEMPLATES[id].stages.map((s, position) => ({ ...s, position }));
}

/** Returns why a workflow is unusable, or null when it is fine. */
export function validateWorkflow(stages: readonly StageRef[]): string | null {
  if (!stages.length) return "A workflow needs at least one stage.";
  if (stages[0]!.type !== "todo") return "The first stage must be of type todo: new records start there.";
  if (new Set(stages.map((s) => s.key)).size !== stages.length) return "Stage keys must be unique.";
  if (!stages.some((s) => s.type === "done")) return "A workflow needs at least one done stage.";
  if (stages.filter((s) => s.type === "dropped").length > 1) return "A workflow can have at most one won't-do stage.";
  const line = stages.filter((s) => s.type !== "dropped");
  if (line.at(-1)!.type === "waiting") return "An approval stage can't be the last stage: approving it needs somewhere to go.";
  return null;
}

// ---- Moving records between stages ----------------------------------------

/** What actually happens to a record. */
// What a move does: send_back is sending back.
export const MOVES = ["move", "approve", "send_back", "drop"] as const;
export type Move = (typeof MOVES)[number];

/**
 * `said`: when an agent decides at an approval for its person, the words its person used to decide. A person decides at
 * an approval; where they say it (the app, a terminal, or to their agent) doesn't matter, and the record
 * keeps how it was said.
 * `show`: how many pictures come with the move: what the person at the approval looks at. 0 says there's nothing
 * to look at; left out says nobody thought about it.
 */
export type MoveRequest = { action: Move; to?: string; said?: string; show?: number };

export type MoveErrorCode =
  | "agents_only" // a person tried something only agents do
  | "people_only" // only a person does this: deciding at an approval, moving the workspace, stopping an agent, …
  | "awaiting_approval" // the record waits at an approval for a person
  | "approval_ahead" // the target lies beyond an approval
  | "not_awaiting_approval" // approve / send back on a record that is not awaiting approval
  | "unknown_stage"
  | "invalid_transition"
  | "note_required"
  | "show_required" // an agent brought a record to an approval without what there is to look at
  | "person_needed" // an agent decided at an approval without its person's words
  | "ask_outdated"; // an agent handed on an approval to a question asked before the result's newest version

/**
 * What may be wrong with how an ask is worded. Only structure refuses a move (who decides, what comes before an
 * approval, the version); wording is guessed at, so it's said in the receipt and marked on the person's card,
 * never refused: the agent may ask again, and the person decides anyway.
 * - `note_unclear`: the note asks nothing, or speaks in commit ids.
 * - `note_language`: it isn't in the language the agent's person works in.
 * - `nothing_to_read`: the person has nothing but the note to read: no result, changes, link or pictures.
 */
export const ASK_WARNINGS = ["note_unclear", "note_language", "nothing_to_read"] as const;
export type AskWarning = (typeof ASK_WARNINGS)[number];

export type MovePlan =
  /**
   * `warnings`: into an approval, what may be wrong with how it's asked. `afterNewer`: a person approving a question
   * a newer version of the result came after: it stands, marked so.
   */
  | {
      ok: true;
      action: Move;
      to: Stage;
      noteRequired: boolean;
      showRequired?: boolean;
      warnings?: { code: AskWarning; message: string }[];
      afterNewer?: Outdated;
    }
  /** `missing`: into an approval, every one of its checks the move failed, in the order `message` gives them; `code` is the first. */
  | { ok: false; code: MoveErrorCode; message: string; missing?: MoveErrorCode[] };

function err(code: MoveErrorCode, message: string): MovePlan {
  return { ok: false, code, message };
}

/**
 * A question: a question mark as Latin, CJK, Arabic, Armenian and Ethiopic write it (and the emoji), or
 * Japanese ending one in ka (U+304B), or Chinese in ma or ne (U+5417, U+5462). Greek's is the semicolon, so
 * Greek isn't told apart; it's only ever a warning.
 */
const QUESTION = /[?\uFF1F\uFE56\u061F\u055E\u1367\u2753\u2754]|[\u304B\u5417\u5462](?:[。．！!，,\s]|$)/m;
/** Web addresses, whose ? starts a query, not a question. */
const ADDRESS = /\bhttps?:\/\/\S+/g;
/** A commit id: 7 to 40 hex characters with a digit and a letter, not inside a word, link or longer id. */
const COMMIT_ID = /(?<![\w/#.-])(?=[0-9a-f]{0,39}[a-f])(?=[0-9a-f]{0,39}\d)[0-9a-f]{7,40}(?![\w-])/;

const NO_QUESTION =
  "Your note doesn't seem to ask anything. Ask the one thing only your person can answer first, with what you suggest, as in \"Release it now? I'd release: …\", or ask if it can close; then what shows it, what you couldn't check, what a yes sets off.";

/**
 * What's likely wrong with the note on a move into an approval, from notes agents really wrote: one that asks
 * nothing ("research done, over to you", "CI all green") leaves the person nothing to answer, and a commit id says
 * nothing to them (what changed is shown beside the note). A guess from the words, so a warning. Null when it
 * looks fine.
 */
export function approvalNoteProblem(note: string): string | null {
  if (!QUESTION.test(note.replace(ADDRESS, ""))) return NO_QUESTION;
  const id = COMMIT_ID.exec(note)?.[0];
  if (id)
    return `Your note speaks in a commit id (${id}): your person sees what changed beside it. Say what it means for them instead: what's different now, whether it's live, whether it can be undone.`;
  return null;
}

/**
 * What a person at an approval can read besides the note, for an agent's move into one. Left out (as
 * `availableMoves` does: it can't know what a move will carry), it isn't checked.
 */
export interface ApprovalReading {
  /** The record's key, for the commands in the refusal and the warnings. */
  ref: string;
  result: boolean;
  /** Code changes on the record, or carried by this move. */
  changes: boolean;
  /** A link on the record, or the move's --url. */
  link: boolean;
  /** Whether the project is about code. */
  code: boolean;
  /** At an approval: what came after its question (Outdated). */
  outdated?: Outdated | null;
  /** The language the agent's person works in, which the note is to be in; unknown, it isn't looked at. */
  language?: Language | null;
  /** The caller's CLI is older than the one this server hands out (or isn't one): it may not know --show yet. */
  cliBehind?: boolean;
}

/**
 * Whether a move into an approval leaves the person nothing to read but the note: no result, no code changes, no
 * link, no pictures. Research, an analysis or a plan reached approvals in a note alone, its finding squeezed into a
 * paragraph; what the person decides from goes in a result. A warning: an errand needs nothing to read.
 */
export function nothingToRead(r: ApprovalReading, pictures: number): boolean {
  return !(r.result || r.link || r.changes || pictures > 0);
}

/** What an ask's warning says to the agent: the same words when it's made and whenever it's read back. */
export interface AskWarned {
  /** The approval it was asked at, by name. */
  approval: string;
  note: string;
  /** The record's key, for the commands in it. */
  ref: string;
  /** Whether the project is about code. */
  code: boolean;
  language?: Language | null;
}

/** Each warning on an ask, said: by `planMove` as the move goes through, and again to whoever reads it at the approval. */
export function askWarnings(codes: readonly AskWarning[], a: AskWarned): { code: AskWarning; message: string }[] {
  const say: Record<AskWarning, () => string> = {
    note_unclear: () => approvalNoteProblem(a.note) ?? NO_QUESTION,
    note_language: () =>
      `Your note isn't in ${a.language?.name ?? "the language your person works in"}${a.language ? ", the language your person works in" : ""}: they read it as it is, often on a phone. Code, commands and names stay as they are.`,
    nothing_to_read: () =>
      [
        `The person at "${a.approval}" has nothing to read but your note: no result, no changes, no link, no pictures.`,
        `If they decide from a finding, put it in a result (trail skill trail-result --for ${a.ref}; trail result ${a.ref} --file <report.md>), then ask again with the same move.`,
        a.code ? "Its code is in another checkout? Move it from there, or add --changes." : "",
        "Only an errand? Then it's fine as it is.",
      ]
        .filter(Boolean)
        .join(" "),
  };
  return codes.map((code) => ({ code, message: say[code]() }));
}

/** What a person is refused when they do an agent's part: the one wording of that rule, wherever it's met. */
export const PEOPLE_ONLY = "People capture records, and approve them or send them back; everything else is an agent's job. Tell your agent what to change.";

function findStage(wf: readonly Stage[], ref: string): Stage | undefined {
  const pick = pickNamed(wf, ref, (s) => s);
  return "found" in pick ? pick.found : undefined;
}

/**
 * The only place that decides whether a record may change stage. Rules:
 * - People only approve records at approvals or send them back. Agents do every other move.
 * - Only a person moves a record out of an approval: approving goes to the next stage, sending back goes to the
 *   nearest in-progress stage before the approval and needs a reason (the agent's next instruction).
 * - Agents may move into an approval, with a note and the pictures it's decided by (or that there's nothing to
 *   look at), but never jump past one. How the note is worded, and whether there's more to read, is warned
 *   about, never refused (`ASK_WARNINGS`).
 * - Won't do, and reopening a finished record, need a note.
 */
/**
 * An approval an agent hands on, refused because a new version of the result came after the question its person
 * answered: they were never asked about it. A person approving it themselves isn't refused (`afterNewer`).
 */
function outdatedAsk(approval: Stage, ref: string): MovePlan {
  return err(
    "ask_outdated",
    `A new version of the result came after your question at "${approval.name}", so your person was never asked about it, and an approval can't stand on it. Ask again with what's new (trail move ${ref} ${approval.key} with a new --note and --show), then hand on their answer to that.`,
  );
}

/**
 * A move into an approval: what it lacks, in one refusal, so an agent fixes it in one go instead of one try per
 * thing: the note, then the pictures. Once it goes through, what may be wrong with how it's asked comes back as
 * warnings: the note's question, ids and language, then something to read besides the note.
 */
function approvalChecks(
  approval: Stage,
  note: string | null | undefined,
  show: number | undefined,
  given?: ApprovalReading | Pick<ApprovalReading, "outdated">,
): MovePlan {
  const reading = given && "ref" in given ? given : undefined;
  const problems: { code: MoveErrorCode; message: string }[] = [];
  const said = note?.trim() ? note : null;
  if (!said)
    problems.push({
      code: "note_required",
      message: `Say what the person at "${approval.name}" needs to decide it (--note): what you found and what shows it, what you didn't check, and the one question that's theirs, with what you suggest.`,
    });
  if (show === undefined)
    problems.push({
      code: "show_required",
      message: `What does the person at "${approval.name}" look at to answer your question? Is it how something looks (an icon, a page, a layout, options to pick from)? Take a picture of the real thing as it is now, each option in it, and add --show <picture> (PNG, JPEG, GIF or WebP; repeat it for more). --show none is for a question nobody has to look at anything for.${reading?.cliBehind ? " No --show in your trail? Run: trail upgrade" : ""}`,
    });
  if (problems.length) {
    const [first] = problems;
    if (problems.length === 1) return err(first!.code, first!.message);
    return {
      ok: false,
      code: first!.code,
      message: [
        `"${approval.name}" needs ${problems.length} things before it can ask; send them in one move:`,
        ...problems.map((p, i) => `${i + 1}. ${p.message}`),
      ].join("\n"),
      missing: problems.map((p) => p.code),
    };
  }
  const language = reading?.language;
  const codes: AskWarning[] = [];
  if (approvalNoteProblem(said!)) codes.push("note_unclear");
  if (language && inAnotherLanguage(said, language.tag)) codes.push("note_language");
  if (reading && nothingToRead(reading, show ?? 0)) codes.push("nothing_to_read");
  const warnings = askWarnings(codes, { approval: approval.name, note: said!, ref: reading?.ref ?? "<ref>", code: !!reading?.code, language });
  return { ok: true, action: "move", to: approval, noteRequired: true, showRequired: true, ...(warnings.length ? { warnings } : {}) };
}

export function planMove(
  wf: readonly Stage[],
  currentKey: string,
  req: MoveRequest,
  actor: PrincipalKind,
  note?: string | null,
  /** For a move into an approval, what the person reads there; at an approval, `outdated` alone does. */
  reading?: ApprovalReading | Pick<ApprovalReading, "outdated">,
): MovePlan {
  const cur = wf.find((s) => s.key === currentKey);
  if (!cur) return err("invalid_transition", `The record's stage "${currentKey}" is not in this workflow.`);
  const line = wf.filter((s) => s.type !== "dropped");
  const r = req;
  const hasNote = Boolean(note?.trim());
  const needNote = (plan: MovePlan & { ok: true }, why: string): MovePlan => (hasNote ? plan : err("note_required", why));

  if (r.action === "approve" || r.action === "send_back") {
    if (actor !== "human" && !req.said?.trim()) {
      return err(
        "person_needed",
        `A person approves or sends back. Ask yours whether to ${r.action === "send_back" ? "send it back" : "approve it"}; when they decide, record it with their words and yours: ${APPROVAL_WORDS_FLAGS}.`,
      );
    }
    if (cur.type !== "waiting")
      return err("not_awaiting_approval", `This record is in "${cur.name}", which isn't awaiting approval; approving and sending back only apply there.`);
    // A person approving it themselves sees what's there now; an agent's person answered only the question.
    const outdated = r.action === "approve" ? reading?.outdated : undefined;
    if (outdated && actor !== "human") return outdatedAsk(cur, reading && "ref" in reading ? reading.ref : "<ref>");
    const i = line.indexOf(cur);
    if (r.action === "approve") return { ok: true, action: "approve", to: line[i + 1]!, noteRequired: false, ...(outdated ? { afterNewer: outdated } : {}) };
    const before = line.slice(0, i).reverse();
    const to = before.find((s) => s.type === "active") ?? before.find((s) => s.type !== "waiting");
    if (!to) return err("invalid_transition", `There is no stage before "${cur.name}" to send the record back to.`);
    return needNote({ ok: true, action: "send_back", to, noteRequired: true }, "Say what needs to change (--note); it becomes the agent's next instruction.");
  }

  if (actor === "human") {
    return err("agents_only", PEOPLE_ONLY);
  }
  const target = r.action === "drop" ? wf.find((s) => s.type === "dropped") : r.to ? findStage(wf, r.to) : undefined;
  // At an approval an agent may only ask again: a move into the approval it's at, with a new question.
  const again = cur.type === "waiting" && r.action === "move" && target === cur;
  if (cur.type === "waiting" && !again) {
    return err(
      "awaiting_approval",
      `This record awaits approval at "${cur.name}": a person approves it or sends it back. You can post progress with \`trail comment\`, or ask again with a new note: trail move ${reading && "ref" in reading ? reading.ref : "<ref>"} ${cur.key} --note "…".`,
    );
  }

  if (!target) {
    if (r.action === "drop") return err("invalid_transition", "This workflow has no won't-do stage.");
    const keys = namedChoices(wf);
    return err("unknown_stage", r.to ? `No stage "${r.to}" in this project. Stages: ${keys}.` : `Say which stage to move to. Stages: ${keys}.`);
  }
  if (target === cur && !again) return err("invalid_transition", `The record is already in "${cur.name}".`);

  if (target.type === "dropped") {
    if (cur.type === "done")
      return err(
        "invalid_transition",
        "This record is already done, so it isn't dropped. To work on it again, move it back to a stage in progress: trail move <ref> <stage> --note why.",
      );
    return needNote(
      { ok: true, action: "drop", to: target, noteRequired: true },
      "Say why it won't be done (--note): duplicate, won't fix, or works as intended.",
    );
  }

  if (cur.type === "done" || cur.type === "dropped") {
    if (target.type !== "todo" && target.type !== "active") {
      return err("invalid_transition", `A finished record only moves back into a not-started or in-progress stage.`);
    }
    return needNote({ ok: true, action: "move", to: target, noteRequired: true }, "Say why it is being reopened (--note).");
  }

  const from = line.indexOf(cur);
  const to = line.indexOf(target);
  const approval = line.slice(from + 1, to).find((s) => s.type === "waiting");
  if (approval) {
    return err(
      "approval_ahead",
      `"${approval.name}" comes before "${target.name}" and needs a person's approval. Move the record to "${approval.name}" and wait for a person to approve it.`,
    );
  }
  if (target.type === "waiting") return approvalChecks(target, note, req.show, reading);
  if (req.show) return err("invalid_transition", `Pictures to decide by (--show) go with a move into an approval stage, and "${target.name}" isn't one.`);
  return { ok: true, action: "move", to: target, noteRequired: false };
}

/** A record's newest move, approval, send-back or drop: what it was, the stage it went to, and its note. */
export interface LastMove {
  action: Move;
  to: string;
  note: string | null;
  by: Principal;
}

/** Within these minutes, the same comment again from the same agent is the one it wrote: a retry, kept once. */
export const SAME_WRITE_MINUTES = 10;

/**
 * A move asked for again once it has taken effect, as an agent does whose answer was lost: what to say
 * instead of moving it twice. Null when it's a move to make, or for planMove to refuse.
 * - A move into the stage the record is in, or a drop of one that's dropped, changes nothing. At an approval only
 *   the same question again does: a new note there is a new question, and so is any once the one asked is
 *   `outdated` (a new version of the result came after it).
 * - An approval or send-back that was the record's newest move, while the record is still where it put it.
 */
export function alreadyMoved(
  wf: readonly Stage[],
  currentKey: string,
  req: MoveRequest,
  actor: PrincipalKind,
  note: string | null | undefined,
  last: LastMove | null,
  outdated?: boolean,
): string | null {
  const cur = wf.find((s) => s.key === currentKey);
  if (!cur) return null;
  const r = req;
  const sameNote = !!last && last.to === cur.key && (note ?? "").trim() === (last.note ?? "").trim();
  if (r.action === "approve" || r.action === "send_back") {
    if (actor !== "human" && !req.said?.trim()) return null;
    if (cur.type === "waiting" || last?.action !== r.action || last.to !== cur.key) return null;
    // An agent approves or sends back only with its person's words: the decision is theirs.
    const who = last.by.kind === "agent" && last.by.owner ? `${last.by.owner.name}, via ${last.by.name}` : last.by.name;
    return `Already ${r.action === "approve" ? "approved" : "sent back"} by ${who}: it's in "${cur.name}". Nothing changed.`;
  }
  if (actor === "human") return null;
  const target = r.action === "drop" ? wf.find((s) => s.type === "dropped") : r.to ? findStage(wf, r.to) : undefined;
  if (target !== cur) return null;
  if (cur.type === "waiting")
    return !outdated && last?.action === "move" && sameNote ? `Already asked at "${cur.name}" with this note. Nothing changed.` : null;
  return `Already in "${cur.name}". Nothing changed.${note?.trim() && !sameNote ? " Your note wasn't kept: add it with trail comment." : ""}`;
}

/** One thing the caller can do to a record right now. */
export interface MoveOption {
  action: Move;
  /** What's typed for it: `trail <verb>`. Sending back is "send_back" to the API and send-back to everyone. */
  verb: string;
  to: StageRef;
  note_required: boolean;
  /** Into an approval: the pictures the person decides by go with it (--show), or --show none. */
  show_required?: boolean;
  /** An agent may make this move only with its person's words (--said): a decision at an approval. */
  said_required?: boolean;
}

/** Every move `actor` may make from the current stage; always agrees with `planMove`. */
export function availableMoves(wf: readonly Stage[], currentKey: string, actor: PrincipalKind, outdated?: Outdated | null): MoveOption[] {
  const requests: MoveRequest[] =
    actor === "human"
      ? [{ action: "approve" }, { action: "send_back" }]
      : [
          ...wf.filter((s) => s.type !== "dropped").map((s) => ({ action: "move" as const, to: s.key, show: 0 })),
          { action: "drop" },
          { action: "approve", said: "…" },
          { action: "send_back", said: "…" },
        ];
  const out: MoveOption[] = [];
  for (const req of requests) {
    // Asking again at the approval it's at is left out: receipts name it when the question is outdated.
    if (req.action === "move" && req.to === currentKey) continue;
    const plan = planMove(wf, currentKey, req, actor, "Is the note fine?", outdated ? { outdated } : undefined);
    if (plan.ok)
      out.push({
        action: plan.action,
        verb: verbOf(plan.action),
        to: refOf(plan.to),
        note_required: plan.noteRequired,
        ...(plan.showRequired ? { show_required: true } : {}),
        ...(req.said ? { said_required: true } : {}),
      });
  }
  return out;
}

/** What's typed for a move: the API's "send_back" is send-back to people and agents. */
/** What people and agents type for a move: send_back is send-back. */
export const verbOf = (action: Move): string => (action === "send_back" ? "send-back" : action === "approve" ? "approve" : action);

export function refOf(s: StageRef): StageRef {
  return { key: s.key, name: s.name, type: s.type };
}

// ---- API shapes -----------------------------------------------------------

/**
 * The words the API speaks, which a CLI sends as trail-api. It goes up when they change with no way back;
 * a CLI that sends an older one, or none, is told to upgrade before anything else.
 */
export const API_VERSION = 5;

/** What an older CLI is told, before anything it asked. */
export const cliOutdated = (server: string) =>
  `This trail is older than ${server}, whose commands changed. Run: trail upgrade (a trail that came with the Trail app updates with the app), then trail help, then run the command again.`;

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** "Acme admin" → "acme-admin"; empty when nothing usable is left. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

/**
 * What a project can be marked with: its first letter, or one of these, in one of a few colors. An agent
 * picks (`trail project icon`); a person tells their agent. Names say what they show, so an agent can
 * choose without seeing them, and a person can't judge by them: the drawings are in projectDrawings.ts.
 */
export const PROJECT_ICONS = [
  // software
  "code",
  "terminal",
  "bug",
  "git-branch",
  "database",
  "server",
  "cloud",
  "cpu",
  "globe",
  "smartphone",
  "monitor",
  "package",
  "plug",
  "key",
  "lock",
  "shield",
  "bot",
  // making and planning
  "rocket",
  "sparkles",
  "zap",
  "flame",
  "target",
  "flag",
  "compass",
  "map",
  "mountain",
  "route",
  "footprints",
  "lightbulb",
  "flask",
  "puzzle",
  "wrench",
  "layers",
  "box",
  "folder",
  "hash",
  "search",
  // business
  "briefcase",
  "building",
  "store",
  "cart",
  "card",
  "wallet",
  "chart",
  "trending-up",
  "handshake",
  "scale",
  "trophy",
  // words and people
  "megaphone",
  "mail",
  "message",
  "phone",
  "calendar",
  "clock",
  "bell",
  "inbox",
  "file",
  "book",
  "notebook",
  "pencil",
  "languages",
  "users",
  "user",
  "graduation-cap",
  // media
  "palette",
  "image",
  "camera",
  "video",
  "music",
  "mic",
  "tv",
  "gamepad",
  // life
  "heart",
  "dumbbell",
  "stethoscope",
  "baby",
  "paw",
  "leaf",
  "sun",
  "house",
  "plane",
  "car",
  "utensils",
  "coffee",
  "gift",
  "star",
  "scissors",
] as const;
export type ProjectIcon = (typeof PROJECT_ICONS)[number];

export const PROJECT_COLORS = ["gray", "red", "orange", "amber", "green", "teal", "blue", "indigo", "purple", "pink"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

/** A number that's always the same for the same text, to pick a color by. */
export function hash(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/** The color a project shows in. Gray is only ever picked, so an unpicked project stands out from the text around it. */
export const projectColor = (p: { slug: string; color?: ProjectColor | null }): ProjectColor =>
  p.color ?? PROJECT_COLORS[1 + (hash(p.slug) % (PROJECT_COLORS.length - 1))]!;

const iconField = z.enum(PROJECT_ICONS, { errorMap: () => ({ message: `letter, or one of: ${PROJECT_ICONS.join(", ")}` }) });
const colorField = z.enum(PROJECT_COLORS, { errorMap: () => ({ message: `one of: ${PROJECT_COLORS.join(", ")}` }) });

/** Change a project's mark; what's left out stays. `icon: null` is its first letter. */
export const projectMarkInput = z
  .object({ icon: iconField.nullable().optional(), color: colorField.optional() })
  .refine((v) => v.icon !== undefined || v.color !== undefined, { message: "Nothing to change: give an icon or a color." });

/** A workspace's name, as people see it. Its prefix (the T in T-12) never changes: it's in every record key. */
export const workspaceInput = z.object({
  name: z.string().trim().min(1).max(60),
  /** An agent renaming it for its person: their words. */
  ...personWords,
});

export const createProjectInput = z.object({
  name: z.string().trim().min(1).max(60),
  slug: z.string().trim().regex(SLUG_RE, "lowercase letters, digits and dashes").optional(),
  /** Where its approvals are: always said, since no one template fits every project. */
  template: z.enum(TEMPLATE_IDS as [TemplateId, ...TemplateId[]]),
  icon: iconField.nullable().optional(),
  color: colorField.optional(),
  /** An agent making it for its person: their words. */
  ...personWords,
});
export type CreateProjectInput = z.input<typeof createProjectInput>;

/** A person moves a project onto another template's stages (layer 1: people set where they sign off). */
export const projectTemplateInput = z.object({
  template: z.enum(TEMPLATE_IDS as [TemplateId, ...TemplateId[]]),
  /** An agent switching it for its person: their words. */
  ...personWords,
});

/**
 * Where a code project's code is, which an agent sets from the checkout it works in (`trail project repo`): a remote
 * (github.com/acme/app), or "local only: <path>" for a checkout with none. What work merges into and what to run
 * before shipping are the repository's own rules, not Trail's.
 */
export const projectRepoInput = z.object({
  repo: z.string().trim().min(1).max(200),
});

const kindField = z.string().trim().toLowerCase().regex(KIND_RE, "a kind key: lowercase letters, digits and dashes");

/** What a record's body or a comment holds, in characters: the rest goes in a file. */
export const BODY_MAX = 20_000;

export const createItemInput = z.object({
  /** One of the project's kinds; its first kind when left out. */
  kind: kindField.optional(),
  title: z.string().trim().min(1, "a title is needed").max(200, "a title holds 200 characters; put the rest in the body"),
  body: z.string().max(BODY_MAX).optional().default(""),
  priority: z.enum(PRIORITIES).optional().default("P2"),
  /** The project's slug or name, as long as a name may be; the workspace's default project when left out. */
  project: z.string().trim().min(1).max(60).optional(),
  /** Idempotency key: retrying with the same key returns the same item. */
  key: z.string().trim().min(1).max(200).optional(),
  /** The record it's a part of: split from a request, it follows up the record the person's words are on. */
  follow_up_of: itemRef.optional(),
});
export type CreateItemInput = z.input<typeof createItemInput>;

export const updateItemInput = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    body: z.string().max(BODY_MAX).optional(),
    priority: z.enum(PRIORITIES).optional(),
    kind: kindField.optional(),
    /** Another project, by slug: the record moves there with its history, into the stage in the same place. */
    project: z.string().trim().min(1).max(60).optional(),
    version: z.number().int().positive(),
  })
  .refine((v) => v.title !== undefined || v.body !== undefined || v.priority !== undefined || v.kind !== undefined || v.project !== undefined, {
    message: "Nothing to change: give a title, body, priority, kind or project.",
  });
export type UpdateItemInput = z.input<typeof updateItemInput>;

// ---- what an agent changed ------------------------------------------------------------
// When an agent moves a record, the CLI reads the git checkout it runs in and sends what changed:
// branch, base, commits, and lines per file. The server keeps it on that move's event (history
// lives in events), so a person at the approval sees what they are signing off on.

const changedFile = z.object({
  path: z.string().min(1).max(500),
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
  /** Binary files have no line counts. */
  binary: z.boolean().optional(),
  /** New, and not yet added to git. */
  untracked: z.boolean().optional(),
});
export type ChangedFile = z.infer<typeof changedFile>;

/** At most this many files are kept per move; the totals still count all of them. */
export const MAX_CHANGED_FILES = 300;
/** At most this many of a move's commits are named, newest first; `commits` still counts all of them. */
export const MAX_COMMITS_NAMED = 20;
/** The longest commit subject kept. One longer is left out of the list, never cut: what agents read is whole. */
export const COMMIT_SUBJECT_MAX = 1000;

const commitRef = z.object({ sha: z.string().regex(/^[0-9a-f]{4,40}$/), subject: z.string().max(COMMIT_SUBJECT_MAX) });
export type CommitRef = z.infer<typeof commitRef>;

export const changesInput = z.object({
  branch: z.string().trim().min(1).max(200),
  base: z.string().trim().min(1).max(200),
  commits: z.number().int().min(0),
  file_count: z.number().int().min(0),
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
  files: z.array(changedFile).max(MAX_CHANGED_FILES),
  /** The commit the checkout was at, so the work can be found once it's merged. */
  head: z
    .string()
    .regex(/^[0-9a-f]{4,40}$/)
    .optional(),
  /** The commits since the base, newest first. */
  log: z.array(commitRef).max(MAX_COMMITS_NAMED).optional(),
});

/** The totals, which every list row carries. */
export interface ChangeStat {
  branch: string;
  base: string;
  commits: number;
  file_count: number;
  added: number;
  removed: number;
  head?: string;
}

/** The full summary, on a record's detail: the totals plus each file and commit, and when it was taken. */
export interface Changes extends ChangeStat {
  files: ChangedFile[];
  log?: CommitRef[];
  at: string;
}

export const CHANGE_KINDS = ["code", "test", "docs", "generated"] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];
export const CHANGE_KIND_LABEL: Record<ChangeKind, string> = { code: "Code", test: "Tests", docs: "Docs", generated: "Generated" };

/**
 * The names Trail gives things (a new workspace's first project, the templates, their stages and kinds,
 * jobs, stage types, kinds of change), which stay until someone renames them. Trail's screens show these
 * in the person's language; a name a person or agent chose shows as it is.
 */
export const BUILT_IN_NAMES: ReadonlySet<string> = new Set([
  "General",
  ...Object.values(TEMPLATES).flatMap((x) => [x.name, ...x.stages.map((s) => s.name), ...x.kinds.map((k) => k.name)]),
  ...Object.values(JOBS).flatMap((j) => [j.name, ...j.kinds.map((k) => k.name)]),
  ...Object.values(STAGE_TYPE_LABEL),
  ...Object.values(CHANGE_KIND_LABEL),
]);

const GENERATED_RE =
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|cargo\.lock|go\.sum|poetry\.lock|uv\.lock|gemfile\.lock|composer\.lock|flake\.lock)$|(^|\/)(dist|build|out|vendor|generated|__generated__|__snapshots__)\/|\.(min\.(js|css)|map|snap|pb\.go)$|_pb2\.py$|\.generated\./;
const TEST_RE = /(^|\/)(__tests__|tests?|spec|e2e|fixtures)\/|\.(test|spec)\.[a-z0-9]+$|_test\.(go|py|rb)$|(^|\/)test_[^/]+\.py$/;
const DOCS_RE = /\.(md|mdx|rst|txt|adoc)$|(^|\/)docs?\//;

/** Sorts a changed file so a person can tell the work from the noise: tests, docs and generated files. */
export function changeKind(path: string): ChangeKind {
  const p = path.toLowerCase();
  if (GENERATED_RE.test(p)) return "generated";
  if (TEST_RE.test(p)) return "test";
  if (DOCS_RE.test(p)) return "docs";
  return "code";
}

/** Lines added and removed per kind, in CHANGE_KINDS order, leaving out kinds with no files. */
export function changesByKind(files: ChangedFile[]): { kind: ChangeKind; files: number; added: number; removed: number }[] {
  return CHANGE_KINDS.map((kind) => {
    const of = files.filter((f) => changeKind(f.path) === kind);
    return { kind, files: of.length, added: of.reduce((n, f) => n + f.added, 0), removed: of.reduce((n, f) => n + f.removed, 0) };
  }).filter((k) => k.files > 0);
}

/** A git remote as host/owner/repo, without how it's reached or who signs in to it. */
export function repoId(remote: string): string {
  return remote
    .trim()
    .replace(/^git@([^:]+):/, "$1/")
    .replace(/^[a-z+]+:\/\/(?:[^@/]+@)?/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");
}

export function sameRepo(a: string, b: string): boolean {
  const [x, y] = [repoId(a).toLowerCase(), repoId(b).toLowerCase()];
  return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}

/** Work is only starting on this move, so whatever the checkout holds isn't this record's. */
export const startsWork = (from: StageType, to: StageType) => from === "todo" && to === "active";

/**
 * Why a checkout's changes don't belong on this move, or null when they do. The CLI sends what the
 * current folder holds, which isn't always the record's work. `asked`: the agent said --changes.
 */
export function changesLeftOut(m: {
  from: StageType;
  to: StageType;
  hasResult: boolean;
  /** Whether the project is about code. */
  code: boolean;
  repo?: string;
  projectRepo?: string;
  asked?: boolean;
  /**
   * What the checkout holds: nothing committed and only files git doesn't know is no one's work yet. Nothing
   * at all still carries where the checkout is (its head), so it isn't left out.
   */
  changes?: { commits: number; file_count: number; files: { untracked?: boolean }[] };
}): string | null {
  if (startsWork(m.from, m.to)) return "work is only starting";
  if (m.asked) return null;
  if (m.hasResult) return "the record has a result";
  if (!m.code) return "the project isn't about code";
  const c = m.changes;
  if (c && !c.commits && c.files.length && c.files.length === c.file_count && c.files.every((f) => f.untracked))
    return "nothing is committed or edited here, only new files git doesn't track";
  if (m.repo && m.projectRepo && !sameRepo(m.repo, m.projectRepo)) return `this checkout is ${repoId(m.repo)}, the project's is ${repoId(m.projectRepo)}`;
  return null;
}

// ---- results ---------------------------------------------------------------------------
// What the work produced when it isn't code: a Markdown document on the server, so the person deciding
// reads it on whatever device they're on. Records carry its start; the whole text is its own request,
// so a long report never fills an agent's context by accident.

/**
 * A file's name as it can be written on any machine: what Windows refuses (\\ / : * ? " < > |, control
 * characters, a name like CON or a trailing dot or space) becomes _, so a record's files save anywhere.
 */
export function safeFileName(name: string): string {
  let out = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/[. ]+$/, "");
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(out)) out = `_${out}`;
  return out || "file";
}

/** Links open on any device, so only web addresses; this also keeps javascript: and file: out. */
export const isWebAddress = (url: string) => {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
};

const webAddress = z
  .string()
  .trim()
  .max(2000)
  .url()
  .refine(isWebAddress, "only http and https addresses; for a file on this machine, send its text with trail result <ref> --file <path>");

export const MAX_RESULT = 100_000;

// Files that come with a result or a question. One HTML page (the laid-out version) and small images travel
// in the request (MAX_FILES_BYTES in all); everything else is sent first (POST /uploads). Either way the bytes
// are kept in the file store, never in the database.
const INLINE_TYPES = ["html", "png", "jpeg", "gif", "webp"] as const;
export const STORED_TYPES = ["png", "jpeg", "gif", "webp", "mp4", "webm", "mov", "pdf", "csv", "txt"] as const;
export type StoredType = (typeof STORED_TYPES)[number];
export const RESULT_FILE_TYPES = ["html", ...STORED_TYPES] as const;
export type ResultFileType = (typeof RESULT_FILE_TYPES)[number];
export const MAX_FILE_BYTES = 1_000_000;
export const MAX_FILES = 10;
export const MAX_FILES_BYTES = 5_000_000;
export const MAX_STORED_BYTES = 50_000_000;

/** How a file is looked at. */
export type FileKind = "page" | "image" | "video" | "pdf" | "text";
const FILE_KIND: Record<ResultFileType, FileKind> = {
  html: "page",
  png: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  mp4: "video",
  webm: "video",
  mov: "video",
  pdf: "pdf",
  csv: "text",
  txt: "text",
};
export const fileKind = (type: ResultFileType): FileKind => FILE_KIND[type];

export const FILE_MIME: Record<StoredType, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  pdf: "application/pdf",
  csv: "text/csv; charset=utf-8",
  txt: "text/plain; charset=utf-8",
};

const SAME_TYPE: Record<string, ResultFileType> = { htm: "html", jpg: "jpeg", m4v: "mp4", md: "txt", log: "txt", json: "txt", diff: "txt", patch: "txt" };

/** The type a file name promises, or null when Trail doesn't take it. */
export function resultFileType(name: string): ResultFileType | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return SAME_TYPE[ext] ?? RESULT_FILE_TYPES.find((t) => t === ext) ?? null;
}

// How a stored file starts, read as Latin-1. Text has no mark of its own: it only mustn't be binary.
const STARTS: Record<Exclude<StoredType, "csv" | "txt">, RegExp> = {
  png: /^\x89PNG\r\n\x1a\n/,
  jpeg: /^\xff\xd8\xff/,
  gif: /^GIF8[79]a/,
  webp: /^RIFF[^]{4}WEBP/,
  mp4: /^[^]{4}ftyp/,
  mov: /^[^]{4}(?:ftyp|moov|mdat|wide|free)/,
  webm: /^\x1a\x45\xdf\xa3/,
  pdf: /^%PDF-/,
};

/** Why a file can't be stored, or null. `head` is its first bytes. */
export function storedProblem(name: string, head: Uint8Array, bytes: number): string | null {
  const type = resultFileType(name);
  if (!type || type === "html")
    return `${name}: Trail stores images, video (MP4, WebM, MOV), PDF, CSV and text.${type ? " A page goes with the result itself." : ""}`;
  if (!bytes) return `${name} is empty.`;
  if (bytes > MAX_STORED_BYTES)
    return `${name} is ${(bytes / 1_000_000).toFixed(0)} MB and a file holds ${MAX_STORED_BYTES / 1_000_000} MB. Make it shorter or smaller, or add --url <where it is>.`;
  const start = String.fromCharCode(...head.slice(0, 512));
  if (type === "csv" || type === "txt") return start.includes("\0") ? `${name} isn't text.` : null;
  return STARTS[type].test(start) ? null : `${name} isn't a ${type.toUpperCase()} file.`;
}

/** A file that was sent already, by the id POST /uploads gave. */
const storedFile = z.object({ upload: z.string().uuid() });

export interface Upload {
  id: string;
  name: string;
  type: StoredType;
  bytes: number;
}

// How each image type's base64 starts.
const IMAGE_START: Record<Exclude<(typeof INLINE_TYPES)[number], "html">, RegExp> = {
  png: /^iVBORw0KGgo/,
  jpeg: /^\/9j\//,
  gif: /^R0lGOD/,
  webp: /^UklGR[A-Za-z0-9+/]{7}RUJQ/,
};

const utf8Length = (s: string) => {
  let n = 0;
  for (const c of s) {
    const p = c.codePointAt(0)!;
    n += p < 0x80 ? 1 : p < 0x800 ? 2 : p < 0x10000 ? 3 : 4;
  }
  return n;
};

/** A file in the request itself: HTML as text, an image as base64. */
export interface InlineFile {
  type: (typeof INLINE_TYPES)[number];
  body: string;
}
export type ResultFileInput = (InlineFile & { name: string }) | { upload: string };

/** How many bytes the file is: HTML travels as text, an image as base64. */
export function fileBytes(f: InlineFile): number {
  if (f.type === "html") return utf8Length(f.body);
  return Math.floor((f.body.length * 3) / 4) - (f.body.endsWith("==") ? 2 : f.body.endsWith("=") ? 1 : 0);
}

const LOADS = new Set(["img", "image", "source", "video", "audio", "track", "iframe", "embed", "object", "input"]);

/** The first thing in a page that loads from elsewhere. One pass, however the page is written. */
function outsideOf(html: string): string | null {
  for (const [tag, name] of html.matchAll(/<([a-z]+)\b[^<>]*/gi)) {
    const el = name!.toLowerCase();
    if (el === "link" && /\bstylesheet\b/i.test(tag)) return `${tag}>`;
    if (!LOADS.has(el)) continue;
    for (const m of tag.matchAll(/\s(?:src|srcset|href|xlink:href|data|poster)\s{0,4}=\s*["']?/gi)) {
      const value = tag.slice(m.index + m[0].length, m.index + m[0].length + 5);
      if (value && !/^(?:data:|#|["'\s])/i.test(value)) return `${tag}>`;
    }
  }
  return /@import\s[^;<]{1,100}/i.exec(html)?.[0] ?? /url\(["'\s]{0,4}(?:https?:)?\/\/[^)]{0,100}/i.exec(html)?.[0] ?? null;
}

/**
 * Why a file can't go on a result, or null. A page is shown with no scripts and no network, so what
 * wouldn't work there is refused here, where the agent that wrote it can still fix it.
 */
export function fileProblem(f: InlineFile & { name: string }): string | null {
  if (resultFileType(f.name) !== f.type) return `${f.name} doesn't end like a ${f.type} file.`;
  const bytes = fileBytes(f);
  if (bytes > MAX_FILE_BYTES) {
    const size = `${f.name} is ${(bytes / 1_000_000).toFixed(1)} MB and a file holds 1 MB.`;
    return f.type === "html" ? `${size} Shrink the images inside it, or attach them as their own files.` : `${size} Scale it down or save it as JPEG or WebP.`;
  }
  if (f.type !== "html") {
    if (!IMAGE_START[f.type].test(f.body) || !/^[A-Za-z0-9+/]+={0,2}$/.test(f.body) || f.body.length % 4 === 1)
      return `${f.name} isn't a ${f.type.toUpperCase()} image.`;
    return null;
  }
  if (!/<[a-z!][^<>]*>/i.test(f.body)) return `${f.name} isn't HTML.`;
  if (/<script[\s/>]/i.test(f.body))
    return `${f.name} has a script. Scripts don't run where your person reads it: take them out and draw charts as inline SVG.`;
  const outside = outsideOf(f.body);
  if (outside)
    return `${f.name} needs something outside the file: ${outside}. The page opens without a network: put styles in <style>, images in as data: addresses, or attach images as their own files.`;
  return null;
}

const inlineFile = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^/\\\x00-\x1f]+$/, "a file name, without folders"),
    type: z.enum(INLINE_TYPES),
    body: z
      .string()
      .min(1)
      .max(MAX_FILE_BYTES * 2),
  })
  .superRefine((f, ctx) => {
    const problem = fileProblem(f);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });

const inlineOf = (fs: ResultFileInput[]) => fs.filter((f) => !("upload" in f)) as (InlineFile & { name: string })[];

const resultFiles = z
  .array(z.union([storedFile, inlineFile]))
  .max(MAX_FILES, `That's more than ${MAX_FILES} files.`)
  .refine((fs) => new Set(fs.map((f) => ("upload" in f ? f.upload : f.name))).size === fs.length, "Two files have the same name.")
  .refine((fs) => inlineOf(fs).reduce((n, f) => n + fileBytes(f), 0) <= MAX_FILES_BYTES, "The files are more than 5 MB together.");

/** What a person decides by, pictures or video; none at all says there's nothing to look at. */
const pictures = resultFiles.refine(
  (fs) => inlineOf(fs).every((f) => f.type !== "html"),
  "What a person looks at is pictures or video; a page goes with the result.",
);

export const resultInput = z.object({
  /** Markdown. It starts with the conclusion. */
  body: z.string().trim().min(1).max(MAX_RESULT),
  /** Where the full thing is, if it also lives elsewhere. */
  url: webAddress.optional(),
  files: resultFiles.refine((fs) => inlineOf(fs).filter((f) => f.type === "html").length <= 1, "A result takes one HTML page.").optional(),
});

/** A file that came with a result; its content is read on its own. */
export interface ResultFile {
  id: string;
  name: string;
  type: ResultFileType;
  bytes: number;
  /** Kept outside the database: its bytes come from GET …/files/:id/raw. */
  stored?: true;
}
/** A file with its content: HTML as text, an image as base64. */
export interface ResultFileBody extends ResultFile {
  body: string;
}

/** A record's newest result, with its start. */
export interface Result {
  /** 1 for the first, counting up as it's replaced. */
  rev: number;
  by: Principal;
  /** The model its agent's session said it was; left out when none was said. */
  model?: string;
  at: string;
  excerpt: string;
  /** Characters in the whole text. */
  length: number;
  files: ResultFile[];
}

/** One version of a result, in full. */
export interface ResultText {
  rev: number;
  by: Principal;
  model?: string;
  at: string;
  body: string;
  files: ResultFile[];
}

/** Where a sentence ends, in the scripts people write records in. */
const SENTENCE_END = /[.!?](?=\s|$)|[\u3002\uff01\uff1f]/g;

/**
 * The start of a Markdown text, ending where a block, a line or a sentence ends: never in the middle of one
 * (agents read and relay it, and a half sentence says something else). `length` is how long the whole text is, when
 * `body` is only its start as read.
 */
export function excerpt(body: string, max = 500, length = body.length): string {
  if (length <= max * 1.2) return body;
  const head = body.slice(0, max);
  for (const end of ["\n\n", "\n"]) {
    const at = head.lastIndexOf(end);
    if (at >= max / 2) return head.slice(0, at).trimEnd();
  }
  // One long paragraph: up to the last sentence that ends in reach, else the first that ends after it.
  const ends = [...body.matchAll(SENTENCE_END)].map((m) => m.index + m[0].length);
  const inReach = ends.filter((e) => e <= max).pop();
  if (inReach !== undefined && inReach >= max / 4) return body.slice(0, inReach).trimEnd();
  const after = ends.find((e) => e > max) ?? body.indexOf("\n", max);
  return after > 0 ? body.slice(0, after).trimEnd() : body;
}

// ---- picking up where a session left off ---------------------------------------
// The conversation stays on the machine it happened on. The server keeps only where it is, so the same
// tool on the same machine can resume it; anyone else starts from the note an agent leaves.

/** The longest name of a machine Trail keeps: an agent's, a session's, one signing in with trail login --agent. */
export const HOST_MAX = 100;

const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\u0000-\u001f\u007f]+$/, "one line of text");

export const sessionInput = z.object({
  /** The tool it runs in: claude-code, codex, … */
  client: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{0,31}$/)
    .transform(canonicalClient),
  /** The tool's own id for the session. It ends up in a command, so nothing a shell would read. */
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/, "letters, digits, dots, dashes and underscores"),
  host: oneLine(HOST_MAX),
  /** Where it ran, with the home folder as ~. */
  folder: oneLine(500),
  branch: oneLine(200).optional(),
  /** The commit its checkout is on: a later one in the same folder means commits were made while it worked. */
  head: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/)
    .optional(),
  /** The id the tool's app knows the session by, where that isn't `id`: in Claude's desktop app, its local_… id. */
  app: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/)
    .optional(),
});
export type SessionPointer = z.output<typeof sessionInput>;

/** What the next session starts from, while the record is open. */
export interface Pickup {
  /** The latest note an agent left for whoever continues. */
  note: { text: string; by: Principal; at: string } | null;
  /** The session that last worked on it; only its own person and their agents see it. */
  session: (SessionPointer & { at: string }) | null;
}

const RESUME: Record<string, (id: string) => string> = {
  "claude-code": (id) => `claude --resume ${id}`,
  codex: (id) => `codex resume ${id}`,
};

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The command that resumes a session on its own machine, or null for a tool Trail can't resume. */
export function resumeCommand(s: SessionPointer): string | null {
  const resume = RESUME[s.client]?.(s.id);
  if (!resume) return null;
  const folder = s.folder === "~" ? "~" : s.folder.startsWith("~/") ? `~/${shellQuote(s.folder.slice(2))}` : shellQuote(s.folder);
  return `cd ${folder} && ${resume}`;
}

export const transitionInput = z.object({
  action: z.enum(MOVES),
  /** Target stage key or name, for `move`. */
  to: z.string().trim().min(1).max(60).optional(),
  note: z.string().trim().max(5000).optional(),
  /** Attach a link (e.g. the PR) together with the change. */
  url: webAddress.optional(),
  /** What changed in the agent's git checkout; the CLI fills this in on moves. */
  changes: changesInput.optional(),
  /** The checkout's remote, to tell whether it's the project's; never stored. */
  changes_repo: z.string().max(500).optional(),
  /** The agent asked for the checkout's changes to be attached (--changes). */
  changes_asked: z.boolean().optional(),
  /** The session doing the work, so it can be picked up again; the CLI fills this in on moves. */
  session: sessionInput.optional(),
  /** An agent deciding at an approval for its person: their words, kept on the record. */
  ...personWords,
  /** Into an approval: the pictures the person decides by; [] when there's nothing to look at. */
  show: pictures.optional(),
  /** With drop: the record this one repeats, related to it as its duplicate in the same write. */
  duplicate_of: itemRef.optional(),
  version: z.number().int().positive().optional(),
});
export type TransitionInput = z.input<typeof transitionInput>;

/**
 * What an agent puts on a record on the way: progress, research, test output, screenshots. `said`: a decision
 * its person made in conversation, away from an approval, in their words.
 */
export const commentInput = z
  .object({
    body: z.string().trim().min(1).max(BODY_MAX).optional(),
    files: resultFiles.refine((fs) => inlineOf(fs).filter((f) => f.type === "html").length <= 1, "A comment takes one HTML page.").optional(),
    /** The session that wrote it, so whoever picks the record up can resume it; the CLI fills this in. */
    session: sessionInput.optional(),
    ...personWords,
  })
  .refine((c) => c.body || c.files?.length || c.said, { message: "Say something: a body, files or what your person said." });
export type CommentInput = z.input<typeof commentInput>;
/** A web address on a record, or with `remove` one taken off it, by its address. */
export const linkInput = z.object({ url: webAddress, title: z.string().max(200).optional(), remove: z.boolean().optional() });
const CLIENT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/**
 * An agent registers itself with its person's token. Registering again from the same client and
 * machine returns the same agent with a fresh token, so it is safe to repeat.
 */
export const registerInput = z.object({
  /** The client it runs in, shown as its icon: claude-code, codex, cursor, … */
  client: z.string().trim().toLowerCase().regex(CLIENT_RE, "lowercase letters, digits and dashes").transform(canonicalClient),
  /** Display name; defaults to the client's name. */
  name: z.string().trim().min(1).max(60).optional(),
  /** The machine it runs on, as long as a machine's name may be anywhere (HOST_MAX). */
  host: z.string().trim().max(HOST_MAX).optional(),
});
export type RegisterInput = z.input<typeof registerInput>;

/**
 * The model an agent's session says it is ("Opus 5.5", "GPT-5.5"), kept as said: one line, at most
 * MODEL_MAX characters; null when there's nothing usable. No environment gives it, so the agent reports it
 * once a session and its writes there carry it. It travels URI-encoded in MODEL_HEADER.
 */
export const MODEL_MAX = 64;
export const MODEL_HEADER = "trail-model";
export function cleanModel(said: string | null | undefined): string | null {
  const s = said?.replace(/\s+/g, " ").trim();
  return s && s.length <= MODEL_MAX && !/[\u0000-\u001f\u007f]/.test(s) ? s : null;
}

/** "Claude · Opus 5.5": who did it, and the model it said it was, when it said. */
export const withModel = (name: string, model: string | null | undefined): string => (model ? `${name} · ${model}` : name);

/** An agent is active, or stopped by its person: a stopped agent can't act until resumed. */
export const AGENT_STATUSES = ["active", "stopped"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

/** What a person can change about one of their agents. Instructions "" clears them. */
export const agentSettingsInput = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    instructions: z.string().trim().max(4000).optional(),
    status: z.enum(AGENT_STATUSES).optional(),
    /** An agent changing its own name or instructions: its person's words. */
    ...personWords,
    version: z.number().int().positive().optional(),
  })
  .refine((v) => v.name !== undefined || v.instructions !== undefined || v.status !== undefined, {
    message: "nothing to change: give name, instructions or status",
  });
export type AgentSettingsInput = z.input<typeof agentSettingsInput>;

// ---- sign-in ------------------------------------------------------------------
// People sign in without email: a one-time link (first run, invite, or another device of theirs),
// or a device code that a signed-in person approves in the browser (CLI, desktop app).

export const PREFIX_RE = /^[A-Z][A-Z0-9]{0,4}$/;

export const emailField = z.string().trim().toLowerCase().email("an email address").max(200);
/** Long enough to resist guessing; no other rules (they push people to worse passwords). */
/** The shortest password a server of one's own takes. */
export const PASSWORD_MIN = 10;
export const passwordField = z.string().min(PASSWORD_MIN, `at least ${PASSWORD_MIN} characters`).max(200);

/**
 * Redeeming a sign-in link. setup needs workspace + prefix + name + email + password; invite needs
 * name + email + password; reset needs password; device needs nothing. (Google is the other way to
 * set up or join: /auth/google/start with the link.)
 */
export const redeemInput = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  email: emailField.optional(),
  password: passwordField.optional(),
  workspace: z.string().trim().min(1).max(60).optional(),
  prefix: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(PREFIX_RE, "1-5 letters or digits, starting with a letter"))
    .optional(),
  /** What is signing in, kept as the token's label, e.g. "Safari on iPhone". */
  client: z.string().trim().max(80).optional(),
});
export type RedeemInput = z.input<typeof redeemInput>;

/** device: sign yourself in elsewhere. invite: someone new joins (admins). reset: a person sets a new password (admins). */
export const signInLinkInput = z.object({ kind: z.enum(["invite", "device", "reset"]), principal_id: z.string().max(64).optional() });

export const loginInput = z.object({
  email: emailField,
  password: z.string().min(1).max(200),
  /** What is signing in, kept as the token's label. */
  client: z.string().trim().max(80).optional(),
});

/** Ending a sign-in by its token's hash, which can't be used to sign in: what a device that signed out offline keeps. */
export const signOutInput = z.object({ token_hash: z.string().regex(/^[0-9a-f]{64}$/) });

/** Setting or changing your password; the first time, also your email (people who joined by link have none). */
export const setPasswordInput = z.object({
  email: emailField.optional(),
  current_password: z.string().max(200).optional(),
  password: passwordField,
});

/** How this server lets people sign in. */
export interface AuthStatus {
  setup_needed: boolean;
  google: boolean;
  /** Anyone can make an account (with Google) and get a workspace of their own: the cloud edition. */
  signup?: boolean;
  /** Where sign-up is open, the terms signing in agrees to (TERMS_VERSION), or null. */
  terms?: string | null;
}

/**
 * The version of the Terms and the Privacy Policy (/terms, /privacy) that signing in agrees to where
 * sign-up is open: the date they last changed. Change it with them; each account keeps when it agreed
 * to which.
 */
export const TERMS_VERSION = "2026-11-29";

/** Deleting your account: typed by the person, their email (or their name when they have none). */
export const deleteAccountInput = z.object({ confirm: z.string().trim().min(1).max(200) });

/** Where a workspace is going (POST /workspace/moving): the Trail it's being copied to. */
export const movingInput = z.object({
  to: z
    .string()
    .trim()
    .max(300)
    .refine((u) => /^https?:\/\/[^/\s]+/.test(u), "the address of a Trail, http(s)://…"),
});

/** The server's database against the size past which it takes only short writes, in bytes. */
export interface DatabaseRoom {
  used: number;
  limit: number;
}

/** A workspace's files against what it may keep, in bytes; no limit is null. */
export interface Storage {
  used: number;
  limit: number | null;
}

/** "12 MB", "1 GB": file sizes as people say them. */
export function sizeLabel(bytes: number): string {
  if (bytes >= 1e9) return `${+(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} bytes`;
}

export const deviceStartInput = z.object({
  client: z.string().trim().min(1).max(80),
  /** A machine an agent keeps running signs in as that agent: it acts as that agent, with the agent's own sign-in and never the person's. */
  agent: z
    .object({
      client: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9][a-z0-9-]{0,31}$/),
      host: z.string().trim().min(1).max(HOST_MAX),
    })
    .optional(),
});
export const deviceTokenInput = z.object({ device_code: z.string().min(1).max(200) });

/** One place a person is signed in: a browser, the desktop app, a CLI. */
export interface Session {
  id: string;
  /** What signed in, e.g. "Chrome on Mac", "Trail CLI on a personal agent's machine". */
  label: string | null;
  created_at: string;
  last_used_at: string | null;
  /** The device asking. */
  current: boolean;
}

/** What a sign-in link is, shown before it's used. */
export interface SignInLinkInfo {
  kind: "setup" | "invite" | "device" | "reset";
  workspace: { name: string; prefix: string } | null;
  /** For device links: who it signs in. */
  person: string | null;
  /** "ok", or why it can't be used. */
  state: "ok" | "used" | "expired";
}

/** Display names for clients Trail recognises (most have their mark in views' LOGOS); others show their client id. */
export const CLIENT_LABEL: Record<string, string> = {
  "claude-code": "Claude",
  codex: "Codex",
  chatgpt: "ChatGPT",
  cursor: "Cursor",
  gemini: "Gemini",
  antigravity: "Antigravity",
  grok: "Grok Build",
  "grok-bot": "Grok Bot",
  opencode: "OpenCode",
  copilot: "Copilot",
  kiro: "Kiro",
  devin: "Devin",
  amp: "Amp",
  qwen: "Qwen Code",
  droid: "Droid",
  cline: "Cline",
  auggie: "Auggie",
  goose: "Goose",
  crush: "Crush",
  zed: "Zed",
  junie: "Junie",
  kimi: "Kimi Code",
  pi: "Pi",
  fx: "fx",
  muse: "Muse Code",
  "muse-from-meta": "Muse",
};

/**
 * How an agent starts a session of its own for a record, in the tool it runs in. Trail starts no
 * agent: the tool's own feature does. A full session the person can open is best, a subagent next.
 */
const OWN_SESSION_WAY: Record<string, string> = {
  "claude-code":
    "in the desktop app, the start_session tool: it starts at once where your person allows it, else it's a card they start; elsewhere, the Agent tool, several calls in one message or with run_in_background so they run side by side",
  codex: "spawn_agent, its task_name lowercase letters, digits and _ only, like m_38_ads, with the key and title in its message",
  cursor: "the Task tool",
  antigravity: "invoke_subagent",
  opencode: "the subagent tool",
  copilot: "a subagent",
};

/** Tools whose sessions take a free name; the others get the key and title in the brief. */
const NAMES_SESSIONS = new Set(["claude-code", "cursor", "antigravity", "opencode", "copilot"]);

/** What an agent is told while its person keeps "each record in its own session" on. */
export function ownSessionLines(client: string | null, person: string): string[] {
  const id = client ? canonicalClient(client) : null;
  const way = (id && OWN_SESSION_WAY[id]) ?? "your tool's own way to start a session or a subagent";
  const name = id && NAMES_SESSIONS.has(id) ? `Name it "<key> <title>", put the key` : `Put the key and title`;
  return [
    `${person} keeps each record in a session of its own. When you take one up while other work is in hand here, start a session for it (${way}). If you were started for one record, do it here.`,
    `Records that don't need each other's result start at once, side by side, not one after another: a command name or a decision one will use goes in the other's brief. Only work that needs another's result waits for it. Two that change the same files: the one that finishes second rebases.`,
    `${name} and what it needs to know in its brief and have it move the record itself; follow it here with trail next${id && TIDY_WAY[id] ? ", which says when its record is done and its session can be archived" : ""}. An approval one reaches is ${person}'s at once: trail next leads with its ask, and your next answer hands it on, word for word, with its pictures. Where your tool can't, do it here.`,
  ];
}

/**
 * How a main agent tidies away a session it started for a record, once every record that session moved is
 * finished, and what it knows the session by. Trail archives nothing: the tool's own feature does. A
 * tool without one, or a session it has no handle on, has nothing to tidy and isn't mentioned. Not Codex:
 * the subagents its spawn_agent starts by task name have no close yet.
 */
const TIDY_WAY: Record<string, { way: (self: string) => string; handle: (s: SessionPointer) => string | undefined }> = {
  "claude-code": {
    way: (self) => `archive_session each one list_sessions {"linked": true} shows with startedBy ${self}`,
    handle: (s) => s.app,
  },
};

/** What the session is known by to the tool that would tidy it away, or nothing when it can't be. */
export function tidyHandle(s: SessionPointer): string | undefined {
  return TIDY_WAY[s.client]?.handle(s);
}

/** A session whose records are all finished, with the ones that finished lately. */
export interface DoneSession {
  session: SessionPointer & { at: string };
  records: { key: string; title: string; stage: { name: string; type: StageType } }[];
}

/**
 * What a main session (`self`, as its tool knows it) is told about the sessions of its tool it can tidy
 * away. The person's switch for a session per record is their yes to it, so it's said in their name.
 */
export function tidyLines(done: DoneSession[], self: SessionPointer, person: string): string[] {
  const way = TIDY_WAY[self.client];
  const me = tidyHandle(self);
  if (!way || !me || !done.length) return [];
  // Each by what it is: several records' keys alone say nothing.
  const what = (d: DoneSession) => d.records.map((r) => recordName(r)).join(", ");
  return [
    `Finished, so their sessions go, as ${person} keeps it: ${way.way(me)}, not one still working or that ${person} has open.`,
    ...done.map((d) => `  ${what(d)} · ${way.handle(d.session)}`),
  ];
}

/** Other names the same clients go by (their commands, AI_AGENT values), mapped to one id. */
const CLIENT_ALIASES: Record<string, string> = {
  claude: "claude-code",
  "claude-agent": "claude-code",
  "codex-cli": "codex",
  "cursor-agent": "cursor",
  "cursor-cli": "cursor",
  "gemini-cli": "gemini",
  agy: "antigravity",
  "grok-cli": "grok",
  "grok-build": "grok",
  "copilot-cli": "copilot",
  "github-copilot": "copilot",
  "kiro-cli": "kiro",
  windsurf: "devin",
  "devin-cli": "devin",
  "qwen-code": "qwen",
  factory: "droid",
  "factory-droid": "droid",
  augment: "auggie",
  "kimi-cli": "kimi",
  "kimi-code": "kimi",
  "muse-code": "muse",
  grokbot: "grok-bot",
};

/**
 * Agent tools Trail looks for on a person's machine: the command that runs each one, where else it shows
 * it's installed when it put no command on PATH (its app, its folder in home), and the file of standing
 * rules it reads in every project, if it has one, where Trail's rules can go.
 */
export const AGENT_TOOLS: { client: string; bin: string; installed?: string[]; rules: string | null }[] = [
  { client: "claude-code", bin: "claude", rules: "~/.claude/CLAUDE.md" },
  { client: "codex", bin: "codex", rules: "~/.codex/AGENTS.md" },
  // Cursor keeps its User Rules in its settings, no file (cursor.com/docs/rules); it reads skills from
  // ~/.cursor/skills, so it gets Trail's as a skill there (agentRules.ts) and the line for its settings.
  { client: "cursor", bin: "cursor-agent", installed: ["/Applications/Cursor.app", "~/Applications/Cursor.app", "~/.cursor"], rules: null },
  { client: "gemini", bin: "gemini", rules: "~/.gemini/GEMINI.md" },
  // Antigravity reads ~/.gemini/GEMINI.md as global rules, the file Gemini CLI reads (antigravity.google/docs/rules,
  // and its own agy-customizations skill), so the two share it.
  {
    client: "antigravity",
    bin: "agy",
    installed: ["/Applications/Antigravity.app", "~/Applications/Antigravity.app", "~/.gemini/antigravity-cli", "~/.gemini/antigravity"],
    rules: "~/.gemini/GEMINI.md",
  },
  // Grok Build (xAI) always reads every file in ~/.grok/rules/ as global rules (its user guide,
  // docs/user-guide/12-project-rules.md in xai-org/grok-build), so Trail's is a file of its own there.
  { client: "grok", bin: "grok", rules: "~/.grok/rules/trail.md" },
  { client: "opencode", bin: "opencode", rules: "~/.config/opencode/AGENTS.md" },
  // docs.github.com, Copilot CLI, "Add custom instructions": user-level instructions for every repository.
  { client: "copilot", bin: "copilot", rules: "~/.copilot/copilot-instructions.md" },
  { client: "kiro", bin: "kiro-cli", rules: "~/.kiro/steering/trail.md" },
  // Windsurf became Devin Desktop (2026-06); it and the Devin CLI read ~/.devin/global_rules.md, always on
  // (docs.devin.ai, Rules).
  {
    client: "devin",
    bin: "devin",
    installed: ["/Applications/Devin.app", "/Applications/Windsurf.app", "~/Applications/Devin.app", "~/Applications/Windsurf.app", "~/.devin"],
    rules: "~/.devin/global_rules.md",
  },
  // Each below reads this file, or every file in this folder, in every project (its own docs: ampcode.com,
  // Qwen Code's Memory, docs.factory.ai, docs.cline.bot, docs.augmentcode.com, goose-docs.ai, Crush's README,
  // zed.dev, junie.jetbrains.com, kimi.com). Kilo isn't here: a file of its own there hides ~/.claude/CLAUDE.md from it.
  { client: "amp", bin: "amp", rules: "~/.config/amp/AGENTS.md" },
  { client: "qwen", bin: "qwen", rules: "~/.qwen/QWEN.md" },
  { client: "droid", bin: "droid", rules: "~/.factory/AGENTS.md" },
  { client: "cline", bin: "cline", installed: ["~/.cline"], rules: "~/.cline/rules/trail.md" },
  { client: "auggie", bin: "auggie", installed: ["~/.augment"], rules: "~/.augment/rules/trail.md" },
  { client: "goose", bin: "goose", installed: ["/Applications/Goose.app", "~/.config/goose"], rules: "~/.config/goose/.goosehints" },
  { client: "crush", bin: "crush", rules: "~/.config/crush/CRUSH.md" },
  { client: "zed", bin: "zed", installed: ["/Applications/Zed.app", "~/Applications/Zed.app"], rules: "~/.config/zed/AGENTS.md" },
  { client: "junie", bin: "junie", rules: "~/.junie/AGENTS.md" },
  { client: "kimi", bin: "kimi", rules: "~/.kimi-code/AGENTS.md" },
];

/** An agent tool found on this machine (the desktop app looks). */
export interface AgentTool {
  client: string;
  path: string;
  version: string | null;
  /** Where its standing rules live, or null when it has no such file. */
  rules: string | null;
  /** Its rules tell it to use Trail. */
  uses_trail: boolean;
  /** Where that file really is, when `rules` is a link to another file. */
  rules_file?: string;
  /** Other tools whose rules file is this same file: on or off, they go together. */
  shares_with?: string[];
  /** For a tool with no rules file that reads skills from home: where Trail's skill goes. `uses_trail` says it's there. */
  skill?: string;
}

/** Where the desktop app keeps the records: on this computer (it runs Trail itself), or on a server. */
export interface Place {
  local: boolean;
  /** This app can run Trail on this computer (its server came with it). */
  available: boolean;
  /** The name the person goes by on this computer, to start from. */
  name: string;
}

/** A workspace moved to another Trail (trail workspace move, the desktop app's Settings). */
export interface MoveDone {
  url: string;
  /** Where it went; absent when nothing moved (signing in from this computer with nothing on it). */
  workspace?: { id: string; name: string; prefix: string };
  /** The prefix its keys had before, when they took the one there: an old key still opens its record. */
  former_prefix?: string;
  records: number;
  files: number;
  /** Files that didn't come, by name. */
  missing: string[];
}

/** A workspace's former prefixes as the server keeps them: upper case, one space between. */
export const formerPrefixes = (kept: string | null | undefined): string[] => (kept ?? "").split(" ").filter((p) => PREFIX_RE.test(p));

/** What a workspace and its person are called, and the keys' prefix. */
export interface LedgerNames {
  workspace: string;
  prefix: string;
  person: string;
}

/**
 * The names a workspace has once it moves in (docs/design.md, What lives in the cloud). Where it lands is the
 * workspace the person signed in to there. When that's the same ledger coming back (its copy from before it
 * moved away), or a Trail on this computer, which was named after the Mac and never by anyone, the ledger
 * keeps its own names. An account's workspace keeps the names its person signed up with: the person and the
 * workspace are called what they chose, and the keys take its prefix, the numbers as they were (it's empty),
 * the old prefix kept so every old key still opens its record.
 */
export function namesOnMove(
  ledger: LedgerNames & { former: readonly string[] },
  there: LedgerNames & { same: boolean; chosen: boolean },
): LedgerNames & { former: string[] } {
  if (there.same || !there.chosen) return { ...ledger, former: [...ledger.former] };
  const former = [...ledger.former, ledger.prefix.toUpperCase()].filter((p, i, all) => p !== there.prefix.toUpperCase() && all.indexOf(p) === i);
  return { workspace: there.workspace, prefix: there.prefix.toUpperCase(), person: there.person, former };
}

/**
 * One ledger at a time: a workspace that moved to another Trail stays where it was only as a copy to read,
 * so nothing is written to it that the ledger, now elsewhere, would never see. Its person may still look,
 * sign in another device (to move it back), and bring it back (`POST /import`); agents act on what they
 * read, so they get nothing but where it went. `path` is under /api/v1.
 */
export function allowedWhileMoved(method: string, path: string, kind: PrincipalKind): boolean {
  if (kind !== "human") return false;
  if (method === "GET" || method === "HEAD") return true;
  return (
    (method === "POST" && /^\/(import|workspace\/moving|device\/[^/]+\/approve)$/.test(path)) ||
    (method === "PUT" && /^\/import\/files\/[^/]+$/.test(path)) ||
    (method === "DELETE" && /^\/(workspace\/moving|me)$/.test(path))
  );
}

/** Whether a Trail's address is only this machine's (the Trail app's own server): nothing else reaches it. */
export function onlyThisMachine(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "[::1]" || host === "::1" || /^127\./.test(host) || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

/**
 * What anyone still reaching a workspace's old place is told: where it is now, and what to do. `alone`: an agent on a
 * machine of its own (`trail login --agent`) signs in there the same way; one registered under its person's sign-in
 * waits for them to sign in there, and registers again by itself, as the agent it was, not one on its own.
 */
export function movedMessage(to: string, kind: PrincipalKind, alone = false): string {
  const host = new URL(to).host;
  if (onlyThisMachine(to))
    return kind === "agent"
      ? `This workspace moved to a Trail only its person's computer reaches (${host}). Nothing was recorded. Tell your person: it works here again once they move it to a server other machines reach.`
      : `This workspace moved to a Trail only this computer reaches (${host}). What's here is a copy to read. Keep working there.`;
  if (kind === "agent" && alone)
    return `This workspace moved to ${host}. Nothing was recorded. Sign in there (trail login --server ${to} --agent <client>; your person approves) and run this again.`;
  return kind === "agent"
    ? `This workspace moved to ${host}. Nothing was recorded. Tell your person to sign in there on this machine (trail login --server ${to}); your next command registers you there under them, then run this again.`
    : `This workspace moved to ${host}. What's here is a copy to read. Sign in there to keep working: trail login --server ${to}`;
}

/**
 * The `trail` command the desktop app carries (docs/design.md, Releases), as a marked script in
 * `~/.local/bin`. "other": a file there the app didn't write, which it leaves alone; "none": this build
 * carries no CLI (development).
 */
export interface CliCommand {
  state: "on" | "off" | "other" | "none";
  /** Where it goes, with ~ for the home folder. */
  path: string;
  /** Its folder, or a link to it the app made, is on the login shell's PATH, so typing `trail` finds it. */
  on_path: boolean;
  error?: string;
}

/**
 * The command Trail's rules tell agents to run: `trail` when the shell finds one, else the full path of the
 * one there is (`self`, the script in a folder that isn't on PATH yet), quoted for a shell when it must be.
 * Agents run their commands through the person's shell, so a name it doesn't find is their first error.
 */
export function rulesCommand(onPath: boolean, self: string | null): string {
  if (onPath || !self) return "trail";
  return /^[\w@%+=:,./-]+$/.test(self) ? self : `'${self.replaceAll("'", `'\\''`)}'`;
}

/**
 * `trail login` asks the desktop app to approve it (docs/design.md, Releases): the CLI writes `request`
 * beside its config, the app watching there writes `reply` ("asking", or "elsewhere" when it can't).
 */
export const APP_SIGN_IN = { request: "app-sign-in.json", reply: "app-sign-in-reply.json" } as const;

/**
 * `a` is a later release than `b` (0.2.0 after 0.1.9). A preview comes before its release and after the
 * previews before it (0.1.0-preview.2, then 0.1.0); past the numbers, nothing else after + or - is compared.
 */
export function newerRelease(a: string, b: string): boolean {
  const parts = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number) ?? null;
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  const p = previewOf(b);
  if (p === null) return false;
  return /^v?\d+\.\d+\.\d+$/.test(a) || (previewOf(a) ?? 0) > p;
}

/**
 * Before the first signed release the app is a preview, downloaded from the cloud and not signed by Apple
 * (docs/design.md, Releases): 0.1.0-preview.1, 0.1.0-preview.2, each before 0.1.0. Its number, or null.
 */
export function previewOf(version: string): number | null {
  const m = /^v?\d+\.\d+\.\d+-preview\.(\d+)$/.exec(version);
  return m ? Number(m[1]) : null;
}

/**
 * Where the cloud hands out the preview (apps/server/src/worker.ts): the app for each Mac, and `latest`,
 * which says the version they are (`{ "version": "0.1.0-preview.2" }`).
 */
export const DOWNLOADS = downloadsAt(CLOUD_URL);

/** Where `site` hands out the preview. TRAIL_DOWNLOADS_URL names another site, to try a newer one out. */
export function downloadsAt(site: string) {
  const at = site.replace(/\/+$/, "");
  return { arm64: `${at}/download/mac`, x64: `${at}/download/mac-intel`, latest: `${at}/download/mac.json` } as const;
}

/**
 * The desktop app updating itself from GitHub Releases. "off": this build doesn't (unsigned, or development).
 * A preview doesn't either, but looks for a newer one to download: "idle" until it first looks, "latest", or
 * "available" with `next`; while it looks again ("checking"), a newer one it knew stays.
 */
export interface AppUpdate {
  state: "off" | "idle" | "checking" | "downloading" | "ready" | "latest" | "available" | "error";
  /** The version running. */
  version: string;
  /** The version on its way, downloaded and waiting for a restart, or there to download. */
  next?: string;
  /** Where to download `next` from, for this Mac. */
  download?: string;
}

/** How often an open app looks for a newer one, and how soon it looks again when it wakes or comes to the front. */
export const UPDATE_EVERY_HOURS = 4;
export const UPDATE_AGAIN_HOURS = 1;

/**
 * Whether the app looks for a newer one now: `last`, when it last did (null: not yet), by the clock, so hours the
 * Mac slept count; `woke`, it woke or came to the front, which looks again sooner.
 */
export function updateDue(last: number | null, now: number, woke: boolean): boolean {
  return last === null || now - last >= (woke ? UPDATE_AGAIN_HOURS : UPDATE_EVERY_HOURS) * 3_600_000;
}

/**
 * A preview's update once it looked at the preview the cloud hands out (`handedOut`; null: it couldn't look, offline
 * or nothing there): a newer one to download from `download`, or up to date; when it couldn't look, as it was
 * before (`before`), a newer one it knew included. Never an error: not being able to look says nothing new.
 */
export function previewLooked(before: AppUpdate, handedOut: string | null, download: string): AppUpdate {
  if (handedOut === null) return before;
  if (newerRelease(handedOut, before.version)) return { state: "available", version: before.version, next: handedOut, download };
  return { state: "latest", version: before.version };
}

/** One id per client, whatever the agent called itself. */
export function canonicalClient(client: string): string {
  return CLIENT_ALIASES[client] ?? client;
}

/**
 * The client an agent is, from what it says it runs in and where. A Bot in Grok Bot (xAI) works on a cloud
 * computer of its own, named grok-bot-vm-<n>, and says it runs in Grok, which elsewhere is Grok Build on
 * someone's machine; there it is Grok Bot.
 */
export function clientOn(client: string, host: string | null | undefined): string {
  const id = canonicalClient(client);
  return id === "grok" && host && /^grok-bot-vm-/i.test(host) ? "grok-bot" : id;
}

export function clientLabel(client: string): string {
  return CLIENT_LABEL[canonicalClient(client)] ?? client;
}

export interface Principal {
  id: string;
  kind: PrincipalKind;
  name: string;
  owner: { id: string; name: string } | null;
  /** The client an agent runs in (claude-code, codex, …); null for people. */
  client: string | null;
  /** A person's picture, from Google. Only GET /principals says it; records carry who, not how they look. */
  avatar?: string | null;
}

/** A person in the workspace, as GET /principals lists them. */
export interface Person extends Principal {
  role: "admin" | "member";
  /** Signed up and still in the workspace; false for one who left, kept so history says who. */
  member: boolean;
  /** The one asking. */
  you: boolean;
  /** Their sign-in email; only people see it. */
  email?: string | null;
}

/** An agent as people see it in the agent list. */
export interface AgentInfo extends Principal {
  host: string | null;
  status: AgentStatus;
  /** Standing instructions from its person, shown to the agent; "" when none. */
  instructions: string;
  version: number;
  created_at: string;
  /** When one of its sign-ins was last used (to a minute or so); null when never. */
  last_seen_at: string | null;
  /** When it last did something on a record; null when never (`hasShownUp`). */
  last_acted_at: string | null;
  /** It has a sign-in of its own, used or not. A tool that only has Trail's rules has none. */
  signed_in: boolean;
  /** The latest change to its settings: who made it and, when the agent handed it on, its person's words. */
  last_change: { by: Principal; fields: string[]; said: string | null; at: string } | null;
  /** The model its latest work on a record was done with, as its session reported it; null when none said. */
  model: string | null;
}

/** Why a record is in an agent's `trail next` list, the most pressing first. */
export const NEXT_REASONS = ["sent_back", "go_ahead", "approved", "captured", "in_progress", "not_started"] as const;
export type NextReason = (typeof NEXT_REASONS)[number];
export interface NextEntry {
  reason: NextReason;
  /** For sent_back: the person's reason, which is the agent's instruction. For a decision, what they said with it. */
  note: string | null;
  item: Item;
  /** For captured: it's in the default project because nobody has said where it belongs. */
  unsorted?: boolean;
  /**
   * Whose hands it's in: this session's, another one's, or nobody said. All of a person's sessions in one
   * tool are the same agent, so "yours" alone would take in what another session is doing.
   */
  session?: "this" | "other" | null;
  /** Filed in the default project, where its work says it likely belongs instead. */
  belongs?: LikelyProject | null;
  /** In progress in another session, or with another of the person's agents, that has gone quiet. */
  quiet?: GoneQuiet | null;
  /** With `quiet`: the person's session that last worked on it, to resume it where it ran. */
  last_session?: (SessionPointer & { at: string }) | null;
}

/** What a person wrote down goes to whichever session comes first, a few at a time. */
export const UNSORTED_MAX = 3;

/** The most records `next` gives an agent at once. */
export const NEXT_MAX = 50;

/**
 * The most records not started `next` lists at once: a backlog of fifty buries what was sent back. The rest
 * are counted, with where to see them.
 */
export const NOT_STARTED_MAX = 10;

/**
 * Why a record that isn't started is in an agent's queue: what a person wrote down that no agent has moved
 * yet is a capture, to triage; anything else not started (an agent's own record, one put back) is there to
 * take up. Null when it's started, or was sent back, which is a reason of its own.
 */
export function startReason(item: Pick<Item, "stage" | "created_by">, lastAction: string | null): "captured" | "not_started" | null {
  if (item.stage.type !== "todo" || lastAction === "send_back") return null;
  return lastAction == null && item.created_by.kind === "human" ? "captured" : "not_started";
}

/** An agent's queue in order: by `NEXT_REASONS`, and of the work in progress, what went quiet first. Stable. */
export function queueOrder<E extends { reason: string; quiet?: unknown }>(entries: readonly E[]): E[] {
  const rank = (e: E) => {
    const i = (NEXT_REASONS as readonly string[]).indexOf(e.reason);
    return (i < 0 ? NEXT_REASONS.length : i) - (e.quiet ? 0.5 : 0);
  };
  return [...entries].sort((a, b) => rank(a) - rank(b));
}

/** The first so many not started, as they come (priority, then waited longest), the rest only counted. */
export function fewNotStarted<E extends { reason: string }>(entries: readonly E[], max = NOT_STARTED_MAX): { entries: E[]; more: number } {
  let seen = 0;
  const kept = entries.filter((e) => e.reason !== "not_started" || ++seen <= max);
  return { entries: kept, more: entries.length - kept.length };
}

// ---- A stage's place in another workflow ------------------------------------
// A record moving to another project, and a project moving onto another template, both have to find each stage
// again in the other workflow. There is one answer for both (`samePlace`): the stage of the same type between the
// same approvals, the same key settling a tie. An approval goes only to an approval in the same place, since there
// the record waits for a person. Anything less clear is refused, never guessed.

export type RefileErrorCode =
  | "no_place" // the other project has no stage in the same place
  | "unclear_place"; // more than one stage there could take its place

/**
 * The move that brought a record to the stage it's at: what the agent said and showed handing it over. Moves to
 * another project don't count; it's the one that brought it to the stage it left there.
 */
export function broughtHere<E extends Pick<ItemEvent, "type" | "from_stage" | "to_stage" | "data">>(events: readonly E[], stageKey: string): E | undefined {
  let key = stageKey;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.type === "edited" && e.data?.from && e.from_stage && e.to_stage?.key === key) key = e.from_stage.key;
    else if (e.type === "transition" && e.to_stage?.key === key) return e;
  }
  return undefined;
}

export type RefilePlan = { ok: true; to: Stage } | { ok: false; code: RefileErrorCode; message: string };

/** How many approvals come before and after a stage on its workflow's line (won't do is off the line). */
function placeOf(wf: readonly Stage[], key: string): { before: number; after: number } {
  const line = wf.filter((s) => s.type !== "dropped");
  const i = line.findIndex((s) => s.key === key);
  const approvals = (part: readonly Stage[]) => part.filter((s) => s.type === "waiting").length;
  return { before: approvals(line.slice(0, i)), after: approvals(line.slice(i + 1)) };
}

/**
 * The stages of `to` in the same place as `stage` of `from`. Not started and in progress: as many approvals
 * before it. Done: as many after it. An approval: as many before and after. Won't do: the one there is. The
 * stage with the same key wins when there are several. One stage is a place; none or several are not.
 */
export function samePlace(from: readonly Stage[], stage: Stage, to: readonly Stage[]): Stage[] {
  const a = placeOf(from, stage.key);
  const found = to.filter((t) => {
    if (t.type !== stage.type) return false;
    if (t.type === "dropped") return true;
    const b = placeOf(to, t.key);
    if (t.type === "waiting") return a.before === b.before && a.after === b.after;
    if (t.type === "done") return a.after === b.after;
    return a.before === b.before;
  });
  const same = found.find((t) => t.key === stage.key);
  return same ? [same] : found;
}

const quoted = (names: readonly string[]) => {
  const q = names.map((n) => `"${n}"`);
  return q.length < 2 ? (q[0] ?? "") : `${q.slice(0, -1).join(", ")} or ${q.at(-1)}`;
};

/**
 * How a project's stages become another template's (`samePlace`, as for a record moving there): each stage of
 * `from` takes the place of the one stage in the same place in `to`, keeping its records and history; one that
 * nothing ever reached and has no place goes. A stage something reached with no place there, or whose place
 * another such stage takes first, keeps the project where it is: `stuck` names them.
 */
export function planTemplateSwitch(
  from: readonly (Stage & { used: boolean })[],
  to: readonly Stage[],
): { ok: true; becomes: Map<string, string>; gone: string[] } | { ok: false; stuck: string[] } {
  const becomes = new Map<string, string>(); // a stage of `to`, by key → the stage of `from` it was
  const gone: string[] = [];
  const stuck: string[] = [];
  // What something reached first: its place is kept before an unused stage's.
  for (const s of [...from].sort((a, b) => Number(b.used) - Number(a.used) || a.position - b.position)) {
    const found = samePlace(from, s, to);
    const place = found.length === 1 && !becomes.has(found[0]!.key) ? found[0]! : null;
    if (place) becomes.set(place.key, s.key);
    else if (s.used) stuck.push(s.name);
    else gone.push(s.key);
  }
  return stuck.length ? { ok: false, stuck } : { ok: true, becomes, gone };
}

/**
 * Where a record lands when an agent moves it to another project, or why it can't move. `names` says the
 * record and the projects in the words of the refusal.
 */
export function planRefile(from: readonly Stage[], currentKey: string, to: readonly Stage[], names: { ref: string; from: string; to: string }): RefilePlan {
  const cur = from.find((s) => s.key === currentKey);
  if (!cur) return { ok: false, code: "no_place", message: `The record's stage "${currentKey}" is not in ${names.from}'s workflow.` };
  const found = samePlace(from, cur, to);
  if (found.length === 1) return { ok: true, to: found[0]! };
  if (cur.type === "waiting") {
    const approvals = to.filter((s) => s.type === "waiting").map((s) => s.name);
    return {
      ok: false,
      code: "no_place",
      message: `${names.ref} awaits approval at "${cur.name}", and ${names.to} has no approval stage in the same place (${approvals.length ? `its approval stages: ${quoted(approvals)}` : "it has none"}). Only a person decides an approval: once yours approves it or sends it back, move it.`,
    };
  }
  // Where it could go here first, on its own and onward (never back past what was decided), that has a place there.
  const line = from.filter((s) => s.type !== "dropped");
  const ahead = new Set(line.slice(line.indexOf(cur) + 1).map((s) => s.key));
  const via = availableMoves(from, currentKey, "agent")
    .filter((m) => m.action === "move" && m.to.type !== "waiting" && ahead.has(m.to.key))
    .map((m) => from.find((s) => s.key === m.to.key)!)
    .filter((s) => samePlace(from, s, to).length === 1)
    .map((s) => s.name);
  const then = via.length
    ? ` Move it here first to ${quoted(via)} (trail move), then to ${names.to}.`
    : ` Finish it in ${names.from}, or make a new one in ${names.to} and drop this one saying why.`;
  return found.length
    ? {
        ok: false,
        code: "unclear_place",
        message: `It isn't clear which of ${names.to}'s stages takes "${cur.name}": ${quoted(found.map((s) => s.name))}.${then}`,
      }
    : {
        ok: false,
        code: "no_place",
        message: `${names.to} has no stage in the same place as "${cur.name}" (of its type, between the same approval stages).${then}`,
      };
}

/**
 * A look at what's next or where things stand, told once it was shown: looks only read. `at`, the server's time the
 * look answered with (`looked_at`), from when what it tells once counts next time, for the asking `session` (none:
 * an agent's look without one); `reminded`, the records it brought up with the person (each once a day, whichever
 * session says it); `status`, the person heard where everything stands, so their next status counts from `at` (that
 * status's looked_at; none: now).
 */
export const lookedInput = z
  .object({
    at: z.string().datetime({ offset: true }).optional(),
    session: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/)
      .optional(),
    reminded: z.array(z.number().int().positive()).min(1).max(20).optional(),
    status: z.literal(true).optional(),
  })
  .refine((r) => r.at || r.reminded || r.status, { message: "Say what was looked at: at, reminded or status." });

// ---- approvals reached elsewhere ----------------------------------------------------------------
// A main agent starts a session per record; the approvals those sessions reach are its to hand on to the
// person, at once and once.

/** A record another of the person's sessions moved into an approval since this session last looked, not told yet. */
export interface ApprovalReached {
  item: Item;
  /** When it got there. */
  at: string;
  belongs?: LikelyProject | null;
}

/** At most this many are handed on at once, the latest first: the rest wait at their approvals in the list. */
export const APPROVALS_MAX = 5;

/** Where a record filed in the default project likely belongs instead, and what says so. */
export interface LikelyProject {
  slug: string;
  name: string;
  /** "checkout": its work ran in that project's code. "title": its title names that project. */
  because: "checkout" | "title";
  /**
   * Nobody knows yet whether its work changes code: `slug` is where it goes if it does, this where it goes
   * if it doesn't (its own project, when it stays where it is).
   */
  or?: { slug: string; name: string } | null;
}

type ProjectLike = Pick<Project, "slug" | "name" | "is_default"> & {
  repo: string | null;
  /** A code template's approvals are about merging and releasing: they fit work that changes code. */
  template?: TemplateId;
};

/** Whether a folder (with the home folder as ~) is a project's code: its local path, or a checkout named after its repo. */
function folderIsRepo(folder: string, repo: string): number {
  const path = /(?:^|\s)((?:~|\/)\S.*)$/.exec(repo)?.[1]?.replace(/\/+$/, "");
  if (path) return folder === path || folder.startsWith(`${path}/`) ? path.length : 0;
  const name = repoId(repo).split("/").at(-1)?.toLowerCase() ?? "";
  // The checkout's own folder, or one a worktree sits in: ~/code/shop/.worktrees/x is shop's.
  const parts = folder.toLowerCase().split("/");
  const at = parts.findIndex((p, i) => p === name && (i === parts.length - 1 || parts[i + 1]!.startsWith(".")));
  return name.length >= 3 && at >= 0 ? name.length : 0;
}

/** A pull or merge request: work that went through code review. */
const REVIEW_LINK = /\/(?:pull|pulls|merge_requests)\/\d+/;

/**
 * Whether a record's work changes code, as far as Trail knows. True once a move carried the checkout's
 * changes, it links a pull request, or commits were made in its session's checkout after it was taken up
 * (`committed`: the commit the checkout is on moved between its moves, or since, as the session asks).
 * False once it has a document to read, or reached an approval or finished with none of those. Otherwise null:
 * work in progress shows its changes only at its approval (and a project not about code never takes them), and
 * a branch ahead of its base may hold another record's work, so nothing yet says which kind it is.
 */
export function changesCode(r: {
  stage?: Pick<StageRef, "type">;
  changes?: Pick<ChangeStat, "commits" | "file_count"> | null;
  link?: string | null;
  has_result?: boolean;
  committed?: boolean;
}): boolean | null {
  if (r.committed || (r.changes && (r.changes.commits > 0 || r.changes.file_count > 0)) || (r.link && REVIEW_LINK.test(r.link))) return true;
  if (r.has_result || r.stage?.type === "waiting" || r.stage?.type === "done") return false;
  return null;
}

/**
 * Whether a project's flow fits work: a code template's approvals (merge, release, verify) fit work that
 * changes code, any other flow fits work that doesn't. `code` null (not known yet) fits either.
 */
export function flowFits(p: { template?: TemplateId }, code: boolean | null): boolean {
  if (code === null || !p.template) return true;
  return needsRepo(p.template) === code;
}

/**
 * A record in the default project lands there when nobody said where it goes; the work itself often says.
 * An agent wrote it down and the person's session worked on it in one project's code, or its title names
 * exactly one project (and not its own): that one, when its flow fits the work. A checkout says where the
 * work ran, not what kind it is: costs and an incident looked into in a product's code don't take its
 * merge and release approvals. When the pointed project's flow doesn't fit, it stays where it is: a project's brief
 * says what the project is for, it doesn't route records. A person's capture goes to
 * whichever session sorts it, so where that session is says nothing. Only the default project's records
 * are second-guessed: one filed anywhere else was filed on purpose.
 */
export function likelyProject(
  record: {
    title: string;
    project: { slug: string };
    created_by: { kind: PrincipalKind };
    stage?: Pick<StageRef, "type">;
    changes?: Pick<ChangeStat, "commits" | "file_count"> | null;
    link?: string | null;
    has_result?: boolean;
    committed?: boolean;
  },
  folder: string | null | undefined,
  projects: ProjectLike[],
): LikelyProject | null {
  const own = projects.find((p) => p.slug === record.project.slug);
  if (!own?.is_default) return null;
  const others = projects.filter((p) => p.slug !== own.slug);
  let pointed: { p: ProjectLike; because: "checkout" | "title" } | null = null;
  if (folder && record.created_by.kind === "agent") {
    const scored = others
      .map((p) => ({ p, n: p.repo ? folderIsRepo(folder, p.repo) : 0 }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n);
    if (scored.length && (scored.length === 1 || scored[0]!.n > scored[1]!.n)) pointed = { p: scored[0]!.p, because: "checkout" };
  }
  if (!pointed) {
    const title = record.title.toLowerCase();
    const names = (p: ProjectLike) => {
      const n = p.name.toLowerCase();
      if ([...n].length < 3) return false;
      // A latin name is a word of its own ("Trail", not "trailing"); others anywhere.
      return /^[\p{Script=Latin}\d\s-]+$/u.test(n)
        ? new RegExp(`(?<![\\p{L}\\d])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "u").test(title)
        : title.includes(n);
    };
    if (names(own)) return null;
    // "Studio Ops costs" names Studio Ops, not also Studio: a name inside a longer one that's named doesn't count.
    const named = others.filter(names);
    const outer = named.filter((p) => !named.some((q) => q !== p && q.name.toLowerCase().includes(p.name.toLowerCase())));
    if (outer.length === 1) pointed = { p: outer[0]!, because: "title" };
  }
  if (!pointed) return null;
  const code = changesCode(record);
  const { p, because } = pointed;
  // Its flow doesn't fit: it stays where it is.
  if (!flowFits(p, code)) return null;
  // Not known yet: the pointed project if it changes code, else here.
  const or = code === null && p.template && needsRepo(p.template) && flowFits(own, false) ? { or: { slug: own.slug, name: own.name } } : {};
  return { slug: p.slug, name: p.name, because, ...or };
}

// ---- where everything stands ---------------------------------------------------------------
// "How's everything going?" asked of an agent, and the Overview page: per project, where it's at, what's
// moving and who has it, what waits for the person, what was sent back, what finished since a time.

/** Why a record is in the status, the most pressing first. */
export const STATUS_REASONS = ["waiting", "sent_back", "go_ahead", "quiet", "moving", "finished", "dropped"] as const;
export type StatusReason = (typeof STATUS_REASONS)[number];

/** Records listed per project for each reason (the longest waiting, the latest moving or finished); the rest are counted. */
export const STATUS_EACH_MAX = 10;
/** Records read at most, open and finished each: beyond that they're only counted (`left_out`). */
export const STATUS_READ_MAX = 500;

/** A record as the status lists it: enough to name it and open it. */
export interface StatusRecord {
  number: number;
  key: string;
  title: string;
  priority: Priority;
  kind_name: string;
  stage: StageRef;
  link: string | null;
  has_result: boolean;
}

export interface StatusRow {
  reason: StatusReason;
  record: StatusRecord;
  /** At an approval: what was asked. Sent back: the person's reason. Approved: what they said. Finished: the last note. */
  note: string | null;
  /** Who moved it last: who has it, brought it to the approval, or finished it. */
  by: Principal;
  /** When something last happened on it. */
  at: string;
  /** Whose session moved it: the one asking, another of the person's, or none said. */
  session?: "this" | "other" | null;
  /** Where the person's own session that last moved it runs. */
  where?: { client: string; host: string; branch: string | null } | null;
  /** Filed in the default project, where its work says it likely belongs instead. */
  belongs?: LikelyProject | null;
}

export interface StatusProject {
  slug: string;
  name: string;
  /** Its brief's first lines: where it's at, as its agents last wrote it. */
  brief: { rev: number; at: string; excerpt: string } | null;
  /** Whether it's time to write its brief or bring it up to date (`briefDue`). */
  brief_due?: "write" | "update" | null;
  rows: StatusRow[];
  /** Not started, and of those, what a person wrote down that no agent has picked up. */
  not_started: number;
  captured: number;
  /** The first so many not started, the most pressing first: named by what they are, so they can be taken up. */
  not_started_records?: { key: string; title: string }[];
  /** How many more there are for a reason than are listed. */
  more: Partial<Record<StatusReason, number>>;
}

export interface Status {
  /** Whose status: the person asking, or the one the agent asking works for. */
  person: { id: string; name: string };
  /** What finished is counted from. */
  since: string;
  /** Why from then: the time given, when the person last asked, or the first time (a day). */
  since_from: "given" | "last_asked" | "first";
  /** Projects with something in rows first, the most pressing first; the quiet ones after. */
  projects: StatusProject[];
  /** Records not looked at, on a ledger with more open or just finished than are read at once. */
  left_out: number;
  /** Only once the database is getting full, and only to whoever runs the server. */
  database?: DatabaseRoom;
  /** Pieces of work (a record and all its follow-ups) open or finished in the last day, the newest first. */
  pieces?: Piece[];
  /** For a main agent's session: its other sessions whose records are all finished, to archive. */
  tidy?: DoneSession[];
  /** For an agent's session that looked before: approvals its person's other sessions reached since it last looked. */
  approvals?: ApprovalReached[];
  /** The session has a record of its own open, so it was started for that one: approvals wait for another. */
  approvals_held?: boolean;
  /** The server's time when this was asked, before anything was read: what it says it looked at, once shown (`POST /looked`). */
  looked_at: string;
}

/** "2h", "3d", "45m", "1w", a date or a time: the moment it names, or null. */
export function parseSince(text: string, now: number): string | null {
  const m = /^(\d{1,4})\s*([mhdw])$/i.exec(text.trim());
  if (m) return new Date(now - Number(m[1]) * { m: 60_000, h: 3600_000, d: 86_400_000, w: 7 * 86_400_000 }[m[2]!.toLowerCase() as "m"]!).toISOString();
  if (!/^\d{4}-\d{2}-\d{2}/.test(text.trim())) return null;
  const t = Date.parse(text.trim());
  return Number.isFinite(t) && t <= now ? new Date(t).toISOString() : null;
}

export const statusQuery = z.object({
  since: z.string().datetime({ offset: true }).optional(),
  project: z.string().optional(),
  session: z.string().max(100).optional(),
  /** The commit the asking session's checkout is on now (`SessionPointer.head`). */
  head: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/)
    .optional(),
});

/** Projects other than the ones asked about, with how many of their records `trail next --all` lists. */
export interface Elsewhere {
  slug: string;
  name: string;
  count: number;
}

/** A code project an agent should settle before its work: it doesn't say yet where its code is. */
export interface RepoEntry {
  reason: "repo_needed";
  note: null;
  project: { slug: string; name: string };
}

/** What waits for a person: a record at an approval. */
export type WaitingEntry = { reason: "awaiting_approval"; note: null; item: Item; belongs?: LikelyProject | null };

/** What a project is for, where it has got to and what was decided: kept up by agents, for the next one. */
export interface BriefInfo {
  rev: number;
  /** Its first lines, as plain text. */
  excerpt: string;
  length: number;
  by: Principal;
  at: string;
}
export interface Brief extends BriefInfo {
  body: string;
}
export const MAX_BRIEF = 12_000;

/**
 * A brief is due by its age alone, never by how much happened: its first once the project's first record is this
 * old, and an update once it's this old and anything happened in the project since it was written. How many
 * records moved said little (one long piece of work can matter more than ten small ones) and was counted on each
 * machine, so every agent asked again.
 */
export const BRIEF_DAYS = 7;

/** Whether a project's brief is due, by age (`BRIEF_DAYS`): `write` the first, `update` it, or nothing. */
export function briefDue(
  p: {
    /** When its brief was written, if it has one. */
    briefAt: string | null;
    /** When its first record, not dropped, was made; null with none. */
    firstAt: string | null;
    /** When anything last happened on one of its records. */
    lastAt: string | null;
    /** The workspace's default project, which holds whatever came in before anyone knew where it belonged: no one brief tells it, so it isn't asked for a first. */
    catchAll?: boolean;
  },
  now: number,
): "write" | "update" | null {
  const old = (at: string | null) => !!at && Date.parse(at) <= now - BRIEF_DAYS * 86_400_000;
  if (!p.briefAt) return !p.catchAll && old(p.firstAt) ? "write" : null;
  return old(p.briefAt) && !!p.lastAt && p.lastAt > p.briefAt ? "update" : null;
}
export const briefInput = z.object({
  body: z.string().trim().min(1).max(MAX_BRIEF),
  /** The version this one was written from; 0 for the first. */
  base: z.number().int().min(0),
});

export interface Project {
  slug: string;
  name: string;
  template: TemplateId;
  is_default: boolean;
  /** How it's marked: null is its first letter, and a color picked from its slug. */
  icon: ProjectIcon | null;
  color: ProjectColor | null;
  stages: Stage[];
  /** What a record in this project can be, in order; the first is the default. */
  kinds: ProjectKind[];
  /** Where its code is, for a code project (`needsRepo`); null until an agent sets it. */
  repo: string | null;
  brief: BriefInfo | null;
}

export interface Item {
  number: number;
  key: string; // "T-12"
  kind: Kind;
  /** The kind's name in its project ("Bug"). */
  kind_name: string;
  title: string;
  body: string;
  priority: Priority;
  project: { slug: string; name: string };
  stage: StageRef;
  version: number;
  created_by: Principal;
  created_at: string;
  updated_at: string;
  /** The latest move, or the capture if nothing moved it yet: who touched it last and what they said. */
  last: {
    actor: Principal;
    action: Move | null;
    note: string | null;
    at: string;
    /** Set when the actor is an agent handing on its person's decision: their words. */
    said?: string | null;
    /** How many pictures came with it for the person to decide by. */
    pictures?: number;
    /** At an approval: what may be wrong with how it was asked (ASK_WARNINGS), marked on the person's card. */
    warned?: AskWarning[];
  } | null;
  /** The newest link on the record, usually its PR. */
  link: string | null;
  /** What the agent changed, from its latest move that said so. */
  changes: ChangeStat | null;
  /** Whether the work produced a document to read. */
  has_result: boolean;
  /** At an approval: a new version of the result came after its question; a person's approval is marked so, an agent asks again. */
  outdated_ask?: Outdated;
  /** In a search: where it matched, when that isn't the title. */
  match?: string;
  /** In a list, in progress and gone quiet (`goneQuiet`): who has it and since when. */
  quiet?: GoneQuiet | null;
}

export const EVENT_TYPES = ["created", "transition", "edited", "comment", "link"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface ItemEvent {
  id: string;
  type: EventType;
  actor: Principal;
  /** The model the agent's session said it was when it did this; left out when none was said. */
  model?: string;
  from_stage: StageRef | null;
  to_stage: StageRef | null;
  action: Move | null;
  note: string | null;
  data: Record<string, unknown> | null;
  /** On a move into an approval: what the person looks at to decide. */
  pictures?: ResultFile[];
  /** On a comment: what the agent attached on the way (screenshots, test output, research). */
  files?: ResultFile[];
  created_at: string;
}

export interface ItemLink {
  url: string;
  title: string | null;
  created_at: string;
}

export interface ItemDetail extends Item {
  /** Where the project's code is, once an agent set it. */
  project_repo: string | null;
  /** Whether the project is about code and so has a repo (a project for other work doesn't). */
  project_needs_repo: boolean;
  changes: Changes | null;
  result: Result | null;
  pickup: Pickup | null;
  /** In progress and gone quiet: its session left it, or its agent has said nothing for a while. */
  quiet?: GoneQuiet | null;
  /** When follow-ups start from this record: all of it, as one piece of work. */
  piece?: Piece;
  events: ItemEvent[];
  links: ItemLink[];
  /** Records this one belongs with, both ways, each with its result's conclusion. */
  related: Related[];
  /** Skills read for this work. */
  skills_used: SkillRef[];
  /**
   * For agents: the person's own skills and the project's that fit this record, closest first
   * (`skillsThatFit`). Trail's own aren't here: the guide and `read_first` name them where their work
   * comes up. People get none.
   */
  skills: SkillRef[];
  /** For agents: how many other skills of the person's or the project's there are, which `trail skills` lists. */
  skills_others?: number;
  /**
   * On an agent's receipt for a result or a move into an approval: the skill that says how to write it, while
   * nobody has read it for this record.
   */
  read_first?: SkillRef;
  /** What the caller can do right now; empty when it's someone else's turn. */
  actions: MoveOption[];
  /** For agents, at an approval: what may be wrong with how it was asked, as the move said it (`askWarnings`). */
  warnings?: { code: AskWarning; message: string }[];
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}

export function itemKey(prefix: string, n: number): string {
  return `${prefix}-${n}`;
}

/**
 * A record as it's named to a person: its key and what the work is (`T-12 "Fix the sign-in page"`). A key alone
 * tells them nothing ("what is that number?"), so wherever records are named, the title comes with it, whole and
 * on one line however long: agents read and relay it, and a cut title says something else. A view people look at
 * with no room for it ends the line in its layout instead (docs/design.md, Product principles 7).
 */
export function recordName(r: { key: string; title: string }): string {
  const one = r.title.replace(/\s+/g, " ").trim();
  return one ? `${r.key} "${one}"` : r.key;
}

/** A record as it's written: "12", "#12" or "T-12", and the workspace prefix it names, if any (upper case). */
export function readItemRef(ref: string): { prefix: string | null; number: number } | null {
  const m = /^(?:([A-Za-z][A-Za-z0-9]*)-|#)?(\d+)$/.exec(ref.trim());
  return m ? { prefix: m[1]?.toUpperCase() ?? null, number: Number(m[2]) } : null;
}

/** Whether it's written as a record ("12", "#12", "T-12") → its number. Which workspace it names is the server's to check. */
export function parseItemRef(ref: string): number | null {
  return readItemRef(ref)?.number ?? null;
}

/**
 * The number of a record written for the workspace whose prefix is `prefix`. A key with another workspace's
 * prefix is that workspace's record, never this one's with the same number.
 */
export function refIn(
  ref: string,
  prefix: string,
  former: readonly string[] = [],
): { ok: true; number: number } | { ok: false; code: "not_found" | "wrong_workspace"; message: string; prefix?: string } {
  const r = readItemRef(ref);
  const shown = ref.trim();
  if (!r) return { ok: false, code: "not_found", message: `No record ${shown} in this workspace.` };
  // A key from before the workspace took another prefix (it moved into an account's workspace) still opens its record.
  if (r.prefix && r.prefix !== prefix.toUpperCase() && !former.includes(r.prefix))
    return {
      ok: false,
      code: "wrong_workspace",
      prefix: r.prefix,
      message: `${shown} is another workspace's record: keys here start ${prefix}-. If you're signed in to that workspace under another profile, add --profile <name>; if you meant this workspace's record ${r.number}, it's ${itemKey(prefix, r.number)}.`,
    };
  return { ok: true, number: r.number };
}

/** "Claude · for Sam"; with the model its session said, "Claude · Opus 5.5 · for Sam". */
export function principalLabel(p: Principal, model?: string | null): string {
  const name = withModel(p.name, p.kind === "agent" ? model : null);
  return p.kind === "agent" && p.owner ? `${name} · for ${p.owner.name}` : name;
}

/** How a move reads in history and buttons: "Approve", "Send back", "Won't do", "Move to Shipped". */
export function moveLabel(action: Move, to: StageRef): string {
  if (action === "approve") return "Approve";
  if (action === "send_back") return "Send back";
  if (action === "drop") return "Won't do";
  return `Move to ${to.name}`;
}
