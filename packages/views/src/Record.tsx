// A record's page: what it is, what happened to it, and at an approval, the decision.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  broughtHere,
  decisionKindOf,
  type Relation,
  type DecisionTrace,
  type ItemDetail,
  type ItemEvent,
  type MoveOption,
  type ResultFile,
  withModel,
} from "@trail/core";
import { ApiError, api, personOnScreen, type Me, shownError } from "./api";
import { copyText } from "./copy";
import { local } from "./local";
import { Icon } from "./icons";
import { ChangesCard } from "./Changes";
import { DecisionBasis, decisionAnchor } from "./Decisions";
import { BeforeSentBack, FilePreview, Files, ReadBox, ReadButton, ResultBody, ResultCard, ResultReader, Shown } from "./Result";
import { pieceCounts } from "./notify";
import { list, msg, named, plural, rich, t } from "./i18n";
import { decidedFor, eventBy, relayed, workedOn } from "./relay";
import { SkillsUsed } from "./Skills";
import {
  Avatar,
  Detail,
  DetailToggle,
  Empty,
  ExternalLink,
  KindChip,
  Linked,
  PRIORITY_LABEL,
  PriorityIcon,
  ProjectMark,
  StageIcon,
  Time,
  linkIcon,
  linkLabel,
} from "./ui";
import { AskWarned, GoneQuietTag, Wait, linkTo } from "./List";
import { READ_FIRST_MS, settledLine, useOnScreen, type Settled } from "./NeedsYou";

/** Where a record was captured: where its first move to another project took it from, else where it is. */
const capturedIn = (item: ItemDetail) => {
  const moved = item.events.find((e) => e.type === "edited" && e.data?.from);
  return named(moved ? String(moved.data!.from) : item.project.name);
};

const FIELD_LABEL: Record<string, string> = { title: msg("title"), body: msg("description"), priority: msg("priority"), kind: msg("kind") };

/** How a relation reads from each of the two records. */
const RELATION_TEXT: Record<Relation, () => [string, string]> = {
  "builds-on": () => [t("builds on"), t("built on by")],
  "follow-up-of": () => [t("follow-up of"), t("followed up by")],
  "duplicate-of": () => [t("duplicate of"), t("duplicated by")],
};
const relationText = (r: Relation, outgoing: boolean) => RELATION_TEXT[r]()[outgoing ? 0 : 1];

