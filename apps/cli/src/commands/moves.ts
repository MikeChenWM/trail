// Moving records between stages: agents move them up to an approval, people approve or send back.
import { resolve } from "node:path";
import { type AskWarning, type ItemDetail, type Project, RESULT_SKILL } from "@trail/core";
import { wordsOf } from "../lib/decided.ts";
import { type Ctx, ref } from "../lib/context.ts";
import { usage } from "../lib/errors.ts";
import { pictures } from "../lib/files.ts";
import { print, statLine } from "../lib/format.ts";
import { detectRepo, gitChanges } from "../lib/git.ts";
import { call, sendFiles } from "../lib/http.ts";
import { session } from "../lib/identity.ts";
import { askHints, askLines, decision, handoff, line, nextLines, readFirstLines, theirLanguage, warnedLines } from "../lib/record.ts";

/** `trail move <ref> <stage>`. */
export async function move(ctx: Ctx) {
  const to = ctx.args.slice(2).join(" ").trim();
  if (!to) usage("missing_stage", "Missing stage: trail move <ref> <stage>. See the stages with trail projects.");
  await transition(ctx, { action: "move", to, note: ctx.opt.note, url: ctx.opt.url });
}

/** `trail approve`, `trail send-back` and `trail drop`. */
export async function decide(ctx: Ctx) {
  const cmd = ctx.args[0];
  const action = decision(cmd) ?? "drop";
  const dup = ctx.opt["duplicate-of"];
  if (dup && action !== "drop") usage("duplicate_without_drop", "--duplicate-of goes with trail drop.");
  await transition(ctx, {
    action,
    // Dropped as a duplicate with no note, the server writes "Duplicate of <key>".
    note: ctx.opt.note ?? (action === "send_back" ? ctx.opt.said : undefined),
    url: ctx.opt.url,
    // The other record is checked before anything is dropped, and related to it in the same write.
    ...(dup ? { duplicate_of: dup } : {}),
    ...(action === "drop" ? {} : wordsOf(ctx, { atApproval: true })),
  });
}

export async function transition(ctx: Ctx, body: { action: string; to?: string; note?: string; url?: string; said?: string; duplicate_of?: string }) {
  // Moving work forward carries what changed, so the person at the approval sees it; read first, so a --base
  // git doesn't know is refused before any picture is sent.
  const changes = body.action === "move" ? gitChanges(ctx) : undefined;
  const looks = body.action === "move" ? pictures(ctx) : undefined;
  const show = looks && (await sendFiles(ctx, looks));
  const from = changes && { changes_repo: detectRepo() ?? undefined, changes_asked: ctx.opt.changes || !!ctx.opt.base || undefined };
  const changed = !!(changes?.commits || changes?.file_count);
  const res = await call<{
    item: ItemDetail;
    changes_left_out?: string;
    warnings?: { code: AskWarning; message: string }[];
    already?: string;
  }>(ctx, "POST", `/items/${ref(ctx)}/transition`, {
    ...body,
    show,
    changes,
    ...from,
    session: body.action === "approve" || body.action === "send_back" || body.action === "drop" ? undefined : session(ctx),
  });
  const atApproval = res.item.stage.type === "waiting" && res.item.actions.every((m) => m.said_required);
  const shown = show?.length ? ctx.opt.show!.map((p) => resolve(p)) : [];
  const after = ctx.agent && body.action === "approve" && body.said ? await afterApproval(ctx, res.item) : [];
  // What's handed on at an approval comes in the person's language.
  const theirs = atApproval ? await theirLanguage(ctx) : null;
  // What may be wrong with how it was asked: it went through, the person sees it marked, the agent may ask again.
  const warned = warnedLines(res.warnings);
  // How to put the ask is said beside the handoff; the rest of the text's instructions follow (print).
  const hints = [...warned, ...(atApproval ? askHints(ctx, res.item, shown, theirs) : []), ...after];
  const out = { ...res, ...(atApproval ? { handoff: handoff(ctx, res.item, shown, theirs) } : {}), ...(hints.length ? { hints } : {}) };
  print(ctx, out, () =>
    [
      // A retry of a move that went through says so; the rest is what's true now.
      res.already ? `${res.item.key} · ${res.already}` : `${res.item.key} → ${res.item.stage.name}`,
      line(res.item),
      // Nothing ahead of the base is only where the checkout is: not worth a line either way.
      ...(changed && !res.already && res.changes_left_out
        ? [
            `Left out this checkout's changes (${statLine(changes!)}): ${res.changes_left_out}.${res.changes_left_out.includes("starting") ? "" : " They're this record's work? --changes attaches them."}`,
          ]
        : []),
      ...(changed && !res.already && !res.changes_left_out ? [`Attached what changed: ${statLine(changes!)}`] : []),
      ...warned,
      ...(atApproval
        ? [
            `Made something on the way that's still only on this machine (test output, screenshots)? trail comment ${res.item.key} --attach <file>; the question stands.`,
          ]
        : []),
      ...after,
      ...(atApproval ? [...readFirstLines(res.item), ...askLines(ctx, res.item, shown, theirs)] : nextLines(ctx, res.item)),
    ].join("\n"),
  );
}

/**
 * What an approval an agent handed on leaves it to do. Records approved into Releasing were released and then left
 * there, nobody moving them on to the next approval.
 */
async function afterApproval(ctx: Ctx, i: ItemDetail): Promise<string[]> {
  if (i.stage.type === "done") {
    const kept = i.skills_used.some((s) => s.name !== RESULT_SKILL);
    return kept ? [] : [`Finished. Will this kind of work come again? Offer your person to keep how it was done: trail skill trail-skill --for ${i.key}`];
  }
  if (i.stage.type !== "active") return [];
  const stages =
    (await call<{ projects: Project[] }>(ctx, "GET", "/projects").catch(() => null))?.projects.find((p) => p.slug === i.project.slug)?.stages ?? [];
  const approval = stages.slice(stages.findIndex((s) => s.key === i.stage.key) + 1).find((s) => s.type === "waiting");
  return [
    `It's yours again, in "${i.stage.name}": do that now, then ${approval ? `move it on to "${approval.name}" with what shows it` : "move it on"}. Left here, nobody is on it.`,
  ];
}
