// What work produced: one record's result, and results and decisions across records.
import {
  type Decision,
  decisionLabel,
  type ItemDetail,
  MAX_FILES,
  MAX_RESULT,
  outlineOf,
  pickPart,
  recordName,
  type ResultEntry,
  type ResultPart,
  type ResultText,
} from "@trail/core";
import { type Ctx, ref, sinceParam } from "../lib/context.ts";
import { usage } from "../lib/errors.ts";
import { attachment, textArg } from "../lib/files.ts";
import { ago, fileSize, localTime, onlyHereLines, type OtherLanguage, pad, print, thousands, withFiles, zoneOf } from "../lib/format.ts";
import { call, sendFiles } from "../lib/http.ts";
import { nextLines } from "../lib/record.ts";

/** `trail result`: send what the work produced, or read it (whole, by outline, or a part). */
export async function result(ctx: Ctx) {
  if (ctx.opt.save) usage("save_with_show", `One way saves a record's result and files: trail show ${ctx.args[1] ?? "<ref>"} --save <folder>`);
  if (!ctx.opt.file) {
    const { key, result } = await call<{ key: string; result: ResultText }>(
      ctx,
      "GET",
      `/items/${ref(ctx)}/result${ctx.opt.rev ? `?rev=${encodeURIComponent(ctx.opt.rev)}` : ""}`,
    );
    if (ctx.opt.outline || ctx.opt.part) return resultParts(ctx, key, result);
    const aside = result.files?.length
      ? [`Files: ${result.files.map(fileSize).join(", ")}. A text one: trail file ${key} <name>; all of them: trail show ${key} --save <folder>.`]
      : [];
    print(ctx, { key, result }, () => result.body, aside);
    return;
  }
  const text = textArg(ctx, undefined, "")!.trim();
  if (!text) usage("empty_result", "The result is empty.");
  if (text.includes("\0") || /^\s*(<!doctype|<html|%PDF)/i.test(text))
    usage(
      "not_markdown",
      "A result is Markdown text. For anything else, write its conclusion as the result; an HTML page, images, video, PDF, CSV and text go along with --attach <file>, anything else with --url <where it is>.",
    );
  if (text.length > MAX_RESULT)
    usage(
      "too_long",
      `A result holds ${MAX_RESULT} characters and this has ${text.length}. Send the conclusion, and the rest as a page with --attach page.html.`,
    );
  const attached = (ctx.opt.attach ?? []).map(attachment);
  if (attached.length > MAX_FILES) usage("too_many_files", `A result takes ${MAX_FILES} files.`);
  const files = await sendFiles(ctx, attached);
  const res = await call<{ item: ItemDetail; other_language?: OtherLanguage; already?: string }>(ctx, "POST", `/items/${ref(ctx)}/result`, {
    body: text,
    url: ctx.opt.url,
    ...(files.length ? { files } : {}),
  });
  const hints = [...(res.other_language ? [res.other_language.message] : []), ...onlyHereLines(text, res.item.key)];
  print(ctx, hints.length ? { ...res, hints } : res, () =>
    [
      res.already
        ? `${res.item.key}: ${res.already}`
        : res.item.result!.rev === 1
          ? `Sent the result of ${recordName(res.item)}${withFiles(files.length)}.`
          : `Replaced the result of ${recordName(res.item)} (version ${res.item.result!.rev})${withFiles(files.length)}.`,
      ...hints,
      ...nextLines(ctx, res.item),
    ].join("\n"),
  );
}

/** `trail results`: what earlier work found, each record's newest result with its conclusion in a line. */
export async function results(ctx: Ctx) {
  const q = new URLSearchParams();
  sinceParam(ctx, q);
  if (ctx.opt.project) q.set("project", ctx.opt.project);
  if (ctx.opt.kind) q.set("kind", ctx.opt.kind);
  if (ctx.args.length > 1) usage("words_in_results", `trail results lists the newest; to find work by its words: trail search ${ctx.args.slice(1).join(" ")}`);
  if (ctx.opt.limit) q.set("limit", ctx.opt.limit);
  const res = await call<{ results: ResultEntry[]; has_more: boolean }>(ctx, "GET", `/results${q.size ? `?${q}` : ""}`);
  print(ctx, res, () => {
    if (!res.results.length) return "No results.";
    const lines = res.results.map((r) => {
      const facts = [
        r.project.slug,
        r.stage.name,
        ...(r.rev > 1 ? [`version ${r.rev}`] : []),
        ago(r.at),
        `${thousands(r.length)} characters`,
        ...(r.files.length ? [`files: ${r.files.map((f) => f.name).join(", ")}`] : []),
      ];
      return `${pad(r.key, 6)} ${r.title}  · ${facts.join(" · ")}\n${" ".repeat(7)}${r.line}`;
    });
    const more = res.has_more ? [`More than ${res.results.length}: narrow it with --project, --kind, --since, or --limit (up to 100).`] : [];
    return [...lines, ...more, "", "All of one: trail result <key> (a long one: --outline). How records belong together: trail show <key>"].join("\n");
  });
}