function EventLine({
  e,
  project,
  onRead,
  basis,
}: {
  e: ItemEvent;
  project: string;
  onRead: (rev: number) => void;
  /** A decision's: whether what it was decided from is open, and opening or closing it. */
  basis?: { open: boolean; onToggle: () => void };
}) {
  const r = decidedFor(e);
  const to = e.to_stage ? <span className="stage">{named(e.to_stage.name)}</span> : null;
  let text: ReactNode = null;
  if (e.type === "created") text = rich("captured this in {project}", { project });
  else if (e.type === "transition") {
    if (e.action === "send_back") text = rich("sent it back to {stage}", { stage: to });
    else if (e.action === "approve") text = rich("approved it, to {stage}", { stage: to });
    else if (e.action === "drop") text = rich("marked it {stage}", { stage: to });
    else if (e.from_stage && e.from_stage.key === e.to_stage?.key) text = rich("asked again at {stage}", { stage: to });
    else
      text = e.from_stage ? rich("moved it from {from} to {stage}", { from: named(e.from_stage.name), stage: to }) : rich("moved it to {stage}", { stage: to });
  } else if (e.type === "link" && e.data?.relation) {
    const parts = { relation: relationText(e.data.relation as Relation, true), record: String(e.data.to) };
    text = e.data.removed ? rich("took away {relation} {record}", parts) : rich("marked it {relation} {record}", parts);
  } else if (e.type === "link") {
    const link = linkLabel(String(e.data?.url ?? ""));
    text = e.data?.removed ? t("took away the link {link}", { link }) : t("linked {link}", { link });
  } else if (e.type === "edited" && e.data?.from && e.data.to) {
    // Moved to another project: where from and to, the stage it landed in when that changed, and what else changed with it.
    const names = { from: named(String(e.data.from)), to: named(String(e.data.to)) };
    const rest = ((e.data.fields as string[]) ?? []).filter((f) => f !== "project").map((f) => (FIELD_LABEL[f] ? t(FIELD_LABEL[f]) : f));
    text = (
      <>
        {e.from_stage && e.to_stage && e.from_stage.name !== e.to_stage.name
          ? rich("moved it from {from} to {to}, into {stage}", { ...names, stage: to })
          : t("moved it from {from} to {to}", names)}
        {rest.length > 0 && t(", and changed the {fields}", { fields: list(rest) })}
      </>
    );
  } else if (e.type === "edited")
    text = t("changed the {fields}", { fields: list(((e.data?.fields as string[]) ?? []).map((f) => (FIELD_LABEL[f] ? t(FIELD_LABEL[f]) : f))) });
  else if (e.data?.result)
    text = (
      <button className="text-link" onClick={() => onRead(e.data!.rev as number)}>
        {e.data.rev === 1 ? t("sent the result") : t("replaced the result")}
      </button>
    );
  else if (e.type === "comment") text = t("commented");
  return (
    <span>
      <b>{eventBy(e).name}</b>
      {!r && e.model && <span className="meta"> · {e.model}</span>} {text}
      {r && <span className="meta"> {t("via {agent}", { agent: withModel(e.actor.name, e.model) })}</span>} · <Time className="meta" iso={e.created_at} />
      {basis && (
        <>
          {" · "}
          <button className="text-link decided-from" aria-expanded={basis.open} onClick={basis.onToggle}>
            {t("What it was decided from")}
            <Icon name="chevron-right" size={12} />
          </button>
        </>
      )}
    </span>
  );
}

/**
 * A person's decision as their agent handed it on: its summary first, marked as the agent's, then the
 * evidence, the question it asked and their words (decided.ts). Their words that are the note below aren't
 * said twice.
 */
