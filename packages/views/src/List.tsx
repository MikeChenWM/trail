// The records as a list or a board: how they group, the bar over them, and the tags a row carries.
import { useState, type ReactNode } from "react";
import {
  STAGE_TYPES,
  STAGE_TYPE_LABEL,
  type Piece,
  type GoneQuiet,
  type AskWarning,
  type Item,
  type Principal,
  type Project,
  type StageType,
} from "@trail/core";
import { Icon, type IconName } from "./icons";
import { serverAddress } from "./Settings";
import type { ViewId } from "./place";
import { named, t } from "./i18n";
import {
  Avatar,
  ChangesChip,
  Empty,
  KindChip,
  LinkChip,
  PriorityIcon,
  ProjectMark,
  ResultChip,
  StageIcon,
  Time,
  exact,
  linkIcon,
  Segmented,
  kindName,
} from "./ui";

export const VIEW_ICON: Record<string, IconName> = { "needs-you": "inbox", open: "issues", finished: "done", agents: "agent", skills: "skill" };

export interface Group {
  id: string;
  label: string;
  type: StageType;
  project?: { slug: string; name: string };
  /** A piece of work's approvals, together: the record they follow up, and how all of it stands. */
  piece?: Piece;
  rows: Item[];
}

/** People look at approvals first, then work in flight, then the backlog, then what's finished. */
const LIST_TYPE_ORDER: StageType[] = ["waiting", "active", "todo", "done", "dropped"];

export function groupsFor(items: Item[], project: Project | undefined, layout: "list" | "board", types: readonly StageType[]): Group[] {
  if (project) {
    const stages = project.stages.filter((s) => types.includes(s.type));
    // The board follows the workflow left to right; the list puts approvals on top.
    const ordered =
      layout === "board" ? stages : [...stages].sort((a, b) => LIST_TYPE_ORDER.indexOf(a.type) - LIST_TYPE_ORDER.indexOf(b.type) || a.position - b.position);
    return ordered.map((s) => ({ id: s.key, label: named(s.name), type: s.type, rows: items.filter((i) => i.stage.key === s.key) }));
  }
  const order = layout === "board" ? STAGE_TYPES : LIST_TYPE_ORDER;
  return order
    .filter((t) => types.includes(t))
    .map((t) => ({ id: t, label: named(STAGE_TYPE_LABEL[t]), type: t, rows: items.filter((i) => i.stage.type === t) }));
}

/** Kinds to filter by: only those with records here, in the project's order (else by first seen), so a
 * tab never leads to an empty view. One kind or none: nothing to filter. */
export function kindTabsFor(inView: Item[], project: Project | undefined): [string, string][] {
  const present = new Map<string, string>();
  for (const i of inView) if (!present.has(i.kind)) present.set(i.kind, named(kindName(i.kind, i.kind_name)));
  const order = project?.kinds?.map((k) => k.key) ?? [];
  return [...present].sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
}

/** Who acted last: the person, when their agent handed on their decision. */
export const lastActor = (i: Item): Principal => {
  const l = i.last;
  if (l?.said && l.actor.kind === "agent" && l.actor.owner) return { id: l.actor.owner.id, name: l.actor.owner.name, kind: "human", client: null, owner: null };
  return l?.actor ?? i.created_by;
};
/** The link a row shows: with a result to read, only a pull request, so the title keeps its room. */
export const rowLink = (i: Item): string | null => (i.link && (!i.has_result || linkIcon(i.link) === "pr") ? i.link : null);
export const lastAt = (i: Item): string => i.last?.at ?? i.updated_at;
/** The link a record opens by, in any browser. */
export const linkTo = (key: string) => `${serverAddress()}/r/${key}`;

