// Needs you: every record waiting on this person, with what it asks, and what they had seen there.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Piece, Item, Project, Skill } from "@trail/core";
import { ApiError, api, shownError } from "./api";
import { Icon } from "./icons";
import { pieceCounts } from "./notify";
import { askOf } from "./text";
import { named, rich, t } from "./i18n";
import { SkillApprovals } from "./Skills";
import { Avatar, ChangesChip, Empty, ApprovalRow, KindChip, LinkChip, PriorityIcon, ProjectMark, RecordLink, ResultChip, StageIcon, Time } from "./ui";
import { AskWarned, lastActor, lastAt, linkTo, rowLink, type Group } from "./List";

/** Approvals, one group per project and stage: what has waited longest first, in a group and between projects. */
/**
 * What waits, a piece of work's approvals together under the record they follow up, the rest by project and approval.
 * Each kind in the order its first approval started waiting.
 */
export function approvalGroups(items: Item[], projects: Project[], pieces: Piece[]): Group[] {
  const all = [...items].sort((a, b) => lastAt(a).localeCompare(lastAt(b)));
  const pieceOf = new Map(pieces.flatMap((p) => p.members.map((m) => [m.number, p] as const)));
  const together = [...new Set(all.flatMap((i) => (pieceOf.has(i.number) ? [pieceOf.get(i.number)!] : [])))].map(
    (p): Group => ({ id: `piece:${p.root.number}`, label: p.root.title, type: "waiting", piece: p, rows: all.filter((i) => pieceOf.get(i.number) === p) }),
  );
  const waiting = all.filter((i) => !pieceOf.has(i.number));
  const order = [...new Set(waiting.map((i) => i.project.slug))];
  return together.concat(
    order.flatMap((slug) => {
      const p = projects.find((p) => p.slug === slug);
      return (p?.stages ?? [])
        .filter((s) => s.type === "waiting")
        .map(
          (s): Group => ({
            id: `${slug}:${s.key}`,
            label: named(s.name),
            type: "waiting",
            project: { slug, name: p!.name },
            rows: waiting.filter((i) => i.project.slug === slug && i.stage.key === s.key),
          }),
        )
        .filter((g) => g.rows.length);
    }),
  );
}

/** A decision just made, while its line still stands where the record was. */
export interface Settled {
  item: Item;
  word: "approved" | "sent back";
  at: number;
}

/** "OPS-12 approved": the record, then what was decided about it. */
export const settledLine = (word: Settled["word"], record: ReactNode) =>
  word === "approved" ? rich("{record} approved", { record }) : rich("{record} sent back", { record });

const SEEN_KEY = "trail.seen";
/** What waited in Needs you when this device's person last looked there. */
export function readSeen(me: string): { me: string; keys: string[] } | null {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null") as { me?: unknown; keys?: unknown } | null;
    return v && v.me === me && Array.isArray(v.keys) ? { me, keys: v.keys.filter((k): k is string => typeof k === "string") } : null;
  } catch {
    return null;
  }
}
export function writeSeen(v: { me: string; keys: string[] }) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(v));
  } catch {
    /* private mode: it's new again next time */
  }
}

/** Whether this is still on screen when something it asked for comes back. */
export function useOnScreen() {
  const on = useRef(true);
  useEffect(() => {
    on.current = true;
    return () => {
      on.current = false;
    };
  }, []);
  return on;
}

/** How long a record that a decision led to shows before it can be decided itself: a second press isn't its. */
export const READ_FIRST_MS = 700;

/** What a row in Needs you says: the record, what it asks, since when. */
function ApprovalMain({ i }: { i: Item }) {
  const ask = askOf(i.last?.note);
  return (
    <>
      <PriorityIcon p={i.priority} />
      <span className="id">{i.key}</span>
      <div className="approval-main">
        <span className="approval-title">
          <span className="approval-name">{i.title}</span>
          <KindChip kind={i.kind} name={i.kind_name} small />
          <AskWarned item={i} />
          {i.has_result && <ResultChip small />}
          {rowLink(i) && <LinkChip url={rowLink(i)!} small />}
          {i.changes && <ChangesChip c={i.changes} small />}
          <span className="approval-wait">
            <Avatar p={lastActor(i)} size={16} />
            <Time className="meta" iso={lastAt(i)} as="ago" tip={t("Waiting since")} />
          </span>
        </span>
        {ask && <span className="approval-ask">{ask}</span>}
      </div>
    </>
  );
}

