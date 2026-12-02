// Skills: how to do a kind of work, kept once on the server and read by every agent. A person's own follow
// them everywhere; a project's are for everyone in it. Agents add them (`trail skills add`); people see them,
// turn them on or off, and approve what agents propose or send it back; nothing here adds one or edits its text.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  diffCount,
  isScript,
  readSkill,
  replaced,
  skillTitle,
  type Project,
  type Skill,
  type SkillDetail,
  type SkillEvent,
  type SkillFile,
  type SkillRef,
} from "@trail/core";
import { api, shownError } from "./api";
import { Icon } from "./icons";
import { local } from "./local";
import { askOf } from "./text";
import { named, rich, t } from "./i18n";
import { Markdown } from "./Markdown";
import { Avatar, Detail, DetailToggle, Diff, DiffStat, Empty, Entry, ExternalLink, ApprovalRow, Linked, ProjectMark, Switch, Time, TrailMark } from "./ui";

// ---- the list -------------------------------------------------------------------------

function SkillEntry({ s, on, gone, onOpen, onSwitch }: { s: Skill; on: boolean; gone?: boolean; onOpen: () => void; onSwitch?: (on: boolean) => void }) {
  return (
    <Entry
      off={!on || gone}
      title={skillTitle(s)}
      tags={
        (s.proposal && <span className="tag">{t("Change waiting")}</span>) ||
        (gone && (
          <span className="tag" data-tip={t("Yours of the same name is read instead")}>
            {t("Replaced")}
          </span>
        ))
      }
      description={s.description}
      onOpen={onOpen}
    >
      {s.used_by.length > 0 && (
        <span className="logos">
          {s.used_by.slice(0, 3).map((p) => (
            <Avatar key={p.id} p={p} />
          ))}
        </span>
      )}
      <span className="meta uses">{s.uses > 0 && t("Used {n}×", { n: s.uses })}</span>
      <span className="meta seen">{s.last_used_at && <Time iso={s.last_used_at} as="ago" />}</span>
      <span className="entry-switch" data-tip={on ? t("Agents use it") : t("Agents don't see it")} onClick={(e) => e.stopPropagation()}>
        <Switch label={t("Agents use {skill}", { skill: skillTitle(s) })} on={on} disabled={!onSwitch} onChange={(v) => onSwitch?.(v)} />
      </span>
    </Entry>
  );
}

