// What to look at now and where everything stands: next, looked and status.
import type { Context, Hono } from "hono";
import {
  OPEN_STAGE_TYPES,
  languageOf,
  NEXT_MAX,
  fewNotStarted,
  UNSORTED_MAX,
  lookedInput,
  statusQuery,
  type Status,
  type DoneSession,
  type Elsewhere,
  type NextEntry,
  type RepoEntry,
  type WaitingEntry,
  type Skill,
} from "@trail/core";
import { actorOf, personOf, type AppEnv } from "../auth";
import { fail, parseBody } from "../http";
import * as store from "../store";
import { databaseRoom, toldAboutRoom } from "../room";
import * as skills from "../skills";
import { projectOr404 } from "./shared";
import { waitingSkills } from "./skills";

/**
 * For a main session that asks (`tidy=1` with its `session`), while its person keeps each record in a
 * session of its own: its agent's other sessions whose records are all finished, to archive.
 */
async function tidyOf(c: Context<AppEnv>, own: boolean, within: (slug: string, n: number) => boolean, since: string | null): Promise<{ tidy?: DoneSession[] }> {
  const a = actorOf(c);
  const session = c.req.query("session");
  if (a.kind !== "agent" || !own || !session || c.req.query("tidy") !== "1") return {};
  return { tidy: await store.doneSessions(c.env.DB, a.workspaceId, a.prefix, a.id, session, within, since) };
}

