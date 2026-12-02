// What a decision was decided from, read back from a record's own events: the ask it answers, and what that
// ask rested on (the result's version, the pictures, the commits, the links). Each is kept by reference on the
// events themselves (an ask's `basis`, a decision's `answers`), so nothing is copied and history stays in events.
import { broughtHere, type ChangeStat, type CommitRef, type ItemEvent, type ItemLink, type Principal, type ResultFile, type StageRef } from "./index.ts";

/**
 * What a move into an approval rests on, by reference, kept on its event as `data.basis`: the result version current
 * then (its event), the move whose change summary was the record's then (when it isn't this move's own), and
 * the links on the record (a PR among them). Pictures are the move's own files.
 */
export interface AskBasis {
  result?: string;
  changes?: string;
  links?: string[];
}

/**
 * What came after an ask that an approval would be judged by: a new version of the result. Files attached on the
 * way (test output, screenshots) don't change what was asked.
 */
export type Outdated = "result";

type Ev = Pick<ItemEvent, "id" | "type" | "action" | "from_stage" | "to_stage" | "data" | "files">;

const isResult = (e: Ev) => e.type === "comment" && e.data?.result === true;
/** A move that carried a change summary with something in it. */
const carries = (e: Ev) => {
  const c = e.type === "transition" ? (e.data?.changes as ChangeStat | undefined) : undefined;
  return !!c && (c.commits > 0 || c.file_count > 0);
};

/** What came after `ask`, up to `end` (an index into `events`), that an approval would be judged by. */
function newer(events: readonly Ev[], ask: Ev, end = events.length): Outdated | null {
  const after = events.slice(events.indexOf(ask) + 1, end);
  return after.some(isResult) ? "result" : null;
}

/** The ask a record at `stageKey` (an approval) waits on, and what came after it: an agent can't hand on an approval while it's outdated. */
export function askNow<E extends Ev>(events: readonly E[], stageKey: string): { ask: E; outdated: Outdated | null } | null {
  const ask = broughtHere(events, stageKey);
  return ask ? { ask, outdated: newer(events, ask) } : null;
}

/** The newest event before `end` that put the record in a stage: where a comment was made. */
function stageAt(events: readonly Ev[], end: number): string | undefined {
  for (let i = end - 1; i >= 0; i--) if (events[i]!.to_stage) return events[i]!.to_stage!.key;
  return undefined;
}

/**
 * The ask a decision at `index` answers: the one it names, or, recorded before decisions named theirs, the move
 * that brought the record to the approval it was decided at.
 */
function askOf<E extends Ev>(events: readonly E[], index: number): E | undefined {
  const e = events[index]!;
  const named = typeof e.data?.answers === "string" ? events.slice(0, index).find((x) => x.id === e.data!.answers) : undefined;
  if (named) return named;
  const approval = e.type === "transition" ? e.from_stage?.key : stageAt(events, index);
  return approval ? broughtHere(events.slice(0, index), approval) : undefined;
}

export type DecisionTraceKind = "approved" | "sent_back" | "said";

/** An ask as it was put to the person, with what it rested on. */
export interface AskTrace {
  id: string;
  at: string;
  by: Principal;
  note: string | null;
  /** False for an ask from before Trail kept what one rests on: then what's here is read from the order of events. */
  kept: boolean;
  result: { rev: number; at: string; by: Principal } | null;
  pictures: ResultFile[];
  changes: (ChangeStat & { log?: CommitRef[]; at: string }) | null;
  links: ItemLink[];
}

/** One decision on a record, with what it was decided from. */
export interface DecisionTrace {
  /** The decision's own event. */
  id: string;
  kind: DecisionTraceKind;
  at: string;
  person: { id: string; name: string };
  /** The agent that handed on the person's words; `alone`: from a machine of the agent's own. Null: in the app. */
  via: { name: string; alone: boolean } | null;
  /** Their words, or the note that came with it. */
  words: string | null;
  /** The question their words answer, as their agent asked it (decided.ts); at an approval, the ask is. */
  asked: string | null;
  /** Their agent's summary of what they decided: the agent's, not theirs. */
  summary: string | null;
  /** The agent's own note beside the person's words, when there was one. */
  note: string | null;
  /** The approval stage it was decided at, and where the record went. */
  approval: StageRef | null;
  to: StageRef | null;
  /** Null for words said away from an approval, or an approval reached without an ask. */
  ask: AskTrace | null;
  /** What came after the ask and before the decision: result versions and files. */
  after?: { results: number[]; files: number };
}

/** Which decision an event is, if it is one: what `traceDecisions` lists. */
export function decisionKindOf(e: ItemEvent): DecisionTraceKind | null {
  const said = typeof e.data?.said === "string";
  if (e.type === "transition" && (e.actor.kind === "human" || said)) return e.action === "approve" ? "approved" : e.action === "send_back" ? "sent_back" : null;
  if (e.type === "comment" && said) return "said";
  return null;
}

