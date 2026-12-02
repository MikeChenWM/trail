// The Agents page: every agent, how it did lately, and what its person can change about their own.
import { useEffect, useState } from "react";
import { hasShownUp, lastActive, type AgentWork, clientLabel, type AgentInfo, type AgentStats, AGENT_STATS_DAYS, QUIET_HOURS, type Item } from "@trail/core";
import { api, type Me, shownError } from "./api";
import { Icon } from "./icons";
import { named, rich, t } from "./i18n";
import { Avatar, Empty, Menu, RecordLink, Time, when, span } from "./ui";
import { Wait, linkTo } from "./List";

/**
 * Agents register themselves. People see them all, and stop, resume, rename or instruct their own;
 * the agent reads its instructions at the top of `trail next`.
 */
/** Who set an agent's instructions, and in whose words: "Set by Sam, via Claude: 'Stick to launch'". */
function changedBy(a: AgentInfo): string | undefined {
  const c = a.last_change;
  if (!c || !c.fields.includes("instructions")) return undefined;
  const person = c.said && c.by.kind === "agent" ? (c.by.owner?.name ?? t("their person")) : c.by.name;
  return c.said && c.by.kind === "agent"
    ? t("Set by {person}, via {agent}: {said}", { person, agent: c.by.name, said: `"${c.said}"` })
    : t("Set by {person} {when}", { person, when: when(c.at) });
}

/**
 * How an agent did over the last AGENT_STATS_DAYS, each number with what it means in its tooltip. Its own
 * numbers only, never against another's: what's worth trusting it with is its person's to judge.
 */
function AgentNumbers({ s }: { s: AgentStats }) {
  const kinds = s.kinds.slice(0, 3).map((k) => `${named(k.name)} ${k.records}`);
  return (
    <div className="agent-stats">
      <span>{t("Last {n} days", { n: AGENT_STATS_DAYS })}</span>
      {s.asked > 0 && (
        <span data-tip={t("Times it brought work up for approval")}>
          {t("Approvals")} <b>{s.asked}</b>
        </span>
      )}
      {s.asked > 0 && (
        <span data-tip={t("Approvals where it was sent back to redo the work")}>
          {t("Sent back")} <b>{s.sent_back}</b>
        </span>
      )}
      {s.wait_minutes !== null && (
        <span data-tip={t("Median time its approvals waited for a decision")}>
          {t("Approval wait")} <b>{span(s.wait_minutes)}</b>
        </span>
      )}
      {s.work_minutes !== null && (
        <span data-tip={t("Median time from taking work up to bringing it up for approval")}>
          {t("To approval")} <b>{span(s.work_minutes)}</b>
        </span>
      )}
      {s.went_quiet > 0 && (
        <span data-tip={t("Times its work in progress had nothing on the record for {n} hours", { n: QUIET_HOURS })}>
          {t("Went quiet")} <b>{s.went_quiet}</b>
        </span>
      )}
      {kinds.length > 0 && <span data-tip={t("Records it worked on, by kind")}>{kinds.join(", ")}</span>}
    </div>
  );
}