/** In progress, and its agent has said nothing for a while: someone may need to pick it up. */
export function GoneQuietTag({ q }: { q: GoneQuiet | null | undefined }) {
  if (!q) return null;
  const hours = Math.floor((Date.now() - Date.parse(q.since)) / 3600_000);
  const tip = [
    t("Nothing from {agent} since {time}", { agent: q.agent.name, time: exact(q.since) }),
    ...(q.agent_seen && q.agent_seen > q.since ? [t("{agent} last active elsewhere {time}", { agent: q.agent.name, time: exact(q.agent_seen) })] : []),
  ].join(" · ");
  return (
    <span className="tag" data-tip={tip}>
      {hours < 24 ? t("Quiet {n}h", { n: Math.max(1, hours) }) : t("Quiet {n}d", { n: Math.floor(hours / 24) })}
    </span>
  );
}

/** At an approval, what may be wrong with how the agent asked: said small, beside the record; the person decides anyway. */
export function AskWarned({ item }: { item: Item }) {
  if (item.stage.type !== "waiting" || !item.last?.warned?.length) return null;
  const said: Record<AskWarning, [string, string]> = {
    note_unclear: [t("No clear question"), t("The agent's note doesn't seem to ask you anything")],
    note_language: [t("Not in your language"), t("The agent's note isn't in the language you work in")],
    nothing_to_read: [t("Only the note"), t("No result, changes, link or pictures came with it")],
  };
  return (
    <>
      {item.last.warned.map((w) => (
        <span key={w} className="tag" data-tip={said[w][1]}>
          {said[w][0]}
        </span>
      ))}
    </>
  );
}

function Row({ item, sel, showProject, onOpen }: { item: Item; sel: boolean; showProject: boolean; onOpen: () => void }) {
  return (
    <button className={`row${sel ? " sel" : ""}`} onClick={onOpen} data-n={item.number}>
      <PriorityIcon p={item.priority} />
      <span className="id">{item.key}</span>
      <StageIcon type={item.stage.type} />
      <span className="t">{item.title}</span>
      <GoneQuietTag q={item.quiet} />
      {item.has_result && <ResultChip />}
      {rowLink(item) && <LinkChip url={rowLink(item)!} />}
      {item.changes && <ChangesChip c={item.changes} />}
      {showProject && (
        <span className="chip project">
          <ProjectMark slug={item.project.slug} name={item.project.name} small />
          {named(item.project.name)}
        </span>
      )}
      <KindChip kind={item.kind} name={item.kind_name} />
      <Avatar p={lastActor(item)} />
      <Time className="meta when" iso={lastAt(item)} as="ago" />
    </button>
  );
}

export function ListView({ groups, sel, showProject, onOpen }: { groups: Group[]; sel: number | null; showProject: boolean; onOpen: (n: number) => void }) {
  const shown = groups.filter((g) => g.rows.length);
  if (!shown.length) return <NoRecords />;
  return (
    <div className="scroll">
      {shown.map((g) => (
        <section key={g.id}>
          <header className="gh">
            <StageIcon type={g.type} />
            <span>{g.label}</span>
            <span className="n">{g.rows.length}</span>
            {g.type === "waiting" && g.id !== g.type && <span className="tag">{t("Approval")}</span>}
          </header>
          {g.rows.map((i) => (
            <Row key={i.number} item={i} sel={sel === i.number} showProject={showProject} onOpen={() => onOpen(i.number)} />
          ))}
        </section>
      ))}
    </div>
  );
}