/** Every record waiting on this person, with what it asks. Until there are teams, every approval is theirs. */
export function ApprovalList({
  groups,
  settled,
  skills,
  onSkill,
  sel,
  canAct,
  offline,
  onOpen,
  onSendBack,
  onApproved,
  onFailed,
  onChanged,
}: {
  groups: Group[];
  settled: Settled[];
  onApproved: (i: Item, now: Item) => void;
  /** It didn't go through, and the list that would say so isn't on screen any more. */
  onFailed: (key: string, why: string) => void;
  /** Skills an agent proposed, or wants to change. */
  skills: Skill[];
  /** Opens a skill; `sendBack` to send it back, with its reason field ready. */
  onSkill: (id: string, sendBack?: boolean) => void;
  sel: number | null;
  canAct: (i: Item) => boolean;
  offline: boolean;
  onOpen: (n: number) => void;
  onSendBack: (n: number) => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const shown = useOnScreen();
  if (!groups.length && !skills.length) return <Empty title={t("Nothing is waiting on you.")} />;
  async function approve(i: Item) {
    setBusy(i.number);
    setErr(null);
    try {
      onApproved(i, await api.transition(i.number, "approve", undefined, undefined, i.version));
      onChanged();
    } catch (e) {
      const why = shownError(e);
      if (!shown.current) onFailed(i.key, why);
      setErr(t("{key}: {why}", { key: i.key, why }));
      // Changed since this page read it (a result, a file): show what's there now.
      if (e instanceof ApiError && e.status === 409) onChanged();
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="scroll">
      {err && <p className="notice error">{err}</p>}
      {groups.map((g) => (
        <section key={g.id}>
          <header className="gh">
            {g.piece ? (
              <>
                <StageIcon type="waiting" />
                <span className="gh-title">
                  {g.piece.root.key} {g.label}
                </span>
                <span className="gh-sub">{pieceCounts(g.piece)}</span>
              </>
            ) : (
              <>
                {g.project && <ProjectMark slug={g.project.slug} name={g.project.name} />}
                <span>{g.project && named(g.project.name)}</span>
                <Icon name="chevron-right" size={12} />
                <StageIcon type="waiting" />
                <span>{g.label}</span>
              </>
            )}
            {!g.piece && g.rows.some((i) => !settled.some((s) => s.item.number === i.number)) && (
              <span className="n">{g.rows.filter((i) => !settled.some((s) => s.item.number === i.number)).length}</span>
            )}
          </header>
          {g.rows.map((i) => {
            const done = settled.find((s) => s.item.number === i.number);
            if (done)
              return (
                <div key={i.number} className="row settled" role="status">
                  {settledLine(done.word, <RecordLink item={i} href={linkTo(i.key)} onOpen={() => onOpen(i.number)} />)}
                </div>
              );
            return (
              <ApprovalRow key={i.number} n={i.number} sel={sel === i.number} onOpen={() => onOpen(i.number)}>
                <ApprovalMain i={i} />
                {/* What's decided by looking is never approved from a row that doesn't show it. */}
                {canAct(i) && (!!i.last?.pictures || !!i.outdated_ask) && (
                  <div className="approval-actions">
                    <button
                      className="btn sm primary"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(i.number);
                      }}
                    >
                      {t("Look")}
                    </button>
                  </div>
                )}
                {canAct(i) && !i.last?.pictures && !i.outdated_ask && (
                  <div className="approval-actions">
                    <button
                      className="btn sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSendBack(i.number);
                      }}
                    >
                      {t("Send back…")}
                    </button>
                    <button
                      className="btn sm primary"
                      disabled={busy === i.number || offline}
                      data-tip={offline ? t("Needs the server") : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        void approve(i);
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
      ))}
      <SkillApprovals skills={skills} offline={offline} onOpen={(id) => onSkill(id)} onSendBack={(id) => onSkill(id, true)} onChanged={onChanged} />
    </div>
  );
}
