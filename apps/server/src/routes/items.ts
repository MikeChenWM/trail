// Records: listing, capturing, reading and editing them, moving them along, comments, links and relations.
import type { Context, Hono } from "hono";
import {
  PEOPLE_ONLY,
  OPEN_STAGE_TYPES,
  STAGE_TYPES,
  changesLeftOut,
  languageOf,
  commentInput,
  createItemInput,
  itemKey,
  linkInput,
  alreadyMoved,
  askWarnings,
  SAME_WRITE_MINUTES,
  KIND_RE,
  planMove,
  wordsProblem,
  keptWords,
  askNow,
  transitionInput,
  updateItemInput,
  planRefile,
  namedChoices,
  relationInput,
  relationLabel,
  type ItemDetail,
  type ResultFileInput,
  type Kind,
  type StageType,
} from "@trail/core";
import { actorOf, personOf, type AppEnv } from "../auth";
import { fail, parseBody } from "../http";
import * as store from "../store";
import { writeWithFiles } from "../files";
import * as skills from "../skills";
import * as reading from "../reading";
import { projectOr404, stageOr404, cliBehind, marked, refOf, notFound, readFirst } from "./shared";
import { UPLOAD_TAKEN, checkUploads, sameFilesAs } from "./results";

/** An agent about to work on a record sees which of its person's and the project's skills fit it. */
async function withSkills<T extends ItemDetail | null>(c: Context<AppEnv>, item: T): Promise<T> {
  const a = actorOf(c);
  if (!item || a.kind !== "agent" || !OPEN_STAGE_TYPES.includes(item.stage.type)) return item;
  const all = await skills.listSkills(c.env.DB, a.workspaceId, personOf(a), a.prefix);
  const { fit, others } = await skills.fittingSkills(c.env.DB, a.workspaceId, all, [item]);
  return { ...item, skills: fit.map(({ fits: _, ...s }) => s), ...(others ? { skills_others: others } : {}) } as T;
}

/**
 * For an agent, at an approval: what may be wrong with how it was asked, said as the move said it. Asking again
 * the same way, or reading the record later, it's still so: the person's card is marked.
 */
async function askWarned(c: Context<AppEnv>, item: ItemDetail): Promise<ItemDetail["warnings"]> {
  const a = actorOf(c);
  // A newer result voided the question: what was wrong with it is moot, and the agent is told to ask again.
  const codes = item.stage.type === "waiting" && item.last?.action === "move" && !item.outdated_ask ? item.last.warned : undefined;
  if (a.kind !== "agent" || !codes?.length) return undefined;
  const owner = codes.includes("note_language") ? await store.personLanguage(c.env.DB, a.workspaceId, a.ownerId) : null;
  return askWarnings(codes, {
    approval: item.stage.name,
    note: item.last!.note ?? "",
    ref: item.key,
    code: item.project_needs_repo,
    language: languageOf(owner?.language),
  });
}

/** A kind the record's project doesn't have: refused, naming that project and its kinds, and where that kind is. */
async function unknownKind(c: Context<AppEnv>, project: string, kind: string, kinds: { key: string }[]) {
  const homes = await store.projectsWithKind(c.env.DB, actorOf(c).workspaceId, kind);
  const there = homes.length
    ? ` "${kind}" is a kind in ${homes.map((h) => h.name).join(", ")}: --project ${homes.length === 1 ? homes[0]!.slug : `<${homes.map((h) => h.slug).join("|")}>`}.`
    : "";
  return fail(c, 404, "unknown_kind", `${project} has no kind "${kind}". Its kinds: ${kinds.map((k) => k.key).join(", ")}.${there}`);
}