export function SkillsPage({
  skills,
  wait,
  projects,
  canSwitch,
  offline,
  onOpen,
  onChanged,
}: {
  skills: Skill[] | null;
  /** What stands here until they're known. */
  wait: ReactNode;
  projects: Project[];
  /** People turn skills on and off, Trail's own too: for themselves and their agents. */
  canSwitch: boolean;
  offline: boolean;
  onOpen: (id: string) => void;
  onChanged: () => void | Promise<void>;
}) {
  // What was just switched, until the server's answer is here: a switch moves when it's pressed.
  const [pressed, setPressed] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  async function turn(s: Skill, on: boolean) {
    setPressed((cur) => ({ ...cur, [s.id]: on }));
    setErr(null);
    try {
      await api.setSkill(s.id, on ? "on" : "off");
      await onChanged();
    } catch (e) {
      setErr(`${skillTitle(s)}: ${shownError(e)}`);
    }
    setPressed(({ [s.id]: _, ...rest }) => rest);
  }
  if (!skills) return wait;
  const kept = skills.filter((s) => s.version > 0 && !s.builtin);
  const groups = [
    { id: "", label: t("Yours"), mark: null as ReactNode, rows: kept.filter((s) => !s.project) },
    ...projects.map((p) => ({
      id: p.slug,
      label: named(p.name),
      mark: <ProjectMark slug={p.slug} name={p.name} />,
      rows: kept.filter((s) => s.project?.slug === p.slug),
    })),
    // Trail's own, apart: they change with Trail, and a person only turns them off.
    { id: "trail:builtin", label: t("Built in"), mark: <TrailMark size={16} />, rows: skills.filter((s) => s.builtin) },
  ].filter((g) => g.rows.length);
  if (!groups.length) return <Empty title={t("No skills yet.")} hint={t("Ask your agent to add one.")} />;
  return (
    <div className="page">
      <div className="page-inner">
        {err && <p className="error">{err}</p>}
        {groups.map((g) => (
          <section key={g.id} className="page-sec">
            <div className="page-sec-head">
              {g.mark}
              <h2>{g.label}</h2>
              <span className="meta">{g.rows.length}</span>
            </div>
            <div className="card">
              {g.rows.map((s) => (
                <SkillEntry
                  key={s.id}
                  s={s}
                  on={pressed[s.id] ?? s.on}
                  gone={replaced(s, skills)}
                  onOpen={() => onOpen(s.id)}
                  onSwitch={canSwitch && !offline && !(s.id in pressed) ? (on) => void turn(s, on) : undefined}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

// ---- reading one ----------------------------------------------------------------------

/** SKILL.md as people read it: without its front matter. */
const shownText = (f: SkillFile) => {
  if (f.path !== "SKILL.md") return f.text;
  const md = readSkill(f.text);
  return "problem" in md ? f.text : md.body;
};

function Code({ text }: { text: string }) {
  return (
    <div className="md">
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  );
}

/** A skill's files: the instructions first, the rest a tab away. */
export function SkillFiles({ files }: { files: SkillFile[] }) {
  const [path, setPath] = useState("SKILL.md");
  const f = files.find((x) => x.path === path) ?? files[0];
  if (!f) return null;
  return (
    <section className="card result" aria-label={t("Files")}>
      {files.length > 1 && (
        <header className="changes-head file-tabs" role="group" aria-label={t("Files")}>
          {files.map((x) => (
            <button key={x.path} className={`tab${x.path === f.path ? " on" : ""}`} onClick={() => setPath(x.path)}>
              {isScript(x) && <Icon name="terminal" size={12} />}
              {x.path}
            </button>
          ))}
        </header>
      )}
      <div className="result-start">{f.path.endsWith(".md") ? <Markdown text={shownText(f)} /> : <Code text={f.text} />}</div>
    </section>
  );
}

/** Who did it: the person, when their agent handed on their words. */
const byOf = (e: SkillEvent) =>
  e.said && e.by.kind === "agent" && e.by.owner ? { id: e.by.owner.id, kind: "human" as const, name: e.by.owner.name, owner: null, client: null } : e.by;

function didWhat(e: SkillEvent, before: number): string {
  switch (e.type) {
    case "proposed":
      return before ? t("proposed a change") : t("proposed it");
    case "approved":
      if (e.added) return before ? t("changed it to version {version}", { version: String(e.version) }) : t("added it");
      return before ? t("approved version {version}", { version: String(e.version) }) : t("approved it");
    case "sent_back":
      return t("sent it back");
    case "on":
    case "off":
      return e.type === "on" ? t("turned it on") : t("turned it off");
    case "removed":
      return t("removed it");
    case "dropped":
      return t("dropped the proposal");
  }
}

/** Who adds and changes the skills that come with Trail. */
const TRAIL_ID = "trail";

function History({ events, onRecord }: { events: SkillEvent[]; onRecord: (n: number) => void }) {
  // A person adding one is a proposal and its approval at once: one line, with where it came from.
  let from: string | null = null;
  let version = 0;
  const lines = events.flatMap((e) => {
    const before = version;
    if (e.type === "proposed" && e.added) {
      from = e.source?.label ?? null;
      return [];
    }
    if (e.type === "approved") version = e.version ?? version;
    const source = e.added ? from : null;
    const did = didWhat(e, before);
    return [{ e, text: source ? t("{did} from {source}", { did, source }) : did }];
  });
  return (
    <ol className="activity">
      {lines.map(({ e, text }) => {
        const by = byOf(e);
        return (
          <li key={e.id}>
            {by.id === TRAIL_ID ? <TrailMark size={16} /> : <Avatar p={by} size={16} />}
            <div>
              <span>
                <b>{by.name}</b>{" "}
                {e.record
                  ? rich("{did} from {record}", {
                      did: text,
                      record: (
                        <button className="text-link" data-tip={e.record.title} onClick={() => onRecord(e.record!.number)}>
                          {e.record.key}
                        </button>
                      ),
                    })
                  : text}
                {by !== e.by && <span className="meta"> {t("via {name}", { name: e.by.name })}</span>} · <Time className="meta" iso={e.at} />
              </span>
              {e.said && e.said !== e.note && (
                <div className="note-card">
                  <Linked text={e.said} />
                </div>
              )}
              {e.note && (
                <div className={`note-card${e.type === "sent_back" ? " back" : ""}`}>
                  <Linked text={e.note} />
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function SkillPage({
  initial,
  s,
  meId,
  projects,
  canDecide,
  offline,
  beat,
  sendBack = false,
  back,
  onClose,
  onChanged,
  onRecord,
}: {
  /** The skill in full, to show before (or instead of) asking the server: a picture of the page. */
  initial?: SkillDetail;
  s: Skill;
  meId: string | undefined;
  projects: Project[];
  canDecide: boolean;
  offline: boolean;
  /** Goes up with every look at the server: what's open is looked at again too. */
  beat: number;
  /** Opened to send its proposal back. */
  sendBack?: boolean;
  /** Where closing it leads. */
  back: ReactNode;
  onClose: () => void;
  onChanged: () => void;
  onRecord: (n: number) => void;
}) {
  const [full, setFull] = useState<SkillDetail | null>(initial ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paneOpen, setPaneOpen] = useState(false);
  const closePane = useCallback(() => setPaneOpen(false), []);
  const take = useCallback(
    (d: SkillDetail) => {
      setFull(d);
      setErr(null);
      if (meId) void local.write(meId, `skill:${d.id}`, d);
    },
    [meId],
  );
  const { id } = s;
  // Again whenever a version, a proposal or a use came in.
  const seen = `${s.version}:${s.on}:${s.proposal?.id ?? ""}:${s.uses}:${s.last_used_at ?? ""}`;
  useEffect(() => {
    let stale = false;
    if (meId) void local.read<SkillDetail>(meId, `skill:${id}`).then((kept) => !stale && kept && setFull((cur) => cur ?? kept));
    api.skill(id).then(
      (d) => !stale && take(d),
      // One that's on screen already stays, whatever went wrong.
      (e: Error) => !stale && setFull((cur) => (cur || setErr(shownError(e)), cur)),
    );
    return () => {
      stale = true;
    };
  }, [id, meId, seen, beat, take]);

  async function act(work: Promise<SkillDetail>, gone?: boolean) {
    setBusy(true);
    try {
      const d = await work;
      onChanged();
      if (gone) onClose();
      else take(d);
    } catch (e) {
      setErr(shownError(e));
    } finally {
      setBusy(false);
    }
  }
  const decide = (action: "approve" | "send_back", note?: string) =>
    s.proposal && void act(api.decideSkill(id, s.proposal.id, action, note), action === "send_back" && s.version === 0);
  const project = s.project && projects.find((p) => p.slug === s.project!.slug);
  const pane = (
    <>
      <div className="prop-grid">
        <span className="meta">{t("For")}</span>
        <span>
          {project ? (
            <>
              <ProjectMark slug={project.slug} name={project.name} />
              {named(project.name)}
            </>
          ) : (
            t("All projects")
          )}
        </span>
        <span className="meta">{t("Version")}</span>
        <span>{s.version || t("New")}</span>
        <span className="meta">{s.builtin ? t("Comes with") : t("Added by")}</span>
        <span>
          {s.builtin ? <TrailMark size={16} /> : <Avatar p={s.added_by} size={16} />}
          {s.added_by.name}
        </span>
        {s.source && (
          <>
            <span className="meta">{t("From")}</span>
            <span>
              {s.source.url ? (
                <ExternalLink className="text-link clip" url={s.source.url} tip={s.source.url}>
                  {s.source.label}
                </ExternalLink>
              ) : (
                <span className="clip">{s.source.label}</span>
              )}
            </span>
          </>
        )}
        {s.needs && (
          <>
            <span className="meta prop-top">{t("Needs")}</span>
            <span className="prop-text">{s.needs}</span>
          </>
        )}
      </div>
      {full && full.used_for.length > 0 && (
        <>
          <div className="props-sep" />
          <span className="field-label">{t("Used for")}</span>
          {full.used_for.slice(0, 8).map((u) => (
            <button key={`${u.key}:${u.by.id}`} className="prop-link" onClick={() => onRecord(u.number)}>
              <Avatar p={u.by} size={16} />
              <span>{u.title}</span>
            </button>
          ))}
        </>
      )}
      <div className="for-agents">
        <b>{t("For agents")}</b>
        <span className="code">trail skill {s.name}</span>
      </div>
    </>
  );
  return (
    <>
      <header className="bar">
        <button className="crumb" onClick={onClose} data-tip={t("Back")} data-keys="Esc">
          {back}
        </button>
        <Icon name="chevron-right" size={12} />
        <span className="crumb-here clip">{skillTitle(s)}</span>
        <div className="grow" />
        {s.version > 0 && (
          <span className="bar-switch" data-tip={s.on ? t("Agents use it") : t("Agents don't see it")}>
            <Switch
              label={t("Agents use this skill")}
              on={s.on}
              disabled={!canDecide || busy || offline}
              onChange={(on) => void act(api.setSkill(id, on ? "on" : "off"))}
            />
          </span>
        )}
        <DetailToggle open={paneOpen} onToggle={() => setPaneOpen((v) => !v)} />
        <button className="ib sm" aria-label={t("Close (Esc)")} data-tip={t("Close")} data-keys="Esc" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </header>
      <Detail pane={pane} open={paneOpen} onClose={closePane}>
        <div>
          <h1>
            {skillTitle(s)}
            {s.builtin && <span className="tag">{t("Built in")}</span>}
          </h1>
          <p className="desc">
            <Linked text={s.description} />
          </p>
        </div>
        {err && <p className="error">{err}</p>}
        {s.proposal && full && full.proposal?.id === s.proposal.id && (
          <SkillCard s={full} can={canDecide} who={t("A person decides")} busy={busy || offline} sendBack={sendBack} onDecide={decide} onRecord={onRecord} />
        )}
        {full ? <SkillFiles key={full.version} files={full.files} /> : !err && <p className="meta">{t("Loading…")}</p>}
        {full && (
          <section>
            <div className="activity-head">{t("Activity")}</div>
            <History events={full.events} onRecord={onRecord} />
          </section>
        )}
      </Detail>
    </>
  );
}

// ---- what an agent proposes -----------------------------------------------------------

const proposalTitle = (s: Skill) => (s.proposal!.change ? t("Change: {skill}", { skill: skillTitle(s) }) : t("New skill: {skill}", { skill: skillTitle(s) }));

/** Skills waiting on a person, listed under the approvals. One that runs code is read before it's approved. */
export function SkillApprovals({
  skills,
  offline,
  onOpen,
  onSendBack,
  onChanged,
}: {
  skills: Skill[];
  offline: boolean;
  onOpen: (id: string) => void;
  /** Opens it with the reason field ready, as a record's Send back does. */
  onSendBack: (id: string) => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!skills.length) return null;
  async function approve(s: Skill) {
    setBusy(s.id);
    setErr(null);
    try {
      await api.decideSkill(s.id, s.proposal!.id, "approve");
      onChanged();
    } catch (e) {
      setErr(`${skillTitle(s)}: ${shownError(e)}`);
    } finally {
      setBusy(null);
    }
  }
  return (
    <section>
      <header className="gh">
        <Icon name="skill" />
        <span>{t("Skills")}</span>
        <span className="n">{skills.length}</span>
      </header>
      {err && <p className="notice error">{err}</p>}
      {skills.map((s) => {
        const p = s.proposal!;
        return (
          <ApprovalRow key={s.id} onOpen={() => onOpen(s.id)}>
            <div className="approval-main">
              <span className="approval-title">
                <span className="approval-name">{proposalTitle(s)}</span>
                {p.runs_code && <span className="tag">{t("Runs code")}</span>}
                {p.change && <DiffStat added={p.added} removed={p.removed} />}
                {s.project && (
                  <span className="chip sm">
                    <ProjectMark slug={s.project.slug} name={s.project.name} small />
                    {named(s.project.name)}
                  </span>
                )}
                <span className="approval-wait">
                  <Avatar p={p.by} size={16} />
                  <Time className="meta" iso={p.at} as="ago" tip={t("Waiting since")} />
                </span>
              </span>
              <span className="approval-ask">{askOf(p.note) || s.description}</span>
            </div>
            {/* What runs code is read before it's approved, so its row only opens it, like a record decided by looking. */}
            {p.runs_code ? (
              <div className="approval-actions">
                <button
                  className="btn sm primary"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(s.id);
                  }}
                >
                  {t("Read")}
                </button>
              </div>
            ) : (
              <div className="approval-actions">
                <button
                  className="btn sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSendBack(s.id);
                  }}
                >
                  {t("Send back…")}
                </button>
                <button
                  className="btn sm primary"
                  disabled={busy === s.id || offline}
                  data-tip={offline ? t("Needs the server") : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    void approve(s);
                  }}
                >
                  {t("Approve")}
                </button>
              </div>
            )}
          </ApprovalRow>
        );
      })}
    </section>
  );
}

/** On the skill itself: what the agent proposed, and the decision. */
function SkillCard({
  s,
  can,
  who,
  busy,
  sendBack,
  onDecide,
  onRecord,
}: {
  s: SkillDetail;
  can: boolean;
  who: string;
  busy: boolean;
  /** Opened to send it back: the reason field takes the focus. */
  sendBack: boolean;
  onDecide: (action: "approve" | "send_back", note?: string) => void;
  onRecord: (n: number) => void;
}) {
  const [note, setNote] = useState("");
  const p = s.proposal!;
  const reasonRef = useRef<HTMLInputElement>(null);
  const decideRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (can && sendBack) reasonRef.current?.focus();
  }, [can, sendBack]);
  // ⌘↵ approves wherever the focus is, but for another field and whatever is open over the decision, as on a record.
  const approve = useRef<() => void>(undefined);
  approve.current = can && !busy ? () => onDecide("approve") : undefined;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.repeat || e.isComposing || e.defaultPrevented) return;
      const field = (e.target as Element).closest?.("input, textarea, select, [contenteditable]");
      const over = [...document.querySelectorAll("[role=dialog], [role=menu]")].at(-1);
      if (!decideRef.current || (field && field !== reasonRef.current) || (over && !over.contains(decideRef.current))) return;
      e.preventDefault();
      approve.current?.();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const trySendBack = () => {
    if (!note.trim()) reasonRef.current?.focus();
    else onDecide("send_back", note.trim());
  };
  return (
    <section className="card approval-card" aria-label={can ? t("Needs your approval") : who}>
      <div className="approval-card-head">
        <Icon name="skill" />
        <b>{can ? t("Needs your approval") : who}</b>
        <span className="meta">{p.change ? t("Change") : t("New skill")}</span>
        {s.diff && <DiffStat {...diffCount(s.diff)} />}
        <div className="grow" />
        {p.runs_code && <span className="tag">{t("Runs code")}</span>}
      </div>
      <div className="approval-card-body">
        <div className="who">
          <Avatar p={p.by} size={16} />
          <b>{p.by.name}</b>
          <span className="meta">
            {p.by.owner
              ? rich("for {owner} · proposed it {time}", { owner: p.by.owner.name, time: <Time iso={p.at} /> })
              : rich("proposed it {time}", { time: <Time iso={p.at} /> })}
          </span>
        </div>
        {p.note && (
          <p>
            <Linked text={p.note} />
          </p>
        )}
        {s.diff?.map((d) => (
          <Diff key={d.path} path={s.diff!.length > 1 || d.path !== "SKILL.md" ? d.path : undefined} lines={d.lines} />
        ))}
        {p.record && (
          <div className="approval-open">
            <button className="chip" onClick={() => onRecord(p.record!.number)}>
              <span className="clip">
                {p.record.key} {p.record.title}
              </span>
            </button>
          </div>
        )}
      </div>
      {can && (
        <div className="approval-card-foot" ref={decideRef}>
          <input
            ref={reasonRef}
            className="field sm"
            aria-label={t("What needs to change")}
            placeholder={t("What needs to change")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                trySendBack();
              }
              if (e.key === "Escape") {
                e.stopPropagation();
                e.currentTarget.blur();
              }
            }}
          />
          <button className="btn" disabled={busy} onClick={trySendBack}>
            {t("Send back")}
          </button>
          <button className="btn primary" disabled={busy} onClick={() => onDecide("approve")}>
            {t("Approve")} <kbd>⌘↵</kbd>
          </button>
        </div>
      )}
    </section>
  );
}

/** What a record's agents worked from. */
export function SkillsUsed({ used, onOpen }: { used: SkillRef[] | undefined; onOpen: (id: string) => void }) {
  if (!used?.length) return null;
  return (
    <>
      <span className="meta prop-top">{t("Skills")}</span>
      <span className="prop-list">
        {used.map((s) => (
          <button key={s.id} className="prop-link" onClick={() => onOpen(s.id)}>
            <Icon name="skill" size={14} />
            <span>{skillTitle(s)}</span>
          </button>
        ))}
      </span>
    </>
  );
}