export function AgentsView({
  me,
  agents,
  work,
  error,
  onOpen,
  onDeleted,
}: {
  me: Me | null;
  agents: AgentInfo[] | null;
  work: (a: AgentInfo) => AgentWork<Item>;
  error: string | null;
  onOpen: (n: number) => void;
  onDeleted: (id: string) => void;
}) {
  /** Whose records all show. */
  const [all, setAll] = useState<string | null>(null);
  /** The agent of theirs whose menu is open, and whether it asks to confirm deleting it. */
  const [menu, setMenu] = useState<{ id: string; confirm: boolean; busy?: boolean; err?: string } | null>(null);
  /** How each did lately, read when the page opens; without it, the rows only leave the numbers out. */
  const [stats, setStats] = useState<Map<string, AgentStats> | null>(null);
  useEffect(() => {
    let stale = false;
    api.agentStats().then(
      (r) => !stale && setStats(new Map(r.agents.map((s) => [s.agent_id, s]))),
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, []);
  if (!agents) return <Wait why={error} />;
  // A tool that only has Trail's rules isn't one yet: it shows once it signs in or does something.
  agents = agents.filter(hasShownUp);
  if (!agents.length)
    return <Empty title={t("No agents yet.")} hint={rich("Run <code>trail</code> inside Claude, Codex or Cursor.", { code: (s) => <code>{s}</code> })} />;
  const mine = agents.filter((a) => a.owner?.id === me?.id);
  const others = agents.filter((a) => a.owner?.id !== me?.id);
  const host = (a: AgentInfo) => a.host?.replace(/\.local$/, "");

  const row = (a: AgentInfo, own: boolean) => {
    const stopped = a.status === "stopped";
    const w = work(a);
    const doing = stopped ? [] : w.moving;
    const listed = all === a.id ? doing : doing.slice(0, 2);
    const seen = lastActive(a);
    const firstLine = a.instructions.split("\n").find((l) => l.trim());
    return (
      <div key={a.id} className={`agent-row${stopped ? " off" : ""}${menu?.id === a.id ? " menu-open" : ""}`}>
        <Avatar p={a} size={32} off={stopped} />
        <div className="agent-main">
          <div className="agent-name">
            <b>{a.name}</b>
            <span className="meta">
              {[
                a.model,
                !own && a.owner ? t("for {person}", { person: a.owner.name }) : null,
                host(a) ? t("on {device}", { device: host(a)! }) : null,
                a.client && clientLabel(a.client) !== a.name ? clientLabel(a.client) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {stopped && <span className="tag">{t("Stopped")}</span>}
          </div>
          <div className={firstLine && !stopped ? "agent-said" : "hint"} data-tip={firstLine && !stopped ? changedBy(a) : undefined}>
            {stopped
              ? t("Refused until its person resumes it.")
              : firstLine
                ? `“${firstLine.trim()}${a.instructions.trim().includes("\n") ? " …" : ""}”`
                : t("No instructions")}
          </div>
          {stats?.get(a.id) && <AgentNumbers s={stats.get(a.id)!} />}
        </div>
        {doing.length > 0 && (
          <span className="agent-doing">
            {w.working && <span className="live" />}
            {w.working ? t("Working on") : t("Last on")}
            {listed.map((i) => (
              <RecordLink key={i.number} item={i} href={linkTo(i.key)} onOpen={() => onOpen(i.number)} />
            ))}
            {doing.length > listed.length && (
              <button className="text-link" aria-label={t("{n} more", { n: doing.length - listed.length })} onClick={() => setAll(a.id)}>
                +{doing.length - listed.length}
              </button>
            )}
          </span>
        )}
        {!stopped && w.quiet.length > 0 && (
          <span className="agent-doing">
            {t("Gone quiet")}
            {w.quiet.map((i) => (
              <RecordLink key={i.number} item={i} href={linkTo(i.key)} onOpen={() => onOpen(i.number)} />
            ))}
          </span>
        )}
        {seen ? <Time className="meta seen" iso={seen} as="words" tip={t("Last active")} /> : <span className="meta seen">{t("Never")}</span>}
        {own && (
          <button
            className={`ib sm${menu?.id === a.id ? " on" : ""}`}
            aria-label={t("More for {agent}", { agent: a.name })}
            data-tip={t("More")}
            aria-haspopup="menu"
            aria-expanded={menu?.id === a.id}
            onClick={() => setMenu(menu?.id === a.id ? null : { id: a.id, confirm: false })}
          >
            <Icon name="more" size={14} />
          </button>
        )}
        {menu?.id === a.id && (
          <Menu label={t("More for {agent}", { agent: a.name })} onClose={() => setMenu(null)}>
            {menu.confirm ? (
              <>
                <div className="mi-note">{t("Its sign-ins stop working for good; its history keeps its name.")}</div>
                {menu.err && <div className="mi-note error">{menu.err}</div>}
                <button
                  className="mi danger"
                  role="menuitem"
                  disabled={menu.busy}
                  onClick={() => {
                    setMenu({ ...menu, busy: true, err: undefined });
                    api.deleteAgent(a.id).then(
                      () => {
                        setMenu(null);
                        onDeleted(a.id);
                      },
                      (e: Error) => setMenu({ ...menu, busy: false, err: shownError(e) }),
                    );
                  }}
                >
                  <Icon name="trash" size={14} />
                  {t("Delete for good")}
                </button>
              </>
            ) : (
              <button className="mi danger" role="menuitem" onClick={() => setMenu({ ...menu, confirm: true })}>
                <Icon name="trash" size={14} />
                {t("Delete {agent}", { agent: a.name })}
              </button>
            )}
          </Menu>
        )}
      </div>
    );
  };

  return (
    <div className="page">
      <div className="page-inner">
        {error && <p className="error">{error}</p>}
        {mine.length > 0 && (
          <section className="page-sec">
            <div className="page-sec-head">
              <h2>{t("Yours")}</h2>
              <span className="meta">{mine.length}</span>
            </div>
            <div className="card">{mine.map((a) => row(a, true))}</div>
          </section>
        )}
        {others.length > 0 && (
          <section className="page-sec">
            <div className="page-sec-head">
              <h2>{t("Other people's")}</h2>
              <span className="meta">{others.length}</span>
            </div>
            <div className="card">{others.map((a) => row(a, false))}</div>
          </section>
        )}
        <div className="terminal-hint">
          <Icon name="terminal" />
          <span>{t("Stop one or give it instructions from your terminal:")}</span>
          <span className="code">trail agent stop {mine[0]?.client ?? "codex"}</span>
          <span className="code">trail agent set {mine[0]?.client ?? "codex"} --instructions "…"</span>
        </div>
      </div>
    </div>
  );
}