function askTrace(events: readonly ItemEvent[], links: readonly ItemLink[], ask: ItemEvent): AskTrace {
  const basis = ask.data?.basis as AskBasis | undefined;
  const before = events.slice(0, events.indexOf(ask));
  const find = (id: string | undefined) => (id ? before.find((e) => e.id === id) : undefined);
  const result = basis ? find(basis.result) : [...before].reverse().find(isResult);
  const moved = carries(ask) ? ask : basis ? find(basis.changes) : [...before].reverse().find(carries);
  const c = moved?.data?.changes as (ChangeStat & { log?: CommitRef[] }) | undefined;
  return {
    id: ask.id,
    at: ask.created_at,
    by: ask.actor,
    note: ask.note,
    kept: !!basis,
    result: result ? { rev: Number(result.data?.rev ?? 0), at: result.created_at, by: result.actor } : null,
    pictures: ask.pictures ?? [],
    changes: c && moved ? { ...c, at: moved.created_at } : null,
    links: basis ? links.filter((l) => basis.links?.includes(l.url)) : links.filter((l) => l.created_at <= ask.created_at),
  };
}

/**
 * Every decision on a record, oldest first, each with the ask it answers and what that rested on. `events` are
 * the record's in order, result events with their `data.rev`, moves with their whole change summary.
 */
export function traceDecisions(events: readonly ItemEvent[], links: readonly ItemLink[]): DecisionTrace[] {
  const out: DecisionTrace[] = [];
  events.forEach((e, i) => {
    const kind = decisionKindOf(e);
    if (!kind) return;
    const agent = e.actor.kind === "agent";
    const person = agent && e.actor.owner ? e.actor.owner : e.actor;
    const said = typeof e.data?.said === "string" ? e.data.said : null;
    const ask = kind === "said" ? undefined : askOf(events, i);
    const after = ask ? events.slice(events.indexOf(ask) + 1, i) : [];
    const results = after.filter(isResult).map((x) => Number(x.data?.rev ?? 0));
    const files = after.filter((x) => x.type === "comment" && !isResult(x)).reduce((n, x) => n + (x.files?.length ?? 0), 0);
    out.push({
      id: e.id,
      kind,
      at: e.created_at,
      person: { id: person.id, name: person.name },
      via: agent ? { name: e.actor.name, alone: !!e.data?.alone } : null,
      words: said ?? e.note,
      asked: typeof e.data?.asked === "string" ? e.data.asked : null,
      summary: typeof e.data?.summary === "string" ? e.data.summary : null,
      note: said && e.note && e.note !== said ? e.note : null,
      approval: e.type === "transition" ? e.from_stage : (ask?.to_stage ?? null),
      to: e.type === "transition" ? e.to_stage : null,
      ask: ask ? askTrace(events, links, ask) : null,
      ...(results.length || files ? { after: { results, files } } : {}),
    });
  });
  return out;
}

/** How a commit was found to have shipped on a decision: its ask carried it, one with its subject, or only by time. */
export type ShippedBy = "commit" | "subject" | "time";

/**
 * The approval that let a commit ship: the first whose ask carried it (by its id, or a commit with its subject, as
 * a rebase leaves it), else the first approval asked after it was made. Null while nothing was approved on it.
 */
export function decisionFor(
  traces: readonly DecisionTrace[],
  commit: { sha: string; subject: string; at: string },
): { decision: DecisionTrace; by: ShippedBy } | null {
  const approved = traces.filter((d) => d.kind === "approved" && d.ask);
  const sha = commit.sha.toLowerCase();
  const log = (d: DecisionTrace) => d.ask!.changes?.log ?? [];
  const byId = approved.find(
    (d) =>
      log(d).some((c) => c.sha.length >= 7 && sha.startsWith(c.sha)) || ((d.ask!.changes?.head?.length ?? 0) >= 7 && sha.startsWith(d.ask!.changes!.head!)),
  );
  if (byId) return { decision: byId, by: "commit" };
  const bySubject = commit.subject.trim() && approved.find((d) => log(d).some((c) => c.subject === commit.subject.trim()));
  if (bySubject) return { decision: bySubject, by: "subject" };
  const made = Date.parse(commit.at);
  const byTime = approved.find((d) => Date.parse(d.ask!.at) >= made);
  return byTime ? { decision: byTime, by: "time" } : null;
}

/** The record keys a commit message names, as commits carry them: "(T-55)". */
export function keysIn(message: string): string[] {
  return [...new Set([...message.matchAll(/(?<![\w-])([A-Z][A-Z0-9]{0,9}-\d{1,9})(?![\w-])/g)].map((m) => m[1]!))];
}