const stale = (version?: number) =>
  `Someone changed this record first${version ? ` (it's at version ${version} now)` : ""}: read it again with trail show, then retry.`;

/**
 * The comment this agent wrote on the record a moment ago, when this one is the same again (its answer was
 * lost and it's sent once more); null when it's new. Later on, or after something else of theirs, the same
 * words are said again.
 */
async function sameComment(c: Context<AppEnv>, itemId: string, text: string | null, kind: { said: string | null }, files: ResultFileInput[]) {
  const a = actorOf(c);
  const mine = await store.lastOwnEvent(c.env.DB, a.workspaceId, a.id, itemId);
  if (!mine || mine.type !== "comment" || mine.note !== text || mine.data.result) return null;
  if (Date.now() - Date.parse(mine.created_at) > SAME_WRITE_MINUTES * 60_000) return null;
  if ((mine.data.said ?? null) !== kind.said) return null;
  return (await sameFilesAs(c, mine.files, files)) ? mine.id : null;
}

export function registerItems(api: Hono<AppEnv>) {
  api.get("/items", async (c) => {
    const a = actorOf(c);
    // `type`: open | all | comma-separated stage types.
    const typeParam = c.req.query("type");
    let types: StageType[] | undefined;
    if (!typeParam || typeParam === "open") types = [...OPEN_STAGE_TYPES];
    else if (typeParam !== "all") {
      types = typeParam.split(",").map((s) => s.trim()) as StageType[];
      if (types.some((s) => !STAGE_TYPES.includes(s)))
        return fail(c, 400, "invalid_input", `--type is open, all, or stage types joined by commas: ${STAGE_TYPES.join(",")}.`, { fields: ["type"] });
    }
    const kind = c.req.query("kind") as Kind | undefined;
    if (kind && !KIND_RE.test(kind)) return fail(c, 400, "invalid_input", "kind is a kind key, like bug or task; trail projects lists each project's kinds.");
    let projectId: string | undefined;
    let stageId: string | undefined;
    const projectSlug = c.req.query("project");
    if (projectSlug) {
      const p = await projectOr404(c, projectSlug);
      if (!p.ok) return p.res;
      projectId = p.project.id;
      const stageRef = c.req.query("stage");
      if (stageRef) {
        const s = stageOr404(c, await store.getWorkflow(c.env.DB, projectId), stageRef, p.project.name);
        if (!s.ok) return s.res;
        stageId = s.stage.id;
        types = undefined;
      }
    } else if (c.req.query("stage")) {
      return fail(c, 400, "invalid_input", "A stage key belongs to a project: add --project <slug> (trail projects lists them).", { fields: ["project"] });
    }
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 200) || 200, 1), 500);
    const { items, hasMore } = await store.listItems(c.env.DB, a.workspaceId, a.prefix, {
      types,
      projectId,
      stageId,
      kind,
      q: c.req.query("q")?.trim() || undefined,
      createdBy: c.req.query("mine") === "1" ? a.id : undefined,
      limit,
    });
    // `pieces=1`: the pieces of work going on (a record and all its follow-ups), each record with where it stands
    // for the person: what Needs you groups by, and what tells them once a piece comes to rest.
    const pieces = c.req.query("pieces") === "1" ? await store.piecesFor(c.env.DB, a.workspaceId, a.prefix) : undefined;
    return c.json({ items, has_more: hasMore, ...(pieces ? { pieces } : {}) });
  });

  api.post("/items", async (c) => {
    const a = actorOf(c);
    const body = await parseBody(c, createItemInput);
    if (!body.ok) return body.res;
    const input = body.data;
    const db = c.env.DB;
    const detail = (n: number) => store.getItemDetail(db, a.workspaceId, a.prefix, n, a.kind, a.id);

    if (input.key) {
      const existing = await store.findByClientKey(db, a.workspaceId, input.key);
      if (existing) return c.json({ item: await detail(existing.number), created: false });
    }
    const p = await projectOr404(c, input.project);
    if (!p.ok) return p.res;
    const workflow = await store.getWorkflow(db, p.project.id);
    // What the record is comes from its project's kinds; the first one when the caller didn't say.
    const kinds = await store.projectKinds(db, p.project.id);
    const kind = input.kind ?? kinds[0]?.key;
    if (!kind || !kinds.some((k) => k.key === kind)) return unknownKind(c, p.project.name, kind ?? "", kinds);
    // What it follows up is checked before anything is made, so a wrong one makes nothing.
    const of = input.follow_up_of === undefined ? null : refOf(c, input.follow_up_of);
    if (of !== null && typeof of !== "number") return of;
    const parent = of === null ? null : await store.getItemRow(db, a.workspaceId, of);
    if (of !== null && !parent) return fail(c, 404, "not_found", `No record ${itemKey(a.prefix, of)} in this workspace to follow up.`);
    // Open records with a similar title: it's made anyway (the key already stops the same request twice), and the
    // receipt lists them, so one that's the same is dropped as a duplicate of the other.
    const similar = (await store.findSimilarOpen(db, a.workspaceId, input.title)).map((s) => ({
      key: itemKey(a.prefix, s.number),
      number: s.number,
      title: s.title,
      stage: s.stage,
    }));
    let number: number;
    try {
      number = await store.createItem(db, a.workspaceId, a, { ...input, kind, projectId: p.project.id, stageId: workflow[0]!.id });
    } catch (err) {
      // Lost a race on the same idempotency key: return the winner.
      if (input.key && String(err).includes("UNIQUE")) {
        const existing = await store.findByClientKey(db, a.workspaceId, input.key);
        if (existing) return c.json({ item: await detail(existing.number), created: false });
      }
      throw err;
    }
    if (parent) {
      const self = await store.getItemRow(db, a.workspaceId, number);
      await reading.setRelation(
        db,
        a.workspaceId,
        a,
        { id: self!.id, key: itemKey(a.prefix, number) },
        { id: parent.id, key: itemKey(a.prefix, of!) },
        "follow-up-of",
        false,
      );
    }
    return c.json({ item: await withSkills(c, await detail(number)), created: true, ...(similar.length ? { similar } : {}) }, 201);
  });

  api.get("/items/:ref", async (c) => {
    const a = actorOf(c);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const found = await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id);
    if (!found) return notFound(c);
    // The root of a piece of work says how all of it is going.
    const [piece] = found.related.some((r) => r.relation === "follow-up-of" && !r.outgoing)
      ? await store.piecesFor(c.env.DB, a.workspaceId, a.prefix, { root: n })
      : [];
    const item = piece && piece.root.number === n ? { ...found, piece } : found;
    // Its next move is into an approval: before writing what the person decides from, not after.
    const shown = await withSkills(c, item);
    const warnings = await askWarned(c, shown);
    const told = warnings ? { ...shown, warnings } : shown;
    return c.json({ item: told.actions.some((m) => m.show_required) ? await readFirst(c, told) : told });
  });

  api.patch("/items/:ref", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", PEOPLE_ONLY);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const row = await store.getItemRow(c.env.DB, a.workspaceId, n);
    if (!row) return notFound(c);
    const body = await parseBody(c, updateItemInput);
    if (!body.ok) return body.res;
    const { version, project, ...asked } = body.data;
    // What it already is isn't changed again: an edit sent twice is done once.
    const cur = (await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id))!;
    const fields = Object.fromEntries(Object.entries(asked).filter(([k, v]) => v !== cur[k as keyof typeof asked])) as typeof asked;
    if (!project && Object.values(asked).some((v) => v !== undefined) && Object.values(fields).every((v) => v === undefined))
      return c.json({ item: cur, already: "Already so. Nothing changed." });
    let refile: Parameters<typeof store.editItem>[6];
    // An agent moves a record to another project, started or not: it keeps its key and its history, and lands
    // in the stage in the same place there (planRefile decides; it refuses what isn't clear).
    if (project) {
      const to = await projectOr404(c, project);
      if (!to.ok) return to.res;
      const item = (await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id))!;
      if (to.project.id !== row.project_id) {
        const [from, there] = await Promise.all([store.getWorkflow(c.env.DB, row.project_id), store.getWorkflow(c.env.DB, to.project.id)]);
        const plan = planRefile(from, row.stage_key, there, { ref: item.key, from: item.project.name, to: to.project.name });
        if (!plan.ok) return fail(c, 422, plan.code, plan.message);
        const kinds = await store.projectKinds(c.env.DB, to.project.id);
        // What it is there: the same kind if the project has it, else its first.
        fields.kind ??= kinds.some((k) => k.key === item.kind) ? undefined : kinds[0]!.key;
        refile = {
          projectId: to.project.id,
          stageId: there.find((s) => s.key === plan.to.key)!.id,
          fromProjectId: row.project_id,
          fromStageId: row.stage_id,
          from: item.project.name,
          to: to.project.name,
        };
      } else if (Object.values(fields).every((v) => v === undefined)) return c.json({ item });
    }
    if (fields.kind) {
      const kinds = await store.projectKinds(c.env.DB, refile?.projectId ?? row.project_id);
      if (!kinds.some((k) => k.key === fields.kind)) return unknownKind(c, refile?.to ?? cur.project.name, fields.kind, kinds);
    }
    const ok = await store.editItem(c.env.DB, a.workspaceId, a, row.id, version, fields, refile);
    if (!ok) return fail(c, 409, "version_conflict", stale(row.version));
    return c.json({ item: await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id) });
  });

  api.post("/items/:ref/transition", async (c) => {
    const a = actorOf(c);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const row = await store.getItemRow(c.env.DB, a.workspaceId, n);
    if (!row) return notFound(c);
    // Moves are how approvals get decided, so they go in however full the database is; what one holds is bounded.
    const body = await parseBody(c, transitionInput, { anySize: true });
    if (!body.ok) return body.res;
    const { action, to, url, changes, changes_repo, changes_asked, session, said, show, version, duplicate_of } = body.data;
    // A duplicate is said by dropping it: the other record must be there before anything is dropped.
    if (duplicate_of && action !== "drop") return fail(c, 400, "invalid_input", "duplicate_of goes with drop: trail drop <ref> --duplicate-of <other>.");
    const dupN = duplicate_of ? refOf(c, duplicate_of) : undefined;
    if (dupN !== undefined && typeof dupN !== "number") return dupN;
    const dup = dupN !== undefined ? await store.getItemRow(c.env.DB, a.workspaceId, dupN) : undefined;
    if (duplicate_of && !dup) return fail(c, 404, "not_found", `No record ${itemKey(a.prefix, dupN as number)} in this workspace.`);
    if (dupN === n) return fail(c, 400, "invalid_input", "A record can't be a duplicate of itself.");
    // Dropped as a duplicate with nothing more to say, that's its note: the other record by its key.
    const note = body.data.note ?? (dup ? `Duplicate of ${itemKey(a.prefix, dupN as number)}` : undefined);
    // A decision handed on from the person answers the question the record waits at its approval with.
    const problem =
      a.kind === "agent" && (action === "approve" || action === "send_back") ? wordsProblem(body.data, { atApproval: true, cliBehind: cliBehind(c) }) : null;
    if (problem) return fail(c, 422, problem.code, problem.message);
    const words = a.kind === "agent" ? marked(a, keptWords(body.data)) : null;
    const workflow = await store.getWorkflow(c.env.DB, row.project_id);
    // The stage by its key or its name in any language; one nothing answers to is planMove's to refuse.
    const named = to ? store.findStage(workflow, to) : undefined;
    if (named && "ambiguous" in named) return fail(c, 409, "ambiguous_stage", `"${to}" could be ${namedChoices(named.ambiguous)}; say which by its key.`);
    const toKey = named && "found" in named ? named.found.key : to;
    // The record as it stands: the question it waits on at an approval, and what came after it.
    const record = await store.recordEvents(c.env.DB, a.workspaceId, row.id);
    const asked = askNow(record.events, row.stage_key);
    // Asked again once it went through (an answer lost on the way): said so, not done twice. Before the version,
    // which the first one moved on.
    const already = alreadyMoved(
      workflow,
      row.stage_key,
      { action, to: toKey, said },
      a.kind,
      note,
      await store.lastMove(c.env.DB, a.workspaceId, row.id),
      !!asked?.outdated,
    );
    if (already) {
      const item = (await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id))!;
      // Asked again at an approval: what was wrong with how it was asked still is.
      const warnings = await askWarned(c, item);
      return c.json({ item, already, ...(warnings ? { warnings } : {}) });
    }
    if (version !== undefined && version !== row.version) return fail(c, 409, "version_conflict", stale(row.version));
    const ctx = await store.moveContext(c.env.DB, a.workspaceId, row.id);
    // The checkout an agent moved from isn't always this record's work.
    const leftOutFor = (to: StageType) =>
      changes &&
      changesLeftOut({
        from: workflow.find((s) => s.key === row.stage_key)!.type,
        to,
        ...ctx,
        repo: changes_repo,
        projectRepo: ctx.repo ?? undefined,
        asked: changes_asked,
        changes,
      });
    const carries = !!(changes?.commits || changes?.file_count) && !leftOutFor("waiting");
    // The language the note into an approval is to be in: the agent's person's.
    const owner = a.kind === "agent" ? await store.personLanguage(c.env.DB, a.workspaceId, a.ownerId) : null;
    const plan = planMove(
      workflow,
      row.stage_key,
      { action, to: toKey, said, show: show?.length },
      a.kind,
      note ?? (said && action === "send_back" ? said : null),
      // What the person at an approval reads besides the note.
      {
        ref: itemKey(a.prefix, n),
        result: ctx.hasResult,
        changes: ctx.hasChanges || carries,
        link: ctx.hasLink || !!url,
        code: ctx.code,
        outdated: workflow.find((s) => s.key === row.stage_key)?.type === "waiting" ? (asked?.outdated ?? null) : null,
        language: languageOf(owner?.language),
        cliBehind: cliBehind(c),
      },
    );
    if (!plan.ok)
      return fail(
        c,
        ["agents_only", "people_only", "person_needed"].includes(plan.code) ? 403 : plan.code === "ask_outdated" ? 409 : 422,
        plan.code,
        plan.message,
        plan.missing ? { missing: plan.missing } : undefined,
      );
    // A decision names the question it answers.
    const answers = plan.action === "approve" || plan.action === "send_back" ? asked?.ask.id : undefined;
    const shown = await checkUploads(c, show ?? [], true);
    if (!shown.ok) return shown.res;
    const toStage = workflow.find((s) => s.key === plan.to.key)!;
    const decided = plan.action === "approve" || plan.action === "send_back";
    const leftOut = leftOutFor(toStage.type);
    // A duplicate is related in the drop's own write: both land, or neither.
    const eventId = store.uid();
    const also =
      dup && plan.action === "drop"
        ? await reading.duplicateStatements(
            c.env.DB,
            a.workspaceId,
            a,
            { id: row.id, key: itemKey(a.prefix, n) },
            { id: dup.id, key: itemKey(a.prefix, dupN as number) },
            eventId,
          )
        : undefined;
    const ok = await writeWithFiles(c.env.FILES, a.workspaceId, plan.action === "move" ? show : undefined, (pictures) =>
      store.applyTransition(c.env.DB, a.workspaceId, a, row, {
        action: plan.action,
        toStageId: toStage.id,
        note: note ?? (decided && plan.action === "send_back" ? said : undefined),
        url,
        changes: leftOut ? undefined : changes,
        pictures: plan.action === "move" ? pictures : undefined,
        session: a.kind === "agent" && plan.action === "move" ? session : undefined,
        words: decided ? words : undefined,
        // Into an approval, the ask pins what it rests on; its pictures are its own.
        basis:
          plan.action === "move" && toStage.type === "waiting"
            ? store.basisOf(record.events, record.links, !leftOut && !!(changes?.commits || changes?.file_count), url)
            : undefined,
        answers,
        warned: plan.warnings?.map((w) => w.code),
        eventId,
        also,
      }),
    );
    if (!ok) {
      // A picture another request took in between, or someone moved it first.
      const ids = (show ?? []).flatMap((f) => ("upload" in f ? [f.upload] : []));
      if (ids.length && (await store.uploadsOf(c.env.DB, a.workspaceId, a.id, ids)).length < ids.length) return fail(c, 409, "upload_taken", UPLOAD_TAKEN);
      return fail(c, 409, "version_conflict", stale());
    }
    const moved = await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id);
    // What may be wrong with how it was asked: said here, marked on the person's card, never refused.
    return c.json({
      item: (toStage.type === "waiting" || toStage.type === "active") && plan.action === "move" ? await readFirst(c, moved) : moved,
      ...(leftOut ? { changes_left_out: leftOut } : {}),
      ...(plan.warnings ? { warnings: plan.warnings } : {}),
    });
  });

  api.post("/items/:ref/comments", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", PEOPLE_ONLY);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const row = await store.getItemRow(c.env.DB, a.workspaceId, n);
    if (!row) return notFound(c);
    const body = await parseBody(c, commentInput);
    if (!body.ok) return body.res;
    const files = await checkUploads(c, body.data.files ?? []);
    if (!files.ok) return files.res;
    const { body: text } = body.data;
    const problem = wordsProblem(body.data, { cliBehind: cliBehind(c) });
    if (problem) return fail(c, 422, problem.code, problem.message);
    const words = keptWords(body.data);
    const again = await sameComment(c, row.id, text ?? null, { said: words?.said ?? null }, body.data.files ?? []);
    if (again)
      return c.json({
        item: await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id),
        event_id: again,
        already: "Already commented, the same a moment ago. Nothing changed.",
      });
    const added = await writeWithFiles(c.env.FILES, a.workspaceId, body.data.files, (files) =>
      store.addComment(
        c.env.DB,
        a.workspaceId,
        a,
        row.id,
        text ?? null,
        { ...marked(a, words), ...(body.data.session ? { session: body.data.session } : {}) },
        files,
      ),
    );
    if (!added) return fail(c, 409, "upload_taken", UPLOAD_TAKEN);
    return c.json({ item: await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id), event_id: added }, 201);
  });

  api.post("/items/:ref/links", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", PEOPLE_ONLY);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const row = await store.getItemRow(c.env.DB, a.workspaceId, n);
    if (!row) return notFound(c);
    const body = await parseBody(c, linkInput);
    if (!body.ok) return body.res;
    if (body.data.remove) {
      const gone = await store.removeLink(c.env.DB, a.workspaceId, a, row.id, body.data.url);
      const item = await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id);
      if (!gone) {
        const key = `${a.prefix}-${n}`;
        const links = item?.links.map((l) => l.url) ?? [];
        return fail(c, 404, "no_link", links.length ? `${key} has no link ${body.data.url}. Its links: ${links.join(", ")}` : `${key} has no links.`);
      }
      return c.json({ item, link: { ...gone, done: "removed" } });
    }
    // The same address again is the link that's there: said so, and nothing written.
    const added = await store.addLink(c.env.DB, a.workspaceId, a, row.id, body.data.url, body.data.title);
    const item = await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id);
    if (!added) return c.json({ item, already: `${itemKey(a.prefix, n)} already links ${body.data.url}. Nothing changed.` });
    return c.json({ item }, 201);
  });

  // How a record belongs with another (builds on, follow-up of). Agents set it; a duplicate comes with drop.
  api.post("/items/:ref/relations", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", PEOPLE_ONLY);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const row = await store.getItemRow(c.env.DB, a.workspaceId, n);
    if (!row) return notFound(c);
    const body = await parseBody(c, relationInput);
    if (!body.ok) return body.res;
    if (body.data.as === "duplicate-of" && !body.data.remove)
      return fail(
        c,
        400,
        "invalid_input",
        `A duplicate is dropped, not related: trail drop ${itemKey(a.prefix, n)} --duplicate-of ${body.data.to} --note "<why>".`,
      );
    const m = refOf(c, body.data.to);
    if (typeof m !== "number") return m;
    const other = await store.getItemRow(c.env.DB, a.workspaceId, m);
    if (!other) return fail(c, 404, "not_found", `No record ${itemKey(a.prefix, m)} in this workspace.`);
    if (m === n) return fail(c, 400, "invalid_input", "A record can't be related to itself.");
    const [self, to] = [`${a.prefix}-${n}`, `${a.prefix}-${m}`];
    const change = await reading.setRelation(
      c.env.DB,
      a.workspaceId,
      a,
      { id: row.id, key: self },
      { id: other.id, key: to },
      body.data.as,
      !!body.data.remove,
    );
    if (change.done === "none") return fail(c, 404, "no_relation", `${self} and ${to} aren't related.`);
    if (change.done === "other")
      return fail(
        c,
        409,
        "other_relation",
        change.relation
          ? `${change.relation.from} ${relationLabel(change.relation.as, true)} ${change.relation.to}, not ${body.data.as}: remove that one with --as ${change.relation.as} --remove.`
          : `${self} and ${to} were just related by someone else; read them again (trail show ${self}).`,
      );
    return c.json(
      { item: await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id), relation: { ...change.relation, done: change.done } },
      change.done === "added" ? 201 : 200,
    );
  });
}