/** `trail decisions`: what people decided and said, across records, newest first. */
export async function decisions(ctx: Ctx) {
  const q = new URLSearchParams();
  sinceParam(ctx, q);
  if (ctx.opt.project) q.set("project", ctx.opt.project);
  if (ctx.opt.limit) q.set("limit", ctx.opt.limit);
  const res = await call<{ since: string; decisions: Decision[]; has_more: boolean }>(ctx, "GET", `/decisions${q.size ? `?${q}` : ""}`);
  const when = (iso: string) => localTime(iso, zoneOf(ctx));
  print(ctx, res, () => {
    if (!res.decisions.length) return `Nobody decided anything since ${when(res.since)}.${ctx.opt.since ? "" : " Further back: --since 30d"}`;
    const lines = res.decisions.map((d) => decisionLines(when, d).join("\n"));
    return [
      `What people decided and said since ${when(res.since)}, newest first:`,
      ...lines,
      ...(res.has_more ? [`More than ${res.decisions.length}: --since, --project or --limit (up to 100).`] : []),
      ...(res.decisions.some((d) => d.record)
        ? ["What one was decided from (the question, the result's version, pictures, commits): trail decisions <key>"]
        : []),
    ].join("\n");
  });
}

const one = (s: string) => s.replace(/\s+/g, " ").trim();
const INDENT = " ".repeat(18);

/**
 * A decision as lists print it: what was decided, in the agent's summary when there is one, then the evidence
 * under it, the question it asked and the person's words (decided.ts).
 */
export function decisionLines(when: (iso: string) => string, d: Decision): string[] {
  const what = d.record
    ? `${pad(d.record.key, 6)} ${decisionLabel(d.kind)}`
    : d.skill
      ? `skill ${d.skill}: ${decisionLabel(d.kind)}`
      : `${decisionLabel(d.kind)}${d.about ? ` ${d.about}` : ""}${d.project && d.kind !== "project_added" ? ` (${d.project.name})` : ""}`;
  const on = d.record ? ` · ${d.record.title} (now ${d.record.stage.name})` : "";
  const who = `${d.person.name}${d.via ? ` via ${d.via}` : ""}`;
  if (!d.summary) return [`${when(d.at)}  ${what}${d.words ? ` "${one(d.words)}"` : ""}  · ${who}${on}`];
  return [
    `${when(d.at)}  ${what}: ${one(d.summary)} (${d.via ?? "their agent"}'s summary)  · ${who}${on}`,
    ...(d.asked ? [`${INDENT}${d.via ?? "Their agent"} asked: "${one(d.asked)}"`] : []),
    `${INDENT}${d.person.name} said: "${one(d.words ?? "")}"`,
  ];
}

/** `trail result <ref> --outline | --part`: a long result one part at a time. */
function resultParts(ctx: Ctx, key: string, result: ResultText) {
  const parts = outlineOf(result.body);
  const { body: _, ...about } = result;
  if (ctx.opt.part) {
    const picked = pickPart(parts, ctx.opt.part);
    if (typeof picked === "string") usage("unknown_part", `${picked} The parts: trail result ${key} --outline`);
    const text = result.body.slice(picked.start, picked.end).trimEnd();
    const next = parts.find((p) => p.start >= picked.end);
    // Numbered as the outline numbers them, from 0 when text comes before the first heading.
    const span = parts.length > 1 ? ` (parts ${parts[0]!.n} to ${parts.at(-1)!.n})` : "";
    print(ctx, { result: about, part: { ...picked, text } }, () => text, [
      `Part ${picked.n}${span}, ${thousands(picked.chars)} characters.${next ? ` Next: trail result ${key} --part ${next.n}` : ""}`,
    ]);
    return;
  }
  const top = Math.min(...parts.filter((p) => p.level).map((p) => p.level));
  const label = (p: ResultPart) => (p.n === 0 ? "(before the first heading)" : `${"  ".repeat(Math.max(0, p.level - top))}${p.heading}`);
  print(ctx, { result: about, length: result.body.length, outline: parts }, () =>
    [
      `${key}'s result${result.rev > 1 ? `, version ${result.rev}` : ""}: ${thousands(result.body.length)} characters. One part: trail result ${key} --part <n|heading>`,
      ...parts.map((p) => `${String(p.n).padStart(4)}  ${thousands(p.chars).padStart(7)}  ${label(p)}`),
    ].join("\n"),
  );
}