function PersonWords({ e, note }: { e: ItemEvent; note: string | null }) {
  const r = relayed(e)!;
  const theirs = r.alone
    ? t("{person} said, via {agent}'s own machine", { person: r.person.name, agent: e.actor.name })
    : t("{person} said", { person: r.person.name });
  const words = r.said !== note;
  if (!r.summary)
    return words ? (
      <div className="note-card">
        <div className="note-label">{theirs}</div>
        <Linked text={r.said} />
      </div>
    ) : null;
  return (
    <div className="note-card">
      <div className="note-label">{t("{agent}'s summary", { agent: e.actor.name })}</div>
      <Linked text={r.summary} />
      {(r.asked || words) && (
        <div className="evidence">
          {r.asked && (
            <div>
              <div className="note-label">{t("{agent} asked", { agent: e.actor.name })}</div>
              <Linked text={r.asked} />
            </div>
          )}
          {words && (
            <div>
              <div className="note-label">{theirs}</div>
              <Linked text={r.said} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A record fills the panel. At an approval people approve it or send it back; nothing else. */
export function RecordPage({
  initial,
  n,
  asked,
  foreign,
  me,
  beat,
  back,
  position,
  settled,
  sendBack,
  hold,
  offline,
  onSkill,
  onRecord,
  onClose,
  onHome,
  onStep,
  onChanged,
  onDecided,
  onFailed,
}: {
  /** The record as it is, to show before (or instead of) asking the server: a picture of the page. */
  initial?: ItemDetail;
  n: number;
  /** What its address called it. */
  asked: string;
  /** The address is another workspace's, or no record's at all. */
  foreign: boolean;
  onSkill: (id: string) => void;
  /** Opens a record this one belongs with. */
  onRecord: (n: number) => void;
  me: Me | null;
  /** Goes up with every look at the server: what's open is looked at again too. */
  beat: number;
  back: ReactNode;
  position: { index: number; total: number } | null;
  /** The decision that led here, for a moment. */
  settled: Settled | undefined;
  sendBack: boolean;
  /** A decision just led here: what's to decide is read before it can be. */
  hold: boolean;
  offline: boolean;
  onClose: () => void;
  /** Where to go when there's no such record. */
  onHome: () => void;
  onStep: (dir: 1 | -1) => void;
  onChanged: () => void;
  onDecided: (word: Settled["word"], now: ItemDetail) => void;
  /** A decision that didn't go through, after its page was left. */
  onFailed: (key: string, why: string) => void;
}) {
  const [item, setItem] = useState<ItemDetail | null>(initial ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);
  const [gone, setGone] = useState(false);
  /** The version of the result being read, over the record. */
  const [reading, setReading] = useState<number | null>(null);
  /** A file being looked at by itself, over the record; `ask` when it's what there is to decide by now. */
  const [looking, setLooking] = useState<{ files: ResultFile[]; first: ResultFile; ask: boolean } | null>(null);
  /** The decisions whose grounds are open in the activity; one an address names (#d-…) opens with the page. */
  const [grounds, setGrounds] = useState<Set<string>>(
    () => new Set(typeof location !== "undefined" && location.hash.startsWith("#d-") ? [location.hash.slice(1)] : []),
  );
  /** What each decision was decided from, read once one opens, again when the record changes. */
  const [traces, setTraces] = useState<{ version: number; byId: Map<string, DecisionTrace> } | null>(null);
  const reasonRef = useRef<HTMLInputElement>(null);
  const decideRef = useRef<HTMLDivElement>(null);
  const acting = useRef(false);
  const onScreen = useOnScreen();
  const [held, setHeld] = useState(hold);
  const latest = useRef<ItemDetail | null>(null);
  latest.current = item;
  const [paneOpen, setPaneOpen] = useState(false);
  const closePane = useCallback(() => setPaneOpen(false), []);

  const meId = me?.id;
  const load = useCallback(
    () =>
      api.get(n).then(
        (fresh) => {
          setLoadErr(null);
          setGone(false);
          // An answer from before a decision made meanwhile doesn't take its place.
          if (latest.current && latest.current.updated_at > fresh.updated_at) return;
          setItem(fresh);
          if (meId && personOnScreen() === meId) void local.write(meId, `item:${n}`, fresh);
        },
        // With a copy on screen, trouble on the way shows beside the person's name; the copy stays.
        (e: Error) => {
          if (e instanceof ApiError && e.status === 404) setGone(true);
          else setLoadErr(shownError(e));
        },
      ),
    [n, meId],
  );
  // Each record has a page of its own (its key), so what's typed and read here is this one's.
  useEffect(() => {
    if (foreign || !meId) return;
    // The saved copy first, then the server's.
    void local.read<ItemDetail>(meId, `item:${n}`).then((saved) => saved && setItem((cur) => cur ?? saved));
  }, [foreign, meId, n]);
  useEffect(() => {
    if (!foreign && meId) void load();
  }, [foreign, meId, load, beat]);
  const here = !!item;
  const version = item?.version;
  // Read what decisions were decided from while one is open and what's read is of another version.
  useEffect(() => {
    if (version === undefined || !grounds.size || traces?.version === version) return;
    let gone = false;
    api.decisions(n).then(
      (ds) => !gone && setTraces({ version, byId: new Map(ds.map((d) => [decisionAnchor(d.id), d])) }),
      (e: Error) => !gone && setErr(shownError(e)),
    );
    return () => {
      gone = true;
    };
  }, [n, version, grounds.size, traces?.version]);
  // An address that names a decision (#d-…): it opens, and is in view once it's there.
  const [addressed, setAddressed] = useState(() => (typeof location !== "undefined" && location.hash.startsWith("#d-") ? location.hash.slice(1) : null));
  useEffect(() => {
    const go = () => {
      if (!location.hash.startsWith("#d-")) return;
      const anchor = location.hash.slice(1);
      setGrounds((open) => new Set(open).add(anchor));
      setAddressed(anchor);
    };
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);
  useEffect(() => {
    if (!addressed || !traces?.byId.has(addressed)) return;
    document.getElementById(addressed)?.scrollIntoView({ block: "center" });
    setAddressed(null);
  }, [addressed, traces]);
  const toggleGrounds = (anchor: string) =>
    setGrounds((open) => {
      const next = new Set(open);
      if (!next.delete(anchor)) next.add(anchor);
      return next;
    });
  useEffect(() => {
    if (!here || !held) return;
    const t = setTimeout(() => setHeld(false), READ_FIRST_MS);
    return () => clearTimeout(t);
  }, [here, held]);
  useEffect(() => {
    if (here && sendBack) reasonRef.current?.focus();
  }, [here, sendBack]);

  // ⌘↵ approves wherever the focus is, but for another field and whatever is open over the decision.
  const approveKey = useRef<() => void>(undefined);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.repeat || e.isComposing || e.defaultPrevented) return;
      const field = (e.target as Element).closest?.("input, textarea, select, [contenteditable]");
      const over = [...document.querySelectorAll("[role=dialog], [role=menu]")].at(-1);
      if (!decideRef.current || (field && field !== reasonRef.current) || (over && !over.contains(decideRef.current))) return;
      e.preventDefault();
      approveKey.current?.();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  /** Approving or sending back: all a person decides here. */
  async function run(m: MoveOption, text?: string) {
    if (!item || acting.current || held) return;
    acting.current = true;
    setBusy(true);
    setErr(null);
    try {
      const now = await api.transition(item.number, m.action, undefined, text?.trim() || undefined, item.version);
      setItem(now);
      setReading(null);
      setLooking(null);
      setNote("");
      onDecided(m.action === "approve" ? "approved" : "sent back", now);
      onChanged();
    } catch (e) {
      const why = shownError(e);
      if (!onScreen.current) onFailed(item.key, why);
      setErr(why);
      if (e instanceof ApiError && e.code === "version_conflict") void load();
    } finally {
      acting.current = false;
      setBusy(false);
    }
  }

  const bar = (
    <header className="bar">
      <button className="crumb" onClick={onClose} data-tip={t("Back")} data-keys="Esc">
        {back}
      </button>
      <Icon name="chevron-right" size={12} />
      <span className="crumb-here clip">{item?.key ?? asked}</span>
      {item && (
        <button
          className="ib sm"
          aria-label={t("Copy link")}
          data-tip={t("Copy link")}
          onClick={async () => {
            setCopied(await copyText(linkTo(item.key)));
            setTimeout(() => setCopied(null), 1600);
          }}
        >
          <Icon name="link" size={14} />
        </button>
      )}
      {copied !== null && (
        <span className="meta" role="status">
          {copied ? t("Copied") : t("Can't copy here")}
        </span>
      )}
      <div className="grow" />
      {settled && (
        <span className="meta appear" role="status">
          {settledLine(settled.word, settled.item.key)}
        </span>
      )}
      {position && (
        <>
          <span className="meta">{t("{index} of {total}", { index: position.index + 1, total: position.total })}</span>
          <button
            className="ib sm"
            aria-label={t("Previous (K)")}
            data-tip={t("Previous")}
            data-keys="K"
            disabled={position.index <= 0}
            onClick={() => onStep(-1)}
          >
            <Icon name="chevron-up" size={14} />
          </button>
          <button
            className="ib sm"
            aria-label={t("Next (J)")}
            data-tip={t("Next")}
            data-keys="J"
            disabled={position.index >= position.total - 1}
            onClick={() => onStep(1)}
          >
            <Icon name="chevron-down" size={14} />
          </button>
        </>
      )}
      {item && <DetailToggle open={paneOpen} onToggle={() => setPaneOpen((v) => !v)} />}
      <button className="ib sm" aria-label={t("Close (Esc)")} data-tip={t("Close")} data-keys="Esc" onClick={onClose}>
        <Icon name="close" size={14} />
      </button>
    </header>
  );

  if (foreign || gone)
    return (
      <>
        {bar}
        <Empty
          title={t("No record {key} in this workspace.", { key: asked })}
          hint={
            <button className="btn" onClick={onHome}>
              {t("Go to Needs you")}
            </button>
          }
        />
      </>
    );
  if (!item)
    return (
      <>
        {bar}
        <Wait why={loadErr} />
      </>
    );

  const atApproval = item.stage.type === "waiting";
  // What the agent said when it handed the record over: the move that brought it here.
  const handoff = broughtHere(item.events, item.stage.key);
  // What they decide by: the pictures that came with the question, as Needs you has them; the result's are its own.
  const pictures = handoff?.pictures ?? [];
  const shown = atApproval ? pictures : [];
  const sentBackAt = [...item.events].reverse().find((e) => e.action === "send_back")?.created_at;
  const beforeSentBack = (at: string) => !!sentBackAt && at < sentBackAt;
  const oldResult = !!item.result && beforeSentBack(item.result.at);
  // What came with the result besides: each opens by itself.
  const attached = (item.result?.files ?? []).filter((f) => !shown.some((x) => x.id === f.id));
  // A file that's been replaced since is still shown, but nothing is decided by it.
  const current = new Set([...pictures, ...(item.result?.files ?? [])].map((f) => f.id));
  const approveMove = item.actions.find((m) => m.action === "approve");
  const sendBackMove = item.actions.find((m) => m.action === "send_back");
  // Agents that did the work; one that only handed on its person's decision didn't.
  const agents = workedOn(item.events);
  const trySendBack = () => {
    if (!sendBackMove) return;
    if (!note.trim()) reasonRef.current?.focus();
    else void run(sendBackMove, note);
  };

  approveKey.current = approveMove && !busy && !held && !offline ? () => void run(approveMove) : undefined;

  // On the approval card, or under the result while it's being read.
  const decide = (approveMove || sendBackMove) && (
    <div className="approval-card-foot" ref={decideRef}>
      {(reading !== null || looking) && err && <p className="error">{err}</p>}
      {sendBackMove && (
        <>
          <label htmlFor="why" className="sr-only">
            {t("What needs to change")}
          </label>
          <input
            id="why"
            ref={reasonRef}
            className="field sm"
            placeholder={t("What needs to change")}
            data-tip={
              handoff?.actor.kind === "agent"
                ? t("{agent} reads this as its next step", { agent: handoff.actor.name })
                : t("The agent reads this as its next step")
            }
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                trySendBack();
              }
              if (e.key === "Escape") {
                e.stopPropagation();
                // In a panel the focus stays there, so the next Esc closes it and not the record.
                const panel = e.currentTarget.closest<HTMLElement>("[role=dialog]");
                if (panel) panel.focus();
                else e.currentTarget.blur();
              }
            }}
          />
          <button className="btn" disabled={busy || held || offline} data-tip={offline ? t("Needs the server") : undefined} onClick={trySendBack}>
            {t("Send back")}
          </button>
        </>
      )}
      {item.outdated_ask && <span className="meta">{t("A newer result came after the question")}</span>}
      {approveMove && (
        <button
          className="btn primary"
          disabled={busy || held || offline}
          data-tip={offline ? t("Needs the server") : undefined}
          onClick={() => void run(approveMove)}
        >
          {t("Approve")} <kbd>⌘↵</kbd>
        </button>
      )}
    </div>
  );

  const pane = (
    <>
      <div className="prop-grid">
        <span className="meta">{t("Stage")}</span>
        <span>
          <StageIcon type={item.stage.type} />
          {named(item.stage.name)}
          <GoneQuietTag q={item.quiet} />
        </span>
        <span className="meta">{t("Priority")}</span>
        <span>
          <PriorityIcon p={item.priority} />
          {t(PRIORITY_LABEL[item.priority])}
        </span>
        <span className="meta">{t("Kind")}</span>
        <span>
          <KindChip kind={item.kind} name={item.kind_name} small />
        </span>
        <span className="meta">{t("Project")}</span>
        <span>
          <ProjectMark slug={item.project.slug} name={item.project.name} />
          {named(item.project.name)}
        </span>
        <span className="meta">{t("Captured by")}</span>
        <span>
          <Avatar p={item.created_by} size={16} />
          {item.created_by.name}
        </span>
        {agents.length > 0 && (
          <>
            <span className="meta prop-top">{t("Worked on by")}</span>
            <span className="prop-list">
              {agents.map((a) => (
                <span key={a.id}>
                  <Avatar p={a} size={16} />
                  {a.name}
                </span>
              ))}
            </span>
          </>
        )}
        <SkillsUsed used={item.skills_used} onOpen={onSkill} />
        {item.pickup?.session && (
          <>
            <span className="meta">{t("Session on")}</span>
            <span data-tip={`${item.pickup.session.folder}${item.pickup.session.branch ? ` · ${item.pickup.session.branch}` : ""}`}>
              <span className="clip">{item.pickup.session.host}</span>
            </span>
          </>
        )}
      </div>
      {item.links.length > 0 && (
        <>
          <div className="props-sep" />
          <span className="field-label">{t("Links")}</span>
          {item.links.map((l) => (
            <ExternalLink key={l.url} className="prop-link" url={l.url} tip={l.url}>
              <Icon name={linkIcon(l.url)} size={14} />
              <span>{l.title ?? l.url.replace(/^https?:\/\//, "")}</span>
            </ExternalLink>
          ))}
        </>
      )}
      {(item.related ?? []).length > 0 && (
        <>
          <div className="props-sep" />
          <span className="field-label">{t("Related")}</span>
          {item.related.map((r) => (
            <button key={r.key} className="prop-link" data-tip={r.result?.line ?? t("No result yet")} onClick={() => onRecord(r.number)}>
              <StageIcon type={r.stage.type} />
              <span>
                <span className="meta">{relationText(r.relation, r.outgoing)}</span> {r.key} {r.title}
              </span>
            </button>
          ))}
        </>
      )}
      <div className="for-agents">
        <b>{t("For agents")}</b>
        <span className="code">trail show {item.key} --json</span>
      </div>
    </>
  );

  return (
    <>
      {bar}
      <Detail key={item.number} pane={pane} open={paneOpen} onClose={closePane}>
        <div>
          <h1>{item.title}</h1>
          {/* With follow-ups, how all of it stands, while any of it isn't done. */}
          {item.piece && !item.piece.done && (
            <p className="hint piece-line">
              {plural(
                item.piece.members.length - 1,
                { one: "This and its {n} follow-up: {counts}", other: "This and its {n} follow-ups: {counts}" },
                { counts: pieceCounts(item.piece) },
              )}
            </p>
          )}
          {item.body.trim() && (
            <p className="desc">
              <Linked text={item.body} />
            </p>
          )}
        </div>

        {atApproval && (
          <section className="card approval-card" aria-label={t("Awaiting approval")}>
            <div className="approval-card-head">
              <StageIcon type="waiting" />
              <b>{approveMove || sendBackMove ? t("Needs your approval") : t("A person decides")}</b>
              <span className="meta">{named(item.stage.name)}</span>
              <AskWarned item={item} />
            </div>
            {handoff && (
              <div className="approval-card-body">
                <div className="who">
                  <Avatar p={handoff.actor} size={16} />
                  <b>{handoff.actor.name}</b>
                  <span className="meta">
                    {handoff.actor.owner
                      ? rich("for {person} · moved it here {time}", { person: handoff.actor.owner.name, time: <Time iso={handoff.created_at} /> })
                      : rich("moved it here {time}", { time: <Time iso={handoff.created_at} /> })}
                  </span>
                  <div className="grow" />
                  {item.result && <ReadButton r={item.result} onRead={() => setReading(item.result!.rev)} />}
                </div>
                {shown.length > 0 && <Shown n={item.number} meId={meId} files={shown} onOpen={(f) => setLooking({ files: shown, first: f, ask: true })} />}
                {(handoff.note || item.result) && (
                  <ReadBox label={t("What it's about")}>
                    {handoff.note && (
                      <p>
                        <Linked text={handoff.note} />
                      </p>
                    )}
                    {oldResult && <BeforeSentBack />}
                    {item.result && <ResultBody n={item.number} meId={meId} r={item.result} />}
                  </ReadBox>
                )}
                <Files n={item.number} meId={meId} files={attached} onOpen={(f) => setLooking({ files: attached, first: f, ask: true })} />
                {item.links.length > 0 && (
                  <div className="approval-open">
                    <ExternalLink className="chip" url={item.links.at(-1)!.url}>
                      <Icon name={linkIcon(item.links.at(-1)!.url)} size={12} />
                      {item.links.at(-1)!.title ?? linkLabel(item.links.at(-1)!.url)}
                    </ExternalLink>
                  </div>
                )}
              </div>
            )}
            {reading === null && !looking && decide}
          </section>
        )}

        {item.result && !(atApproval && handoff) && (
          <ResultCard
            n={item.number}
            meId={meId}
            r={item.result}
            before={oldResult}
            onRead={() => setReading(item.result!.rev)}
            onOpen={(f) => setLooking({ files: item.result!.files, first: f, ask: false })}
          />
        )}

        {item.changes && <ChangesCard c={item.changes} by={item.events.find((e) => e.data?.changes && e.created_at === item.changes?.at)?.actor.name} />}

        {err && <p className="error">{err}</p>}

        <section>
          <div className="activity-head">{t("Activity")}</div>
          <ol className="activity">
            {item.events.map((e) => {
              const anchor = decisionAnchor(e.id);
              const decision = e.type === "transition" && !!decisionKindOf(e);
              const trace = decision && grounds.has(anchor) ? traces?.byId.get(anchor) : undefined;
              return (
                <li key={e.id} id={decision ? anchor : undefined}>
                  <Avatar p={eventBy(e)} size={16} />
                  <div>
                    <EventLine
                      e={e}
                      project={capturedIn(item)}
                      onRead={setReading}
                      basis={decision ? { open: grounds.has(anchor), onToggle: () => toggleGrounds(anchor) } : undefined}
                    />
                    {relayed(e) && <PersonWords e={e} note={e.note} />}
                    {/* What's on the approval card isn't said again here. */}
                    {e.note &&
                      !(atApproval && e.id === handoff?.id) &&
                      (e.action === "send_back" ? (
                        <div className="note-card back">
                          <div className="note-label">{t("What needs to change")}</div>
                          <Linked text={e.note} />
                        </div>
                      ) : (
                        <div className="note-card">
                          <Linked text={e.note} />
                        </div>
                      ))}
                    {!(atApproval && e.id === handoff?.id) && (
                      <Files n={item.number} meId={meId} files={e.pictures} onOpen={(f) => setLooking({ files: e.pictures!, first: f, ask: false })} />
                    )}
                    <Files n={item.number} meId={meId} files={e.files} onOpen={(f) => setLooking({ files: e.files!, first: f, ask: false })} />
                    {trace && (
                      <DecisionBasis
                        d={trace}
                        n={item.number}
                        meId={meId}
                        onRead={setReading}
                        onOpen={(files, f) => setLooking({ files, first: f, ask: false })}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      </Detail>
      {reading !== null && item.result && (
        <ResultReader
          n={item.number}
          meId={meId}
          title={item.title}
          rev={reading}
          latest={item.result.rev}
          foot={atApproval && reading === item.result.rev && !looking ? decide : undefined}
          before={beforeSentBack}
          onVersion={setReading}
          onOpen={(f, files) => setLooking({ files, first: f, ask: false })}
          onClose={() => setReading(null)}
        />
      )}
      {looking && (
        <FilePreview
          key={looking.first.id}
          n={item.number}
          meId={meId}
          files={looking.files}
          first={looking.first}
          foot={looking.ask && looking.files.every((f) => current.has(f.id)) ? decide : undefined}
          onClose={() => setLooking(null)}
        />
      )}
    </>
  );
}
