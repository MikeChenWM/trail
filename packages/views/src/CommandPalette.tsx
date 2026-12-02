// ⌘K: jump to a record, a project, a view or a single setting. Only jumps; what people do (capture, approve, send back)
// stays where it already is. Records this device has show at once; the server's matches follow.
import { useEffect, useMemo, useRef, useState } from "react";
import { OPEN_STAGE_TYPES, skillTitle, type Item, type Project, type Skill } from "@trail/core";
import { api } from "./api";
import { language, named, t } from "./i18n";
import { Icon, type IconName } from "./icons";
import { ProjectMark, StageIcon } from "./ui";

export type Jump =
  | { kind: "view"; id: string; label: string; icon: IconName }
  | { kind: "project"; project: Project }
  | { kind: "setting"; id: string; label: string }
  | { kind: "skill"; skill: Skill }
  | { kind: "record"; item: Item };

const RECENT = 6;
const MAX = 40;

/** What the server found it by, when that isn't the title. */
const where = (i: Item) => (i as { match?: string }).match;

const isOpen = (i: Item) => OPEN_STAGE_TYPES.includes(i.stage.type);

/** Lower is better; null means no match. */
function score(i: Item, needle: string, words: string[]): number | null {
  const n = needle.replace(/^#/, "");
  if (i.key.toLowerCase() === n || String(i.number) === n) return 0;
  const title = i.title.toLowerCase();
  if (title.startsWith(needle)) return 1;
  if (words.every((w) => title.includes(w))) return 2;
  if (words.every((w) => title.includes(w) || i.body.toLowerCase().includes(w))) return 3;
  return null;
}

function rank(items: Item[], query: string): Item[] {
  const needle = query.trim().toLowerCase();
  const words = needle.split(/\s+/).filter(Boolean);
  return items
    .map((i) => ({ i, s: score(i, needle, words) }))
    .filter((x): x is { i: Item; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || Number(isOpen(b.i)) - Number(isOpen(a.i)) || b.i.updated_at.localeCompare(a.i.updated_at))
    .map((x) => x.i);
}

export function CommandPalette({
  items,
  projects,
  views,
  settings,
  skills,
  onPick,
  onClose,
}: {
  items: Item[];
  projects: Project[];
  /** Labels are English, from msg(): shown in the person's language, found by either. */
  views: { id: string; label: string; icon: IconName }[];
  /** Single settings; shown only once something is typed. */
  settings: { id: string; label: string; terms: string }[];
  /** Skills, too. */
  skills: Skill[];
  onPick: (j: Jump) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  /** The server's matches for what's typed now; null while it's being asked. */
  const [remote, setRemote] = useState<Item[] | null>([]);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();

  // Older and finished records this device doesn't keep, and what results and notes say: ask the server.
  // One letter is too little to ask for; one Chinese character is a word.
  const asks = q.length > 1 || /[^ -~]/.test(q);
  useEffect(() => {
    setFailed(false);
    setRemote(asks ? null : []);
    if (!asks) return;
    let stale = false;
    const t = setTimeout(() => {
      api.search(q).then(
        (found) => !stale && setRemote(found),
        () => !stale && (setRemote([]), setFailed(true)),
      );
    }, 150);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q, asks]);

  // Matching reads labels in the language on screen.
  const lang = language();
  const { goTo, inSettings, inSkills, records } = useMemo(() => {
    const goTo: Jump[] = [
      ...views.filter((v) => !q || `${v.label} ${t(v.label)}`.toLowerCase().includes(q)).map((v): Jump => ({ kind: "view", ...v })),
      ...projects
        .filter((p) => !q || `${p.name} ${named(p.name)}`.toLowerCase().includes(q) || p.slug.includes(q))
        .map((p): Jump => ({ kind: "project", project: p })),
    ];
    const words = q.split(/\s+/).filter(Boolean);
    const inSettings: Jump[] = !q
      ? []
      : settings
          .filter((s) => words.every((w) => `${s.label} ${t(s.label)} ${s.terms}`.toLowerCase().includes(w)))
          .map((s): Jump => ({ kind: "setting", id: s.id, label: s.label }));
    const inSkills: Jump[] = !q
      ? []
      : skills
          .filter((s) => s.version > 0 && words.every((w) => `${s.name} ${skillTitle(s)} ${s.description}`.toLowerCase().includes(w)))
          .slice(0, MAX)
          .map((skill): Jump => ({ kind: "skill", skill }));
    let found: Item[];
    if (!q)
      found = [...items]
        .filter(isOpen)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .slice(0, RECENT);
    else {
      // The server's copy says where it matched; what it found that isn't in a title or a body comes last.
      const byNumber = new Map([...items, ...(remote ?? [])].map((i) => [i.number, i]));
      const best = rank([...byNumber.values()], q);
      const seen = new Set(best.map((i) => i.number));
      found = [...best, ...(remote ?? []).filter((i) => !seen.has(i.number))].slice(0, MAX);
    }
    return { goTo, inSettings, inSkills, records: found.map((item): Jump => ({ kind: "record", item })) };
  }, [items, remote, projects, views, settings, skills, q, lang]);

  const all = [...goTo, ...inSettings, ...inSkills, ...records];
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function key(e: React.KeyboardEvent) {
    const down = e.key === "ArrowDown" || (e.ctrlKey && e.key === "n");
    const up = e.key === "ArrowUp" || (e.ctrlKey && e.key === "p");
    if (down || up) {
      e.preventDefault();
      setActive((a) => (all.length ? (a + (down ? 1 : -1) + all.length) % all.length : 0));
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const j = all[active];
      if (j) onPick(j);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  }

  const row = (j: Jump, i: number) => (
    <button
      key={
        j.kind === "record"
          ? `r${j.item.number}`
          : j.kind === "project"
            ? `p${j.project.slug}`
            : j.kind === "setting"
              ? `s${j.id}`
              : j.kind === "skill"
                ? `k${j.skill.id}`
                : `v${j.id}`
      }
      data-i={i}
      role="option"
      aria-selected={i === active}
      className={`pal-row${i === active ? " on" : ""}`}
      onMouseMove={() => i !== active && setActive(i)}
      onClick={() => onPick(j)}
    >
      {j.kind === "record" ? (
        <>
          <StageIcon type={j.item.stage.type} />
          <span className="pal-key">{j.item.key}</span>
          <span className="pal-text">
            <span className="pal-title">{j.item.title}</span>
            {where(j.item) && <span className="meta">{where(j.item)}</span>}
          </span>
          <span className="meta">{named(j.item.project.name)}</span>
        </>
      ) : j.kind === "project" ? (
        <>
          <ProjectMark slug={j.project.slug} name={j.project.name} />
          <span className="pal-title">{named(j.project.name)}</span>
        </>
      ) : j.kind === "skill" ? (
        <>
          <Icon name="skill" />
          <span className="pal-title">{skillTitle(j.skill)}</span>
          {j.skill.project && <span className="meta">{named(j.skill.project.name)}</span>}
        </>
      ) : j.kind === "setting" ? (
        <>
          <Icon name="settings" />
          <span className="pal-title">{t(j.label)}</span>
        </>
      ) : (
        <>
          <Icon name={j.icon} />
          <span className="pal-title">{t(j.label)}</span>
        </>
      )}
    </button>
  );

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="dialog palette" role="dialog" aria-label={t("Jump to")} onMouseDown={(e) => e.stopPropagation()}>
        <div className="pal-input">
          <Icon name="search" />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="pal-list"
            placeholder={t("Jump to a record, project, skill or setting")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={key}
          />
          <kbd>esc</kbd>
        </div>
        <div className="pal-list" id="pal-list" role="listbox" ref={listRef}>
          {goTo.length > 0 && <div className="pal-sec">{t("Go to")}</div>}
          {goTo.map((j, i) => row(j, i))}
          {inSettings.length > 0 && <div className="pal-sec">{t("Settings")}</div>}
          {inSettings.map((j, i) => row(j, goTo.length + i))}
          {inSkills.length > 0 && <div className="pal-sec">{t("Skills")}</div>}
          {inSkills.map((j, i) => row(j, goTo.length + inSettings.length + i))}
          {records.length > 0 && <div className="pal-sec">{q ? t("Records") : t("Recent")}</div>}
          {records.map((j, i) => row(j, goTo.length + inSettings.length + inSkills.length + i))}
          {remote === null ? (
            <div className="pal-none" role="status">
              {t("Searching…")}
            </div>
          ) : failed ? (
            <div className="pal-none" role="status">
              {t("Can't search right now.")}
            </div>
          ) : (
            q && !all.length && <div className="pal-none">{asks ? t("No matches") : t("Keep typing")}</div>
          )}
        </div>
      </div>
    </div>
  );
}
