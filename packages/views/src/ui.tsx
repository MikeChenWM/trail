// Shared pieces every page builds from. Pages never style their own controls: add it here first.
import { Component, createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  LANGUAGES,
  MENU_LANGUAGES,
  PROJECT_DRAWINGS,
  STAGE_TYPE_LABEL,
  canonicalClient,
  clientLabel,
  hash,
  isWebAddress,
  projectColor,
  type Kind,
  type ChangeStat,
  type DiffLine,
  type Principal,
  type Priority,
  type LanguageTag,
  type Project,
  type StageType,
} from "@trail/core";
import { Icon, type IconName } from "./icons";
import { LOGOS } from "./logos";
import { splitLinks } from "./text";
import { language, msg, named, plural, t } from "./i18n";
import MARK from "./mark.json";

export function StageIcon({ type, size = 14 }: { type: StageType; size?: number }) {
  const c = `var(--st-${type})`;
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" className="status-icon" role="img" aria-label={named(STAGE_TYPE_LABEL[type])}>
      {(type === "todo" || type === "active" || type === "waiting") && <circle cx="7" cy="7" r="5.75" fill="none" stroke={c} strokeWidth="1.5" />}
      {type === "active" && <path d="M7 3.5A3.5 3.5 0 0 1 7 10.5Z" fill={c} />}
      {type === "waiting" && <path d="M7 7V3.5A3.5 3.5 0 1 1 3.5 7Z" fill={c} />}
      {type === "done" && (
        <>
          <circle cx="7" cy="7" r="6.5" fill={c} />
          <path d="M4.4 7.2 6.2 9 9.7 5.3" fill="none" stroke="var(--bg)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {type === "dropped" && (
        <>
          <circle cx="7" cy="7" r="6.5" fill={c} />
          <path d="M5 5 9 9M9 5 5 9" stroke="var(--bg)" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

/** Shown with t(). */
export const PRIORITY_LABEL: Record<Priority, string> = { P0: msg("Urgent"), P1: msg("High"), P2: msg("Medium"), P3: msg("Low") };

export function PriorityIcon({ p }: { p: Priority }) {
  if (p === "P0")
    return (
      <svg width="14" height="14" viewBox="0 0 14 14" className="prio" role="img" aria-label={t("Urgent")}>
        <rect x="0.5" y="0.5" width="13" height="13" rx="3.5" fill="#e5603b" />
        <path d="M7 3.6v4.2" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="7" cy="10.1" r="0.95" fill="#fff" />
      </svg>
    );
  const bars = { P1: 3, P2: 2, P3: 1 }[p];
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" className="prio" role="img" aria-label={t(PRIORITY_LABEL[p])}>
      {[0, 1, 2].map((i) => (
        <rect key={i} x={2 + i * 4} y={9 - i * 3} width="2.6" height={3 + i * 3} rx="0.7" fill={i < bars ? "var(--fg-2)" : "var(--line-2)"} />
      ))}
    </svg>
  );
}

const PEOPLE_COLORS = ["#8a6bd1", "#0e8fa8", "#c2622d", "#2f9e6b", "#b4489e", "#4a5bd8"];

export type AvatarFor = Pick<Principal, "name" | "kind" | "client"> & { id?: string; owner?: Principal["owner"] };

/** Trail's own mark: three stones stacked as a T. The last one, in the accent, is the person's answer. Small sizes get the pixel-aligned drawing. */
export function TrailMark({ size = 36 }: { size?: number }) {
  return (
    <svg className="trail-mark" width={size} height={size} viewBox={MARK.viewBox} aria-hidden="true">
      {(size <= 20 ? MARK.small : MARK.stones).map((d, i) => (
        <path key={i} d={d} className={i === 2 ? "answer" : undefined} />
      ))}
    </svg>
  );
}

const box = (viewBox: string) => {
  const [x, y, width, height] = viewBox.split(" ").map(Number);
  return { x, y, width, height };
};

/** A client's own mark (Claude Code, Codex, …), in its colors for light or dark; nothing if Trail doesn't know it. */
export function ClientLogo({ client, size = 16 }: { client: string; size?: number }) {
  const uid = useId();
  const logo = LOGOS[client];
  if (!logo) return null;
  return (
    <svg className="logo" width={size} height={size} viewBox={logo.viewBox} aria-hidden="true">
      {logo.image ? (
        <>
          {logo.round !== undefined && (
            <clipPath id={uid}>
              <rect {...box(logo.viewBox)} rx={logo.round} />
            </clipPath>
          )}
          <image href={logo.image} width="100%" height="100%" clipPath={logo.round !== undefined ? `url(#${uid})` : undefined} />
        </>
      ) : (
        logo.paths?.map((p, i) => {
          const fill = p.fill ?? logo.fill ?? { light: "currentColor", dark: "currentColor" };
          const g = p.gradient;
          const gid = `${uid}-${i}`;
          return (
            <g key={i}>
              {g && (
                <defs>
                  <linearGradient id={gid} gradientUnits="userSpaceOnUse" x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2}>
                    {g.stops.map((s) => (
                      <stop key={s.offset} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
                    ))}
                  </linearGradient>
                </defs>
              )}
              <path
                d={p.d}
                fillRule={p.fillRule}
                className={g ? undefined : "lf"}
                fill={g ? `url(#${gid})` : undefined}
                style={g ? undefined : ({ "--l": fill.light, "--d": fill.dark } as CSSProperties)}
              />
            </g>
          );
        })
      )}
    </svg>
  );
}

/** How projects and people look, by slug and id: kept in one place so records don't each carry it. */
export interface Looks {
  projects: Pick<Project, "slug" | "icon" | "color">[];
  people: Pick<Principal, "id" | "avatar">[];
}
const LooksContext = createContext<Looks>({ projects: [], people: [] });
export const LooksProvider = LooksContext.Provider;

/** People are round with their picture, or their initial; agents are square tiles with their client's logo. */
export function Avatar({ p, size = 18, off = false }: { p: AvatarFor; size?: 16 | 18 | 24 | 32; off?: boolean }) {
  const { people } = useContext(LooksContext);
  // The picture that wouldn't load (offline, or gone): the initial stands in.
  const [gone, setGone] = useState<string | null>(null);
  const picture = p.kind === "human" && "id" in p ? people.find((x) => x.id === p.id)?.avatar : null;
  const client = p.kind === "agent" && p.client ? canonicalClient(p.client) : null;
  const logo = client && LOGOS[client] ? client : null;
  const cls = `av${size === 18 ? "" : ` s${size}`}${p.kind === "agent" ? " agent" : ""}${logo ? " tile" : ""}${off ? " off" : ""}`;
  const color = p.kind === "agent" ? undefined : PEOPLE_COLORS[hash(p.name) % PEOPLE_COLORS.length];
  const title = p.owner ? t("{agent} · for {person}", { agent: p.name, person: p.owner.name }) : p.client ? `${p.name} (${clientLabel(p.client)})` : p.name;
  return (
    <span className={cls} style={color ? ({ "--c": color } as CSSProperties) : undefined} data-tip={title}>
      {logo ? (
        <ClientLogo client={logo} size={Math.round(size * 0.7)} />
      ) : picture && picture !== gone ? (
        <img src={picture} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setGone(picture)} />
      ) : (
        p.name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

/** A project's mark: its icon, or its first letter, in its color. */
export function ProjectMark({ slug, name, small = false }: { slug: string; name: string; small?: boolean }) {
  const look = useContext(LooksContext).projects.find((p) => p.slug === slug);
  // An icon a newer server has and this app doesn't know yet shows as the letter.
  const drawing = look?.icon ? PROJECT_DRAWINGS[look.icon] : undefined;
  const size = small ? 10 : 12;
  return (
    <span className={`pm${small ? " xs" : ""}`} style={{ "--c": `var(--p-${projectColor(look ?? { slug })})` } as CSSProperties} aria-hidden="true">
      {drawing ? (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
          dangerouslySetInnerHTML={{ __html: drawing }}
        />
      ) : (
        named(name).slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

const KIND_COLORS = ["#2f9e6b", "#c2622d", "#b4489e", "#0e8fa8", "#c0892b", "#7a5ae0"];

/** A kind's dot color: the familiar ones by token, a project's own kinds from a fixed palette by key. */
export function kindColor(kind: Kind): string {
  if (kind === "bug" || kind === "feature" || kind === "task") return `var(--${kind})`;
  return KIND_COLORS[hash(kind) % KIND_COLORS.length]!;
}

/** The name a kind goes by (Trail's own in the person's language), or its key's when the record didn't bring one (a copy kept on this device from before). */
export const kindName = (kind: Kind, name?: string | null) => named(name ?? kind.charAt(0).toUpperCase() + kind.slice(1));

export function KindDot({ kind }: { kind: Kind }) {
  return <span className="dot" style={{ "--c": kindColor(kind) } as CSSProperties} />;
}

export function KindChip({ kind, name, small = false }: { kind: Kind; name?: string | null; small?: boolean }) {
  return (
    <span className={`chip${small ? " sm" : ""}`}>
      <KindDot kind={kind} />
      {kindName(kind, name)}
    </span>
  );
}

/** "#128" for a pull or merge request, otherwise the host. */
export function linkLabel(url: string): string {
  const m = /\/(?:pull|pulls|merge_requests)\/(\d+)/.exec(url);
  if (m) return `#${m[1]}`;
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A pull request, a document, or any other page. */
export function linkIcon(url: string): IconName {
  if (/\/(?:pull|pulls|merge_requests)\/\d+/.test(url)) return "pr";
  if (/^https?:\/\/([\w-]+\.)*(docs\.google\.com|feishu\.cn|larksuite\.com|notion\.(so|site)|claude\.ai)\/|\.(md|pdf|docx?)([?#]|$)/i.test(url)) return "doc";
  return "globe";
}

export function LinkChip({ url, small = false }: { url: string; small?: boolean }) {
  return (
    <span className={`chip${small ? " sm" : ""}`} data-tip={url}>
      <Icon name={linkIcon(url)} size={12} />
      {linkLabel(url)}
    </span>
  );
}

/** A link out of Trail. Anything that isn't a web address shows as text: it can't be clicked. */
export function ExternalLink({ url, className, tip, children }: { url: string; className?: string; tip?: string; children: ReactNode }) {
  if (!isWebAddress(url))
    return (
      <span className={className} data-tip={tip}>
        {children}
      </span>
    );
  return (
    <a className={className} href={url} target="_blank" rel="noreferrer" data-tip={tip}>
      {children}
    </a>
  );
}

/** Plain text an agent or a person wrote, with its web addresses as links. */
export function Linked({ text }: { text: string }) {
  return splitLinks(text).map((p, i) =>
    p.url ? (
      <ExternalLink key={i} className="web-link" url={p.text}>
        {p.text}
      </ExternalLink>
    ) : (
      p.text
    ),
  );
}

/** A record by its key, opening here; in a browser also in a tab of its own. */
export function RecordLink({ item, href, onOpen }: { item: { key: string; title?: string }; href: string; onOpen: () => void }) {
  return (
    <a
      className="text-link"
      href={href}
      data-tip={item.title}
      onClick={(e) => {
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {item.key}
    </a>
  );
}

/** A row in Needs you: it opens with a click or Enter, and its buttons are its own. */
export function ApprovalRow({ n, sel, onOpen, children }: { n?: number; sel?: boolean; onOpen: () => void; children: ReactNode }) {
  return (
    <div
      className={`row approval${sel ? " sel" : ""}`}
      data-n={n}
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {children}
    </div>
  );
}

/** Which version of a text is shown, and the ones before and after it. */
export function VersionSwitch({ rev, latest, onGo }: { rev: number; latest: number; onGo: (rev: number) => void }) {
  if (latest < 2) return null;
  return (
    <>
      <span className="meta">{t("Version {rev} of {latest}", { rev, latest })}</span>
      <button className="ib sm" aria-label={t("Previous version")} data-tip={t("Previous version")} disabled={rev <= 1} onClick={() => onGo(rev - 1)}>
        <Icon name="chevron-left" size={14} />
      </button>
      <button className="ib sm" aria-label={t("Next version")} data-tip={t("Next version")} disabled={rev >= latest} onClick={() => onGo(rev + 1)}>
        <Icon name="chevron-right" size={14} />
      </button>
    </>
  );
}

/** An error while showing something: a line and a way out, never a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { broke: boolean }> {
  override state = { broke: false };
  static getDerivedStateFromError() {
    return { broke: true };
  }
  override render() {
    if (!this.state.broke) return this.props.children;
    return (
      <Empty
        title={t("Something broke here.")}
        hint={
          <button className="btn" onClick={() => location.reload()}>
            {t("Reload")}
          </button>
        }
      />
    );
  }
}

/** A row's sign that the work left something to read. */
export function ResultChip({ small = false }: { small?: boolean }) {
  return (
    <span className={`chip to-read${small ? " sm" : ""}`}>
      <Icon name="doc" size={12} />
      {t("Result")}
    </span>
  );
}

/** A page-sized panel over the current page. Esc, the close button or a click outside put you back. */
export function Sheet({
  label,
  title,
  icon,
  actions,
  foot,
  wide,
  onClose,
  children,
}: {
  label: string;
  title: string;
  icon: IconName;
  actions?: ReactNode;
  foot?: ReactNode;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
  }, []);
  // What had the focus may be gone (a form that was saved): Esc still closes the panel on top.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.target !== document.body || [...document.querySelectorAll("[role=dialog]")].at(-1) !== ref.current) return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="overlay sheet-overlay" onMouseDown={onClose}>
      <div
        ref={ref}
        className={wide ? "dialog sheet wide" : "dialog sheet"}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !e.defaultPrevented) {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <header className="bar">
          <h1 className="bar-title">
            <Icon name={icon} />
            <span className="clip">{title}</span>
          </h1>
          <div className="grow" />
          {actions}
          <button className="ib" aria-label={t("Close (Esc)")} data-tip={t("Close")} data-keys="Esc" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {children}
        {foot}
      </div>
    </div>
  );
}

/**
 * A page about one thing. What it says scrolls by itself; what it's about (its properties) stays put
 * beside it. Where there's no room for both, the properties wait behind DetailToggle in the bar.
 */
export function Detail({ children, pane, open = false, onClose }: { children: ReactNode; pane?: ReactNode; open?: boolean; onClose?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open || !onClose) return;
    const down = (e: MouseEvent) => {
      const el = e.target as Element;
      if (!ref.current?.contains(el) && !el.closest(".detail-toggle")) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [open, onClose]);
  return (
    <div className="record">
      <article className="record-main">
        <div className="record-inner">{children}</div>
      </article>
      {pane && (
        <aside ref={ref} className={`props-pane${open ? " open" : ""}`} aria-label={t("Properties")}>
          {pane}
        </aside>
      )}
    </div>
  );
}

/** Opens a page's properties where there's no room to keep them beside it. */
export function DetailToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      className={`ib sm detail-toggle${open ? " on" : ""}`}
      aria-label={t("Properties")}
      aria-expanded={open}
      data-tip={t("Properties")}
      onClick={onToggle}
    >
      <Icon name="pane" size={14} />
    </button>
  );
}

/** What an empty view says: one short line, and at most one hint on what makes it fill up. */
export function Empty({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div className="empty">
      <p>{title}</p>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

/** Lines added and removed, green and red, as in a diff. */
export function DiffStat({ added, removed }: { added: number; removed: number }) {
  return (
    <span
      className="diffstat"
      aria-label={plural(added, { one: "{n} line added, {removed} removed", other: "{n} lines added, {removed} removed" }, { removed })}
    >
      <span className="add">+{added.toLocaleString(language())}</span>
      <span className="del">−{removed.toLocaleString(language())}</span>
    </span>
  );
}

/** A row's compact view of what an agent changed: files and lines. */
export function ChangesChip({ c, small = false }: { c: ChangeStat; small?: boolean }) {
  if (!c.commits && !c.file_count) return null;
  return (
    <span className={`chip${small ? " sm" : ""}`} data-tip={`${c.branch} → ${c.base} · ${plural(c.commits, { one: "{n} commit", other: "{n} commits" })}`}>
      <Icon name="branch" size={12} />
      {plural(c.file_count, { one: "{n} file", other: "{n} files" })}
      <DiffStat added={c.added} removed={c.removed} />
    </span>
  );
}

/** How long something took, from minutes: "45 min", "1.5 h", "3 d". */
export function span(minutes: number): string {
  const one = (n: number) => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));
  if (minutes < 60) return t("{n} min", { n: Math.max(1, Math.round(minutes)) });
  if (minutes < 48 * 60) return t("{n} h", { n: one(minutes / 60) });
  return t("{n} d", { n: one(minutes / 1440) });
}

/** Short relative time for rows: "now", "5m", "2h", "3d", then the date. */
export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return t("now");
  if (s < 3600) return t("{n}m", { n: Math.floor(s / 60) });
  if (s < 86400) return t("{n}h", { n: Math.floor(s / 3600) });
  if (s < 86400 * 30) return t("{n}d", { n: Math.floor(s / 86400) });
  return shortDate(iso);
}

/** Relative time for sentences: "just now", "5m ago", "2h ago", "3d ago", then "Nov 17". */
export function when(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return t("just now");
  if (s < 86400 * 7) return t("{time} ago", { time: ago(iso) });
  return shortDate(iso);
}

export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(language(), { month: "short", day: "numeric" });
}

/** The moment itself, where the person is: "Nov 26, 2026, 2:03 PM". */
export function exact(iso: string): string {
  return new Date(iso).toLocaleString(language(), { dateStyle: "medium", timeStyle: "short" });
}

/** In words: "just now", "5 minutes ago", "yesterday", "3 days ago", then "Nov 17". */
export function inWords(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return t("just now");
  const ago = new Intl.RelativeTimeFormat(language(), { numeric: "auto" });
  if (s < 3600) return ago.format(-Math.floor(s / 60), "minute");
  if (s < 86400) return ago.format(-Math.floor(s / 3600), "hour");
  if (s < 86400 * 7) return ago.format(-Math.floor(s / 86400), "day");
  return shortDate(iso);
}

/** How long ago, with the moment itself in the tooltip. `as`: for a row, a sentence, or in words. */
export function Time({ iso, as = "when", tip, className }: { iso: string; as?: "ago" | "when" | "words"; tip?: string; className?: string }) {
  const text = as === "ago" ? ago(iso) : as === "words" ? inWords(iso) : when(iso);
  return (
    <time className={className} dateTime={iso} data-tip={tip ? `${tip} ${exact(iso)}` : exact(iso)}>
      {text}
    </time>
  );
}

/**
 * A small popover menu. Closes on a click outside or Escape. `place`: "row-end" opens under a row's
 * ··· button at its right edge; "above-start" opens upward from the bottom-left account button.
 */
export function Menu({
  onClose,
  place = "row-end",
  long = false,
  children,
  label,
}: {
  onClose: () => void;
  place?: "row-end" | "under-end" | "above-start";
  /** More items than fit: it scrolls, and opens on the one that's checked. */
  long?: boolean;
  children: ReactNode;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The button that opened it closes it by itself.
    const down = (e: MouseEvent) =>
      !ref.current?.contains(e.target as Node) && !(e.target as Element).closest("[aria-haspopup=menu][aria-expanded=true]") && onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", key, true);
    const first = (long && ref.current?.querySelector<HTMLElement>(".mi[aria-checked=true]")) || ref.current?.querySelector<HTMLElement>(".mi");
    first?.focus();
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [onClose, long]);
  return (
    <div ref={ref} className={`menu ${place}${long ? " long" : ""}`} role="menu" aria-label={label}>
      {children}
    </div>
  );
}

// ---- choosing -------------------------------------------------------------------------

/**
 * One of a few options side by side. Options with an icon show only the icon, named in a tooltip
 * (and its shortcut, if any); without one they show their label.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; icon?: IconName; keys?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.icon ? o.label : undefined}
          data-tip={o.icon ? o.label : undefined}
          data-keys={o.keys}
          className={`${o.icon ? "ib" : "opt"}${value === o.value ? " on" : ""}`}
          onClick={() => onChange(o.value)}
        >
          {o.icon ? <Icon name={o.icon} size={14} /> : o.label}
        </button>
      ))}
    </div>
  );
}

/** One of many options, as chips that wrap; choosing is one click. */
export function ChoiceChips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string; icon: IconName }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="choices" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={`choice${value === o.value ? " on" : ""}`}
          onClick={() => onChange(o.value)}
        >
          <Icon name={o.icon} size={14} />
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The language a person's agents talk to them and write for them in, each named in itself; the screens follow where Trail's words come in it. */
export function LanguageMenu({ value, disabled, onChange }: { value: LanguageTag | null; disabled?: boolean; onChange: (tag: LanguageTag) => void }) {
  const [open, setOpen] = useState(false);
  const shown = LANGUAGES.find((l) => l.tag === value);
  return (
    <span className="menu-at">
      <button type="button" className="btn sm" disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {shown ? shown.name : t("Choose")}
        <Icon name="chevron-down" size={14} />
      </button>
      {open && (
        <Menu label={t("Language")} place="under-end" long onClose={() => setOpen(false)}>
          {MENU_LANGUAGES.map((l) => (
            <button
              key={l.tag}
              type="button"
              className="mi"
              role="menuitemradio"
              aria-checked={l.tag === value}
              lang={l.tag}
              onClick={() => {
                setOpen(false);
                onChange(l.tag);
              }}
            >
              {l.name}
            </button>
          ))}
        </Menu>
      )}
    </span>
  );
}

/** On or off. */
export function Switch({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`switch${on ? " on" : ""}`} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

/** A row in a card that opens something: a name, a line about it, and a few facts at the end. */
export function Entry({
  lead,
  title,
  tags,
  description,
  off,
  onOpen,
  children,
}: {
  lead?: ReactNode;
  title: string;
  tags?: ReactNode;
  description: string;
  off?: boolean;
  onOpen: () => void;
  children?: ReactNode;
}) {
  return (
    <div className={`entry${off ? " off" : ""}`} onClick={onOpen}>
      {lead}
      <div className="agent-main">
        <div className="agent-name">
          <button
            className="entry-title"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
          >
            {title}
          </button>
          {tags}
        </div>
        <div className="agent-said">{description}</div>
      </div>
      {children}
    </div>
  );
}

/** A text change, line by line; a gap stands for what didn't change. */
export function Diff({ path, lines }: { path?: string; lines: DiffLine[] }) {
  return (
    <div className="diff" role="group" aria-label={path ? t("What changes in {path}", { path }) : t("What changes")}>
      {path && <div className="diff-path">{path}</div>}
      {lines.map((l, i) => (
        <div key={i} className={l.kind}>
          <i aria-hidden="true">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</i>
          <span>{l.kind === "gap" ? "…" : l.text || " "}</span>
        </div>
      ))}
    </div>
  );
}

// ---- settings ------------------------------------------------------------------------
// Every setting is a row: what it is on the left (a title, at most a short line under it), at
// most one thing to do on the right. copy.test.ts keeps the words short.

/** The setting ⌘K jumped to; `seq` changes on every jump so the same one can be found twice. */
export type SettingsTarget = { id: string; seq: number } | null;
const TargetContext = createContext<SettingsTarget>(null);
export const SettingsTargetProvider = TargetContext.Provider;

/** Scroll to this element and mark it briefly when it is the setting someone jumped to. */
function useSettingsTarget<T extends HTMLElement>(id: string | undefined) {
  const target = useContext(TargetContext);
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!id || !el || target?.id !== id) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    el.focus({ preventScroll: true });
    el.classList.remove("found");
    void el.offsetWidth;
    el.classList.add("found");
  }, [id, target]);
  return ref;
}

/** A titled group of rows. `action` is the one thing to do for the whole group, beside its title. */
export function SettingsSection({ id, title, action, children }: { id?: string; title: string; action?: ReactNode; children: ReactNode }) {
  const ref = useSettingsTarget<HTMLDivElement>(id);
  return (
    <section>
      <div className="set-head">
        <h2>{title}</h2>
        {action}
      </div>
      <div ref={ref} tabIndex={id ? -1 : undefined} className="card set-card">
        {children}
      </div>
    </section>
  );
}

export function SettingsRow({
  id,
  icon,
  lead,
  title,
  description,
  control,
  children,
}: {
  id?: string;
  icon?: IconName;
  /** Something larger than an icon at the start, such as an avatar. */
  lead?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  /** Takes the row's whole width, such as a small form. */
  children?: ReactNode;
}) {
  const ref = useSettingsTarget<HTMLDivElement>(id);
  return (
    <div ref={ref} tabIndex={id ? -1 : undefined} className="set-row">
      {lead ?? (icon && <Icon name={icon} />)}
      {(title || description) && (
        <div className="set-main">
          {title && <span className="set-title">{title}</span>}
          {description && <span className="meta">{description}</span>}
        </div>
      )}
      {children}
      {control && <div className="set-control">{control}</div>}
    </div>
  );
}

// ---- tooltips -------------------------------------------------------------------------
// One tooltip for the whole app, never the browser's own `title` (slow, unstyled, missing on
// touch; copy.test.ts rejects it). Any element opts in with data-tip="What it does" and, for a
// shortcut, data-keys="⌘ K". It shows after a short pause on hover, at once on keyboard focus,
// and at once again while moving between neighbours that have one.

const TIP_DELAY = 450;
const TIP_WARM = 300;
type Tip = { label: string; keys: string[]; x: number; y: number; above: boolean };

export function Tooltips() {
  const [tip, setTip] = useState<Tip | null>(null);
  const [nudge, setNudge] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let warmUntil = 0;
    let showing = false;
    const watch = new MutationObserver(() => current && show(current));

    function show(el: HTMLElement) {
      const label = el.dataset.tip;
      if (!label || !el.isConnected) return hide();
      const r = el.getBoundingClientRect();
      const above = r.bottom + 40 > innerHeight;
      showing = true;
      setTip({ label, keys: el.dataset.keys?.split(" ").filter(Boolean) ?? [], x: r.left + r.width / 2, y: above ? r.top - 6 : r.bottom + 6, above });
    }
    function hide() {
      clearTimeout(timer);
      watch.disconnect();
      if (showing) warmUntil = Date.now() + TIP_WARM;
      showing = false;
      current = null;
      setTip(null);
    }
    function target(el: HTMLElement | null, now: boolean) {
      if (el === current) return;
      hide();
      if (!el) return;
      current = el;
      watch.observe(el, { attributes: true, attributeFilter: ["data-tip", "data-keys"] });
      if (now || Date.now() < warmUntil) show(el);
      else timer = setTimeout(() => show(el), TIP_DELAY);
    }
    const tipOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>("[data-tip]") : null);
    const over = (e: PointerEvent) => e.pointerType !== "touch" && target(tipOf(e.target), false);
    const focus = (e: FocusEvent) => {
      const el = tipOf(e.target);
      if (el?.matches(":focus-visible")) target(el, true);
    };
    const down = (e: PointerEvent) => tipOf(e.target) !== current && hide();
    // Pressing something can take it away (Close): its tip goes with it.
    const click = () => requestAnimationFrame(() => current && !current.isConnected && hide());
    const key = (e: KeyboardEvent) => e.key === "Escape" && showing && hide();
    document.addEventListener("click", click, true);
    document.addEventListener("pointerover", over);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    addEventListener("scroll", hide, true);
    addEventListener("blur", hide);
    return () => {
      hide();
      document.removeEventListener("click", click, true);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
      removeEventListener("scroll", hide, true);
      removeEventListener("blur", hide);
    };
  }, []);

  // Keep it on screen: once its width is known, slide it in from the edges.
  useLayoutEffect(() => {
    const w = ref.current?.offsetWidth ?? 0;
    if (!tip) return;
    const x = Math.min(Math.max(tip.x, 8 + w / 2), innerWidth - 8 - w / 2);
    if (Math.abs(x - tip.x) > 0.5) setNudge(x - tip.x);
    else setNudge(0);
  }, [tip]);

  if (!tip) return null;
  return (
    <div ref={ref} className={`tip${tip.above ? " above" : ""}`} role="tooltip" style={{ left: tip.x + nudge, top: tip.y }}>
      {tip.label}
      {tip.keys.map((k) => (
        <kbd key={k}>{k}</kbd>
      ))}
    </div>
  );
}