/** The bar over a list: the menu on a phone, where this is, its kinds as tabs, what's going on (children), and list or board. */
export function ListBar({
  approvals,
  view,
  title,
  project,
  tabs,
  kind,
  onKind,
  layout,
  onLayout,
  onMenu,
  fresh,
  children,
}: {
  approvals: number;
  /** Something waiting is new since the person last looked: the count keeps the accent. */
  fresh: boolean;
  view: ViewId;
  title: string;
  project: Project | null | undefined;
  tabs: [string, string][];
  kind: string;
  onKind: (kind: string) => void;
  /** Null where there's no choosing it. */
  layout: "list" | "board" | null;
  onLayout: (layout: "list" | "board") => void;
  onMenu: () => void;
  children?: ReactNode;
}) {
  return (
    <header className="bar">
      <button className="ib narrow-only menu-button" aria-label={approvals ? t("Menu, {n} waiting on you", { n: approvals }) : t("Menu")} onClick={onMenu}>
        <Icon name="list" />
        {approvals > 0 && <span className={fresh ? "badge" : "badge seen"}>{approvals}</span>}
      </button>
      <h1 className="bar-title">
        {project ? <ProjectMark slug={project.slug} name={project.name} /> : <Icon name={VIEW_ICON[view] ?? "issues"} />}
        {title}
      </h1>
      {tabs.length > 1 && (
        <div className="tabs" role="group" aria-label={t("Kind")}>
          <button className={`tab${kind === "all" ? " on" : ""}`} onClick={() => onKind("all")}>
            {t("All")}
          </button>
          {tabs.map(([k, name]) => (
            <button key={k} className={`tab${kind === k ? " on" : ""}`} onClick={() => onKind(k)}>
              {name}
            </button>
          ))}
        </div>
      )}
      <div className="grow" />
      {children}
      {layout && (
        <Segmented
          label={t("Layout")}
          value={layout}
          onChange={onLayout}
          options={[
            { value: "list", label: t("List"), icon: "list", keys: "B" },
            { value: "board", label: t("Board"), icon: "board", keys: "B" },
          ]}
        />
      )}
    </header>
  );
}

export function BoardView({ groups, sel, onOpen }: { groups: Group[]; sel: number | null; onOpen: (n: number) => void }) {
  const [showDropped, setShowDropped] = useState(false);
  // "Won't do" folds away at the end unless it is all there is.
  const fold = groups.some((g) => g.type !== "dropped");
  const shown = fold && !showDropped ? groups.filter((g) => g.type !== "dropped") : groups;
  const folded = fold && !showDropped ? groups.filter((g) => g.type === "dropped") : [];
  return (
    <div className="board">
      {shown.map((g) => (
        <section className={`col${g.type === "waiting" ? " approval" : ""}`} key={g.id}>
          <header className="col-head">
            <StageIcon type={g.type} />
            <span className="col-name" data-tip={g.label}>
              {g.label}
            </span>
            <span className="meta">{g.rows.length}</span>
            {g.type === "waiting" && g.id !== g.type && <span className="tag">{t("Approval")}</span>}
          </header>
          {g.rows.map((i) => (
            <button
              key={i.number}
              data-n={i.number}
              className={`bcard${sel === i.number ? " sel" : ""}${g.type === "done" || g.type === "dropped" ? " done" : ""}`}
              onClick={() => onOpen(i.number)}
            >
              <span className="bcard-top">
                <span className="meta">{i.key}</span>
                <Avatar p={lastActor(i)} size={16} />
              </span>
              <span className="bcard-title">{i.title}</span>
              <span className="bcard-meta">
                <PriorityIcon p={i.priority} />
                <KindChip kind={i.kind} name={i.kind_name} small />
                <GoneQuietTag q={i.quiet} />
                {i.link && <LinkChip url={i.link} small />}
                {i.changes && <ChangesChip c={i.changes} small />}
              </span>
            </button>
          ))}
        </section>
      ))}
      {folded.length > 0 && (
        <div className="hidden-cols">
          <span className="hidden-label">{t("Hidden")}</span>
          {folded.map((g) => (
            <button key={g.id} className="hidden-col" onClick={() => setShowDropped(true)}>
              <StageIcon type={g.type} />
              {g.label}
              <span className="meta">{g.rows.length}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What stands in a list's place until it's known: never that there's nothing. */
export function Wait({ why }: { why: string | null }) {
  return why ? <Empty title={t("Can't load this right now.")} hint={why} /> : <p className="hint end-note">{t("Loading…")}</p>;
}

export function NoRecords() {
  return <Empty title={t("Nothing here.")} />;
}