export function registerNext(api: Hono<AppEnv>) {
  // What to look at now. People: what waits for their decision. Agents: records sent back, captured
  // ideas nobody picked up, own work in progress, the first few not started, then what waits for their
  // person; the skills their person keeps, so they look there before they start; and what nobody followed
  // up, to remind their person of.
  // `project` (slugs, comma-separated) keeps it to those projects and what `session` itself moved; the rest is
  // only counted. Without it, everything.
  api.get("/next", async (c) => {
    const a = actorOf(c);
    const person = personOf(a);
    const db = c.env.DB;
    const slugs = c.req.query("project");
    const scope = slugs === undefined ? null : new Set(slugs.split(",").filter(Boolean));
    const session = c.req.query("session");
    const head = /^[0-9a-f]{7,64}$/.test(c.req.query("head") ?? "") ? c.req.query("head") : undefined;
    const acts = await store.activity(db, a.workspaceId, person, session, head);
    const here = (slug: string, n?: number) => !scope || scope.has(slug) || (n !== undefined && acts.get(n)?.session === "this");
    type Entry = NextEntry | RepoEntry | WaitingEntry;
    const projectOf = (e: Entry) => ("item" in e ? e.item.project : e.project);
    const inside = (e: Entry) => here(projectOf(e).slug, "item" in e ? e.item.number : undefined);
    // Records elsewhere, counted. A project that doesn't say where its code is isn't one: it's set from its own
    // checkout, so it's said there (and in --all from one), never counted from here.
    const elsewhere = (all: Entry[]): Elsewhere[] => {
      const out = new Map<string, Elsewhere>();
      for (const e of all) {
        if (inside(e) || !("item" in e)) continue;
        const p = projectOf(e);
        const n = out.get(p.slug) ?? { slug: p.slug, name: p.name, count: 0 };
        out.set(p.slug, { ...n, count: n.count + 1 });
      }
      return [...out.values()].sort((x, y) => y.count - x.count);
    };
    // The first so many of what's to do, and of what's only to hear: neither crowds out the other, nor what waits.
    const upTo = (max: number, all: Entry[]) => {
      let work = 0;
      let heard = 0;
      return all.filter((e) => ("item" in e && e.reason !== "awaiting_approval" ? (e.reason === "approved" ? ++heard : ++work) <= max : true));
    };
    const skillHere = (s: Skill) => !s.project || here(s.project.slug);
    if (a.kind === "agent") {
      // When it looked, by the server's clock, taken before anything is read: what lands while it reads is told at the
      // next look too, never at neither. The next look starts from the same clock as the moves.
      const lookedAt = new Date().toISOString();
      // What this session (or this agent, with none) heard at its last look isn't told again; a first look hears no
      // approvals reached elsewhere, so one just started for a record leaves them to the session that follows.
      const look = await store.lookOf(db, a.workspaceId, a.id, session);
      const [next, me, waiting, job, kept, remind] = await Promise.all([
        store.nextForAgent(db, a.workspaceId, a.prefix, a.id, person, session, look?.at),
        store.getAgent(db, a.workspaceId, a.id),
        store.waitingOnPeople(db, a.workspaceId, a.prefix),
        store.jobOf(db, a.workspaceId, a.ownerId),
        skills.listSkills(db, a.workspaceId, person, a.prefix),
        store.reminders(db, a.workspaceId, a.prefix, person, (i) => here(i.project.slug, i.number), acts),
      ]);
      const projects = await store.listProjects(db, a.workspaceId);
      const pieces = await store.piecesFor(db, a.workspaceId, a.prefix, scope ? { slugs: scope } : {});
      // Approvals its person's other sessions reached since this session last looked, told once.
      const approvals =
        session && look
          ? await store.approvalsReached(
              db,
              a.workspaceId,
              a.id,
              person,
              session,
              look.at,
              waiting,
              projects,
              acts,
              await store.ownSessionsOf(db, a.workspaceId, person),
            )
          : undefined;
      const belongs = (e: Entry): Entry => ("item" in e ? { ...e, belongs: store.belongsOf(e.item, acts, projects) } : e);
      // A capture in the default project is there because nobody said where it belongs: any session sorts it.
      const inbox = projects.find((p) => p.is_default)?.slug;
      const lying =
        scope && inbox && !scope.has(inbox)
          ? next.filter((e): e is NextEntry => e.reason === "captured" && e.item.project.slug === inbox && e.item.created_by.id === person)
          : [];
      // A few at a time, the next few at each look, so one that stays where it is holds up none behind it.
      const turn = lying.length > UNSORTED_MAX ? ((look?.looks ?? 0) * UNSORTED_MAX) % lying.length : 0;
      const loose = [...lying.slice(turn), ...lying.slice(0, turn)].slice(0, UNSORTED_MAX);
      const all: Entry[] = [
        ...next.filter((e) => !loose.includes(e as NextEntry)).map((e) => ("item" in e ? { ...e, session: acts.get(e.item.number)?.session ?? null } : e)),
        ...waiting,
      ];
      const few = fewNotStarted(all.filter(inside));
      const here1 = projects.filter((p) => scope?.has(p.slug));
      const only = here1.length === 1 ? here1[0]! : null;
      const picked = only && (await store.findProject(db, a.workspaceId, only.slug));
      const due = picked && "found" in picked ? (await store.briefsDue(db, a.workspaceId, [only], picked.found.id)).get(only.slug) : null;
      // Its brief, and whether it's due (by age alone, `briefDue`): said every time it is, until an agent writes it.
      const briefOf = only && { project: { slug: only.slug, name: only.name }, info: only.brief, due: due ?? null };
      const back = kept.filter((s) => s.sent_back && (s.sent_back.proposed_by.owner?.id ?? s.sent_back.proposed_by.id) === person);
      const own = me?.owner ? await store.ownSessionsOf(db, a.workspaceId, me.owner.id) : false;
      const listed: Entry[] = [...upTo(NEXT_MAX, few.entries), ...loose.map((e) => ({ ...e, unsorted: true }))];
      // Which of the person's and the projects' skills fit the records listed; `skills` is all of them, for the rules file.
      const fitting = await skills.fittingSkills(
        db,
        a.workspaceId,
        kept,
        listed.flatMap((e) => ("item" in e && OPEN_STAGE_TYPES.includes(e.item.stage.type) ? [e.item] : [])),
      );
      return c.json({
        person: me?.owner
          ? await store.personLanguage(db, a.workspaceId, me.owner.id).then((p) => ({
              name: me.owner!.name,
              job,
              own_sessions: own,
              language: languageOf(p?.language ?? null),
              time_zone: p?.time_zone ?? null,
            }))
          : null,
        ...(await tidyOf(c, own, here, look?.at ?? null)),
        instructions: me?.instructions ?? "",
        next: listed.map(belongs),
        ...(pieces.length ? { pieces } : {}),
        // Not started past the first few: counted, so the agent says how to see them.
        ...(few.more ? { not_started_more: few.more } : {}),
        ...(approvals ? { approvals: approvals.approvals, ...(approvals.held ? { approvals_held: true } : {}) } : {}),
        looked_at: lookedAt,
        elsewhere: elsewhere(all),
        brief: briefOf,
        remind,
        skills: skills.skillsFor(kept),
        skills_fit: fitting.fit,
        skills_others: fitting.others,
        skills_sent_back: back.filter(skillHere),
        skills_waiting: waitingSkills(kept).filter(skillHere),
      });
    }
    const [waiting, kept] = await Promise.all([store.waitingOnPeople(db, a.workspaceId, a.prefix), skills.listSkills(db, a.workspaceId, person, a.prefix)]);
    const pieces = await store.piecesFor(db, a.workspaceId, a.prefix, scope ? { slugs: scope } : {});
    return c.json({
      next: waiting.filter(inside),
      ...(pieces.length ? { pieces } : {}),
      elsewhere: elsewhere(waiting),
      skills_waiting: waitingSkills(kept).filter(skillHere),
    });
  });

  // A look was shown, so what it told once isn't told again: GETs only read. For an agent, its session's look at the
  // server's time the look answered with (what finished, was approved or came up for approval since counts from there)
  // and the records it brought up with its person (each once a day, whichever session says it); for anyone, that the
  // person heard where everything stands (their next status counts from the time that status answered with).
  api.post("/looked", async (c) => {
    const a = actorOf(c);
    const body = await parseBody(c, lookedInput);
    if (!body.ok) return body.res;
    const { at, session, reminded, status } = body.data;
    if (a.kind === "human" && ((at && !status) || reminded)) return fail(c, 403, "agents_only", "Agents remind you; there's nothing to mark.");
    if (at && Date.parse(at) > Date.now() + 60_000) return fail(c, 400, "invalid_input", "at is when the look was answered (its looked_at), not later.");
    const when = at && new Date(at).toISOString();
    if (when && a.kind === "agent") await store.markLooked(c.env.DB, a.workspaceId, a.id, session, when);
    if (reminded) await store.markReminded(c.env.DB, a.workspaceId, personOf(a), reminded);
    if (status) await store.statusAsked(c.env.DB, a.workspaceId, personOf(a), when || new Date().toISOString());
    return c.json({ ok: true });
  });

  // Where everything stands, across projects (or `project`), for an agent asked "how's everything going?" and
  // for the Overview page. Without `since`, what finished since the person last asked (the page always says).
  api.get("/status", async (c) => {
    const a = actorOf(c);
    // Taken before anything is read, as next's (what lands meanwhile is told again, never missed).
    const lookedAt = new Date().toISOString();
    const q = statusQuery.safeParse(c.req.query());
    if (!q.success) return fail(c, 400, "invalid_input", "since is a time like 2026-11-26T08:00:00Z; the CLI also takes 2h, 3d or a date.");
    const person = personOf(a);
    const db = c.env.DB;
    const found = q.data.project ? await projectOr404(c, q.data.project) : undefined;
    if (found && !found.ok) return found.res;
    const only = found?.project;
    const since = await store.statusSince(db, a.workspaceId, person, q.data.since && new Date(q.data.since).toISOString());
    const session = a.kind === "agent" ? q.data.session : undefined;
    const look = a.kind === "agent" ? await store.lookOf(db, a.workspaceId, a.id, session) : null;
    const [answer, pieces] = await Promise.all([
      store.status(db, a.workspaceId, a.prefix, person, session, since.since, only ?? undefined, session ? q.data.head : undefined),
      store.piecesFor(db, a.workspaceId, a.prefix, only ? { slugs: new Set([only.slug]) } : {}),
    ]);
    // Approvals its person's other sessions reached since this session last looked, told once.
    const approvals =
      session && look
        ? await (async () => {
            const [waiting, projects, acts, own] = await Promise.all([
              store.waitingOnPeople(db, a.workspaceId, a.prefix),
              store.listProjects(db, a.workspaceId),
              store.activity(db, a.workspaceId, person, session, q.data.head),
              store.ownSessionsOf(db, a.workspaceId, person),
            ]);
            return store.approvalsReached(db, a.workspaceId, a.id, person, session, look.at, waiting, projects, acts, own);
          })()
        : undefined;
    const room = toldAboutRoom(c.env, a.workspaceId) ? await databaseRoom(db, c.env) : null;
    const tidy =
      a.kind === "agent" ? await tidyOf(c, await store.ownSessionsOf(db, a.workspaceId, person), (slug) => !only || slug === only.slug, look?.at ?? null) : {};
    return c.json({
      ...since,
      ...answer,
      ...(pieces.length ? { pieces } : {}),
      ...(room ? { database: room } : {}),
      ...tidy,
      ...(approvals ? { approvals: approvals.approvals, ...(approvals.held ? { approvals_held: true } : {}) } : {}),
      looked_at: lookedAt,
    } satisfies Status);
  });
}
