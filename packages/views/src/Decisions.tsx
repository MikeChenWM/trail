// What a decision was decided from, opened from its line in a record's activity: the question it answered,
// the result's version, the pictures, the commits and links it saw, and what came after the question.
import type { DecisionTrace, ResultFile } from "@trail/core";
import { plural, rich, t } from "./i18n";
import { Files } from "./Result";
import { ExternalLink, linkIcon, linkLabel, Linked, Time } from "./ui";
import { Icon } from "./icons";

const COMMITS_SHOWN = 5;

/** Where a decision opens on its record's page: `#d-` and the start of its event's id. */
export const decisionAnchor = (id: string) => `d-${id.slice(0, 8)}`;

export function DecisionBasis({
  d,
  n,
  meId,
  onRead,
  onOpen,
}: {
  d: DecisionTrace;
  n: number;
  meId: string | undefined;
  onRead: (rev: number) => void;
  onOpen: (files: ResultFile[], f: ResultFile) => void;
}) {
  const a = d.ask;
  const log = a?.changes?.log ?? [];
  return (
    <div className="note-card basis">
      {a ? (
        <>
          <div className="note-label">{rich("Asked by {agent} {time}", { agent: a.by.name, time: <Time iso={a.at} /> })}</div>
          {a.note && (
            <div className="basis-note">
              <Linked text={a.note} />
            </div>
          )}
          <div className="basis-on">
            {a.result ? (
              <button className="chip" onClick={() => onRead(a.result!.rev)}>
                <Icon name="doc" size={12} />
                {t("Result, version {rev}", { rev: a.result.rev })}
              </button>
            ) : (
              <span className="meta">{t("No result")}</span>
            )}
            {a.changes && (
              <span className="chip" data-tip={`${a.changes.branch} → ${a.changes.base}`}>
                <Icon name="branch" size={12} />
                {plural(a.changes.commits, { one: "{n} commit", other: "{n} commits" })}
              </span>
            )}
            {a.links.map((l) => (
              <ExternalLink key={l.url} className="chip" url={l.url}>
                <Icon name={linkIcon(l.url)} size={12} />
                {l.title ?? linkLabel(l.url)}
              </ExternalLink>
            ))}
          </div>
          <Files n={n} meId={meId} files={a.pictures} onOpen={(f) => onOpen(a.pictures, f)} />
          {log.length > 0 && (
            <ul className="basis-commits" aria-label={t("Commits")}>
              {log.slice(0, COMMITS_SHOWN).map((c) => (
                <li key={c.sha} data-tip={c.subject}>
                  <span className="sha">{c.sha}</span>
                  <span className="subject">{c.subject}</span>
                </li>
              ))}
            </ul>
          )}
          {!a.kept && <div className="meta">{t("Asked before Trail kept this; read from the order of events")}</div>}
        </>
      ) : (
        <div className="meta">{t("No question was asked at this approval")}</div>
      )}
      {d.after && (
        <div className="basis-after">{d.after.results.length ? t("A newer result came after the question") : t("New files came after the question")}</div>
      )}
    </div>
  );
}
