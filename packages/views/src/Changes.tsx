// What an agent changed, as a person sees it before signing off: branch → base, how much, and where.
// Tests, docs and generated files are told apart, so the work stands out from the noise.
import { useState, type CSSProperties } from "react";
import { CHANGE_KIND_LABEL, changeKind, changesByKind, type Changes } from "@trail/core";
import { named, plural, rich, t } from "./i18n";
import { Icon } from "./icons";
import { DiffStat, Time } from "./ui";

const FOLDED = 8;
const COMMITS_FOLDED = 3;

export function ChangesCard({ c, by }: { c: Changes; by?: string }) {
  const [all, setAll] = useState(false);
  const kinds = changesByKind(c.files);
  const total = kinds.reduce((n, k) => n + k.added + k.removed, 0) || 1;
  const shown = all ? c.files : c.files.slice(0, FOLDED);
  const unlisted = c.file_count - c.files.length;
  const log = c.log ?? [];
  const commits = all ? log : log.slice(0, COMMITS_FOLDED);
  const folds = c.files.length > FOLDED || log.length > COMMITS_FOLDED;
  // Only where the checkout was: nothing was ahead of its base.
  const empty = !c.commits && !c.file_count;
  return (
    <section className="card changes" aria-label={t("What changed")}>
      <header className="changes-head">
        <Icon name="branch" size={14} />
        <span className="changes-branch" data-tip={empty ? c.branch : `${c.branch} → ${c.base}`}>
          <b>{c.branch}</b>
          {!empty && (
            <>
              <span className="meta"> → </span>
              {c.base}
            </>
          )}
        </span>
        <div className="grow" />
        {!empty && (
          <>
            <span className="meta">
              {c.commits > 0 && `${plural(c.commits, { one: "{n} commit", other: "{n} commits" })} · `}
              {plural(c.file_count, { one: "{n} file", other: "{n} files" })}
            </span>
            <DiffStat added={c.added} removed={c.removed} />
          </>
        )}
      </header>
      {commits.length > 0 && (
        <ul className="changes-commits" aria-label={t("Commits")}>
          {commits.map((k) => (
            <li key={k.sha} data-tip={k.subject}>
              <span className="sha">{k.sha}</span>
              <span className="subject">{k.subject}</span>
            </li>
          ))}
        </ul>
      )}
      {kinds.length > 1 && (
        <div className="changes-kinds">
          <div className="kind-bar" aria-hidden>
            {kinds.map((k) => (
              <span key={k.kind} className={`k-${k.kind}`} style={{ "--grow": Math.max(k.added + k.removed, total / 80) } as CSSProperties} />
            ))}
          </div>
          <div className="kind-legend">
            {kinds.map((k) => (
              <span key={k.kind}>
                <i className={`k-${k.kind}`} />
                {named(CHANGE_KIND_LABEL[k.kind])}
                <span className="meta">{k.files}</span>
                <DiffStat added={k.added} removed={k.removed} />
              </span>
            ))}
          </div>
        </div>
      )}
      {shown.length > 0 && (
        <ul className="changes-files">
          {shown.map((f) => {
            const kind = changeKind(f.path);
            const cut = f.path.lastIndexOf("/") + 1;
            return (
              <li key={f.path} className={kind === "generated" ? "faded" : undefined} data-tip={f.path}>
                <span className="path">
                  <span className="dir">{f.path.slice(0, cut)}</span>
                  <span className="name">{f.path.slice(cut)}</span>
                </span>
                {kind !== "code" && <span className="tag">{named(CHANGE_KIND_LABEL[kind])}</span>}
                {f.binary ? <span className="meta">{t("binary")}</span> : <DiffStat added={f.added} removed={f.removed} />}
              </li>
            );
          })}
        </ul>
      )}
      <footer className="changes-foot">
        {folds && (
          <button className="btn sm ghost" onClick={() => setAll(!all)}>
            {all
              ? t("Show fewer")
              : c.files.length > FOLDED
                ? t("Show all {n} files", { n: c.files.length })
                : c.commits > log.length
                  ? t("Show {shown} of {n} commits", { shown: log.length, n: c.commits })
                  : t("Show all {n} commits", { n: log.length })}
          </button>
        )}
        <div className="grow" />
        <span className="meta">
          {unlisted > 0 ? `${t("{n} more not listed", { n: unlisted })} · ` : ""}
          {c.head ? `${t("at {sha}", { sha: c.head })} · ` : ""}
          {by ? rich("{who}, {when}", { who: by, when: <Time iso={c.at} /> }) : <Time iso={c.at} />}
        </span>
      </footer>
    </section>
  );
}
