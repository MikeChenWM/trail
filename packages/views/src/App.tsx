import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  OPEN_STAGE_TYPES,
  agentWork,
  STAGE_TYPES,
  pieceNews,
  skillTitle,
  type Piece,
  type PieceNews,
  type AgentInfo,
  type Item,
  type Kind,
  type LanguageTag,
  type Principal,
  type Project,
  type Skill,
  type StageType,
} from "@trail/core";
import { ApiError, LIST_LIMIT, api, getHost, movedText, onSignedInAsOther, setPerson, type Me, shownError } from "./api";
import { CaptureCard, type CaptureCardProps } from "./Capture";
import { forgetCapture, sendCaptures, type WaitingCapture } from "./outbox";
import {
  ApproveDevicePage,
  ApproveHereDialog,
  SignInLinkDialog,
  SignInLinkPage,
  SignInScreen,
  SigningIn,
  finishSignIn,
  signInLinkHere,
  takeSignInReturn,
} from "./SignIn";
import { isOffline, local } from "./local";
import { Icon, type IconName } from "./icons";
import { CommandPalette } from "./CommandPalette";
import { SettingsSheet, UpdateNote, serverAddress, settingsJumpsFor, useTeam } from "./Settings";
import { Starters, WelcomePage } from "./Welcome";
import { approvalKey, notifyApprovals, notifyPieces, notifyProposals } from "./notify";
import { HOME, HOME_ADDRESS, notHere, opened, usePlace, type Open, type ViewId } from "./place";
import { BriefSheet } from "./Brief";
import { chosenLanguage, msg, named, rich, setLanguage, t, useLanguage } from "./i18n";
import { SkillPage, SkillsPage } from "./Skills";
import { Avatar, Empty, ErrorBoundary, Menu, ProjectMark, RecordLink, Tooltips, LooksProvider, type Looks, type SettingsTarget } from "./ui";
import { AgentsView } from "./Agents";
import { BoardView, ListBar, ListView, NoRecords, VIEW_ICON, Wait, groupsFor, kindTabsFor, linkTo } from "./List";
import { ApprovalList, approvalGroups, readSeen, writeSeen, type Settled } from "./NeedsYou";
import { RecordPage } from "./Record";

const FINISHED_TYPES = STAGE_TYPES.filter((t) => !OPEN_STAGE_TYPES.includes(t));

/** What ⌘K can jump to besides records, projects and single settings. "settings" opens settings. */
const JUMP_VIEWS: { id: ViewId | "settings"; label: string; icon: IconName }[] = [
  { id: "needs-you", label: msg("Needs you"), icon: "inbox" },
  { id: "open", label: msg("All open"), icon: "issues" },
  { id: "finished", label: msg("Finished"), icon: "done" },
  { id: "agents", label: msg("Agents"), icon: "agent" },
  { id: "skills", label: msg("Skills"), icon: "skill" },
  { id: "settings", label: msg("Settings"), icon: "settings" },
];

/** The person signed in, at the foot of the side: their menu opens from it. */
export function AccountButton({ me, on, onClick }: { me: Me; on: boolean; onClick: () => void }) {
  return (
    <button className={`account${on ? " on" : ""}`} onClick={onClick} aria-haspopup="menu" aria-expanded={on}>
      <Avatar p={{ id: me.id, name: me.name, kind: me.kind, client: null }} size={18} />
      <span className="label">{me.name}</span>
    </button>
  );
}

/** What the side of the app shows: the workspace, where to go and how much is there, the projects, and the person (children). */
export function SideNav({
  open,
  view,
  workspace,
  projects,
  counts,
  onGo,
  onSettings,
  onJump,
  onCapture,
  children,
}: {
  open: boolean;
  view: ViewId;
  workspace: string;
  projects: Project[];
  /** fresh: something waiting is new since the person last looked, so the count keeps the accent. */
  counts: { approvals: number; fresh: boolean; open: number; working: number; skills: number; project: (slug: string) => number };
  onGo: (id: ViewId) => void;
  onSettings: () => void;
  onJump: () => void;
  onCapture: () => void;
  children?: ReactNode;
}) {
  const go = onGo;
  const openCount = (slug?: string) => (slug ? counts.project(slug) : counts.open);
  const approvalCount = counts.approvals;
  const nav = (id: ViewId, label: string, icon: IconName | null, trailing: ReactNode) => (
    <button key={id} className={`nav${view === id ? " on" : ""}`} onClick={() => go(id)}>
      {icon ? <Icon name={icon} /> : null}
      {id.startsWith("project:") &&
        (() => {
          const p = projects.find((p) => `project:${p.slug}` === id)!;
          return <ProjectMark slug={p.slug} name={p.name} />;
        })()}
      <span className="label">{label}</span>
      {trailing}
    </button>
  );
  return (
    <nav className={`side${open ? " open" : ""}`} aria-label={t("Navigation")}>
      <div className="ws-row">
        <button className="ws" onClick={onSettings} data-tip={t("Settings")}>
          <span className="ws-mark">{workspace.slice(0, 1).toUpperCase()}</span>
          <span>{workspace}</span>
        </button>
        <button className="ib" aria-label={t("Jump to (⌘K)")} data-tip={t("Jump to")} data-keys="⌘ K" onClick={onJump}>
          <Icon name="search" />
        </button>
        <button className="ib raised" aria-label={t("Capture a record (C)")} data-tip={t("Capture")} data-keys="C" onClick={onCapture}>
          <Icon name="compose" />
        </button>
      </div>
      {/* Only the places scroll: the person and a newer app stay at the foot, however many projects there are. */}
      <div className="side-list">
        {nav("needs-you", t("Needs you"), "inbox", approvalCount > 0 && <span className={counts.fresh ? "badge" : "badge seen"}>{approvalCount}</span>)}
        {nav("open", t("All open"), "issues", openCount() > 0 && <span className="n">{openCount()}</span>)}
        {nav("finished", t("Finished"), "done", null)}
        {nav("agents", t("Agents"), "agent", counts.working > 0 && <span className="n">{t("{n} working", { n: counts.working })}</span>)}
        {nav("skills", t("Skills"), "skill", counts.skills > 0 && <span className="n">{counts.skills}</span>)}
        {projects.length > 0 && <div className="sec">{t("Projects")}</div>}
        {projects.map((p) => nav(`project:${p.slug}`, named(p.name), null, openCount(p.slug) > 0 && <span className="n">{openCount(p.slug)}</span>))}
      </div>
      <div className="side-foot">{children}</div>
    </nav>
  );
}

// ---- capture --------------------------------------------------------------

function CreateDialog(props: CaptureCardProps) {
  // Clicking outside closes it as Esc does: a refused capture closed is dropped.
  const outside = () => {
    if (props.kept && props.meId) void forgetCapture(props.meId, props.kept.input.key);
    props.onClose(!!props.kept);
  };
  return (
    <div className="overlay" onMouseDown={outside}>
      <CaptureCard {...props} />
    </div>
  );
}

// ---- app ------------------------------------------------------------------

export interface AppProps {
  /**
   * Lets the host open a record from outside the page (e.g. a trail:// link).
   * Called once with the opener; returns an unsubscribe function.
   */
  subscribeOpen?: (open: (n: number) => void) => () => void;
}

function readLayout(): "list" | "board" {
  try {
    return localStorage.getItem("trail.layout") === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

/** Where the page is; an error in one place leaves the rest to go to. */
function Panel({ at, children }: { at: string; children: ReactNode }) {
  return (
    <div className="panel">
      <ErrorBoundary key={at}>{children}</ErrorBoundary>
    </div>
  );
}

/** Long enough to see what was decided, and where it went. */
const SETTLED_MS = 6000;

/** Why the server's answer is no use, in a line. */
function troubleWith(e: unknown): string {
  if (!(e instanceof ApiError)) return t("Trail couldn't read the server's answer.");
  if (e.status === 429) return t("Too many requests. Trying again shortly.");
  if (e.status >= 500) return t("Something is wrong at the server ({status}).", { status: String(e.status) });
  return e.code === "http_error" ? t("The server said no ({status}).", { status: String(e.status) }) : shownError(e);
}

export function App(props: AppProps = {}) {
  // Nothing shows until the screens' language is loaded, so no page flashes in English first.
  const language = useLanguage();
  if (!language) return null;
  return (
    <ErrorBoundary>
      <Trail {...props} language={language} />
    </ErrorBoundary>
  );
}

function Trail({ subscribeOpen, language }: AppProps & { language: LanguageTag }) {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  /** Why the skills couldn't be had; the records can be fine meanwhile. */
  const [skillsErr, setSkillsErr] = useState<string | null>(null);
  const known = useRef<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  // Back from Google: a one-time code to trade for this browser's token, or why it didn't work.
  const [signInReturn] = useState(takeSignInReturn);
  const [handingOff, setHandingOff] = useState(!!signInReturn.handoff);
  const [signInError, setSignInError] = useState(signInReturn.error);
  const [authFailed, setAuthFailed] = useState(() => !signInReturn.handoff && !getHost().hasCredentials());
  const [items, setItems] = useState<Item[]>([]);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  const [people, setPeople] = useState<Principal[]>([]);
  const [agentsErr, setAgentsErr] = useState<string | null>(null);
  /** The page itself, with nothing over it: where Back, a link and a notification lead. */
  const uncover = useCallback(() => {
    setSettings(false);
    setJumping(false);
    setCreating(false);
    setAbout(null);
    setNavOpen(false);
  }, []);
  const { place, go: goTo, close } = usePlace(me?.workspace.prefix, uncover);
  const { view } = place;
  const top = place.over.at(-1);
  const open = top && "record" in top ? top.record : null;
  const skill = top && "skill" in top ? top.skill : null;
  const [layout, setLayout] = useState<"list" | "board">(readLayout);
  const [kind, setKind] = useState<Kind | "all">("all");
  const [jumping, setJumping] = useState(false);
  /** Settings sit over the page: false when closed, otherwise the setting ⌘K jumped to (or null). */
  const [settings, setSettings] = useState<SettingsTarget | false>(false);
  /** The record, or the skill, opened to be sent back. */
  const [sendBack, setSendBack] = useState<number | null>(null);
  const [sendBackSkill, setSendBackSkill] = useState<string | null>(null);
  /** Decisions just made: each stays a moment where the record was. */
  const [settled, setSettled] = useState<Settled[]>([]);
  /** The project whose brief is being read. */
  const [about, setAbout] = useState<string | null>(null);
  /** The record a decision led to, while it's the one open. */
  const [led, setLed] = useState<number | null>(null);
  /** A decision that didn't go through, after its page was left. */
  const [failed, setFailed] = useState<{ key: string; why: string } | null>(null);
  /** What was just captured, until it's been seen: `elsewhere`, it waited offline and its project was gone. */
  const [captured, setCaptured] = useState<{ key: string; number: number; elsewhere?: string } | null>(null);
  /** A capture that waited on this device and the server refused, open again in the card. */
  const [keptCapture, setKeptCapture] = useState<WaitingCapture | null>(null);
  /** It waits on this device until the server answers. */
  const [savedHere, setSavedHere] = useState(false);
  const sending = useRef(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [accountMenu, setAccountMenu] = useState(false);
  // Phones: the sidebar is a drawer.
  const [navOpen, setNavOpen] = useState(false);
  const [linkDialog, setLinkDialog] = useState<{ kind: "device" | "invite" | "reset"; person?: { id: string; name: string } } | null>(null);
  // The web app has two sign-in pages; the desktop app (file://) never routes. /signin without a link is
  // where "Get started" leads: signing in, or Trail itself for someone already in.
  const [route, setRoute] = useState(() => {
    if (!location.protocol.startsWith("http")) return "/";
    if (location.pathname !== "/signin" || signInLinkHere()) return location.pathname;
    if (getHost().hasCredentials()) history.replaceState(null, "", HOME_ADDRESS);
    return "/";
  });
  const home = useCallback(() => {
    history.replaceState(null, "", HOME_ADDRESS);
    setRoute("/");
  }, []);

  // Open and finished items are fetched separately so finished ones can never push open ones out
  // of the limit; `cut` remembers which half the server truncated.
  const [cut, setCut] = useState({ open: false, done: false });
  // Local first: show what this device kept at once, then refresh from the server in the background.
  /** Whose records the server has sent at least once. */
  const [loaded, setLoaded] = useState<string | null>(null);
  /** Whose records are on screen, from the server or from what this device kept: what's empty is really empty. */
  const [ready, setReady] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  /** Why the server's last answer was no use, though it can be reached. */
  const [trouble, setTrouble] = useState<string | null>(null);
  /** Goes up with every look at the server. */
  const [beat, setBeat] = useState(0);
  const turns = useRef({ started: 0, shown: 0 });
  const meId = useRef<string | null>(null);
  /** Goes up whenever who is signed in changes; answers to calls made before that are dropped. */
  const session = useRef(0);

  /** Nothing of the person before stays on screen. */
  const clearScreen = useCallback(() => {
    session.current++;
    meId.current = null;
    setPerson(null);
    setMe(null);
    setItems([]);
    setPieces([]);
    setProjects([]);
    setAgents(null);
    setPeople([]);
    setSkills(null);
    setSkillsErr(null);
    setAgentsErr(null);
    setLoaded(null);
    setReady(null);
    setTrouble(null);
    setCut({ open: false, done: false });
    setKind("all");
    setCursor(null);
    setSendBack(null);
    setSendBackSkill(null);
    setSettled([]);
    setAbout(null);
    setCaptured(null);
    setFailed(null);
    setLed(null);
    setSettings(false);
    setJumping(false);
    setCreating(false);
    setAccountMenu(false);
    setLinkDialog(null);
  }, []);

  const show = useCallback((id: string) => {
    meId.current = id;
    setPerson(id);
  }, []);

  /** Someone just signed in here, maybe not the person who was. They land on the address that was asked for. */
  const signedIn = useCallback(async () => {
    if (location.pathname === "/signin") history.replaceState(null, "", HOME_ADDRESS);
    clearScreen();
    setOffline(false);
    await local.forgetMe();
    setSignInError(null);
    setAuthFailed(false);
    setHandingOff(false);
  }, [clearScreen]);

  const showLocal = useCallback(async (id: string) => {
    const [open, done, projects, agents, skills, people] = await Promise.all([
      local.read<Item[]>(id, "open"),
      local.read<Item[]>(id, "finished"),
      local.read<Project[]>(id, "projects"),
      local.read<AgentInfo[]>(id, "agents"),
      local.read<Skill[]>(id, "skills"),
      local.read<Principal[]>(id, "people"),
    ]);
    if (meId.current !== id) return;
    if (open || done) setItems((cur) => (cur.length ? cur : [...(open ?? []), ...(done ?? [])]));
    if (open && projects) setReady(id);
    if (projects) setProjects((cur) => (cur.length ? cur : projects));
    if (agents) setAgents((cur) => cur ?? agents);
    if (skills) setSkills((cur) => cur ?? skills);
    if (people) setPeople((cur) => (cur.length ? cur : people));
  }, []);

  // What waited on this device goes out once the server answers (outbox.ts, the CLI's policy too): each sent one is
  // said, and one the server refused opens in the capture card with why.
  const drain = useRef(async (id: string) => {});
  drain.current = async (id: string) => {
    if (sending.current) return;
    sending.current = true;
    try {
      const { sent, refused } = await sendCaptures(id);
      const last = sent.at(-1);
      if (last) {
        setSavedHere(false);
        setCaptured({ key: last.item.key, number: last.item.number, ...(last.elsewhere ? { elsewhere: last.item.project.name } : {}) });
        void refresh();
      }
      if (refused[0] && !creating) {
        setKeptCapture(refused[0]);
        setCreating(true);
      }
    } finally {
      sending.current = false;
    }
  };

  const refresh = useCallback(async () => {
    let mine = session.current;
    const turn = ++turns.current.started;
    // Also when a later look has answered already: its answer is the newer one.
    const stale = () => session.current !== mine || turn < turns.current.shown;
    try {
      const me = await api.me();
      if (stale()) return;
      if (meId.current !== me.id) {
        if (meId.current) {
          clearScreen();
          goTo(HOME, "replace");
        }
        mine = session.current;
        show(me.id);
        void showLocal(me.id);
      }
      setMe(me);
      void local.setMe(me);
      // Pieces come with the records, so an approval in one is never told on its own before they're known.
      const [open, done, projects] = await Promise.all([api.list(OPEN_STAGE_TYPES.join(","), true), api.list(FINISHED_TYPES.join(",")), api.projects()]);
      if (stale()) return;
      turns.current.shown = turn;
      setLoaded(me.id);
      setReady(me.id);
      setTrouble(null);
      setBeat((b) => b + 1);
      setItems([...open.items, ...done.items]);
      setPieces(open.pieces);
      setCut({ open: open.hasMore, done: done.hasMore });
      setProjects(projects);
      setOffline(false);
      void drain.current(me.id);
      void local.write(me.id, "open", open.items);
      void local.write(me.id, "finished", done.items);
      void local.write(me.id, "projects", projects);
      api.skills().then(
        (k) => {
          if (stale()) return;
          setSkills(k);
          setSkillsErr(null);
          // The agents on this Mac hear of a skill as soon as it's approved or turned off.
          const now = k.map((x) => `${x.id}:${x.version}:${x.on}`).join();
          if (now !== known.current) getHost().skillsChanged?.();
          known.current = now;
          void local.write(me.id, "skills", k);
        },
        (e) => {
          if (stale()) return;
          setSkillsErr(isOffline(e) ? t("Can't reach the server.") : troubleWith(e));
        },
      );
      api.principals().then(
        ({ people, agents }) => {
          if (stale()) return;
          const p = [...people, ...agents];
          setPeople(p);
          void local.write(me.id, "people", p);
          setAgents(agents);
          setAgentsErr(null);
          void local.write(me.id, "agents", agents);
        },
        (e) => {
          if (!stale()) setAgentsErr(shownError(e));
        },
      );
    } catch (e) {
      if (stale()) return;
      if (e instanceof ApiError && e.status === 401) setAuthFailed(true);
      else if (isOffline(e)) {
        setOffline(true);
        setTrouble(null);
      } else if (!(e instanceof ApiError && e.code === "signed_in_as_other")) {
        setOffline(false);
        setTrouble(troubleWith(e));
      }
    }
  }, [clearScreen, show, showLocal, goTo]);

  // Signed in as someone else in another tab or window: show them.
  useEffect(() => onSignedInAsOther(() => void refresh()), [refresh]);

  useEffect(() => {
    if (!signInReturn.handoff) return;
    finishSignIn(signInReturn.handoff).then(
      () => void signedIn(),
      (e: Error) => {
        setSignInError(shownError(e));
        setHandingOff(false);
        setAuthFailed(true);
      },
    );
  }, [signInReturn, signedIn]);

  useEffect(() => {
    // Nothing to show yet while signing in, and the sign-in link page may be about to change who it is.
    if (authFailed || handingOff || route === "/signin") return;
    // Show the last signed-in person's data before the server answers.
    const mine = session.current;
    void local.lastMe<Me>().then((m) => {
      if (!m || meId.current || session.current !== mine) return;
      show(m.id);
      setMe((cur) => cur ?? m);
      void showLocal(m.id);
    });
    void refresh();
    // Agents change things behind our back: refresh in the background and whenever Trail comes back
    // into view or the network returns.
    const tick = () => void refresh();
    const t = setInterval(tick, 20_000);
    window.addEventListener("focus", tick);
    window.addEventListener("online", tick);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", tick);
      window.removeEventListener("online", tick);
    };
  }, [authFailed, handingOff, route, refresh, show, showLocal]);

  // The place as it is when something is opened, whenever that is.
  const at = useRef(place);
  at.current = place;
  const openRecord = useCallback(
    (n: number, how: { sendBack?: boolean; listed?: boolean; instead?: boolean } = {}) => {
      const { view, over } = at.current;
      const o: Open = { record: n, ...(how.listed ? { listed: true } : {}) };
      setSendBack(how.sendBack ? n : null);
      setLed(null);
      // Stepping through a list takes the place of the record before, so Back leads to the list.
      goTo({ view, over: how.instead ? [...over.slice(0, -1), o] : [o] }, how.instead ? "replace" : "push");
    },
    [goTo],
  );
  /** Over what's open, which closing it leads back to. */
  const openOver = useCallback((o: Open) => goTo(opened(at.current, o)), [goTo]);
  const openSkill = useCallback(
    (id: string, sendBack?: boolean) => {
      setSendBackSkill(sendBack ? id : null);
      openOver({ skill: id });
    },
    [openOver],
  );
  useEffect(() => {
    if (open) setCursor(open);
  }, [open]);

  // Back from a record, the list is where it was left.
  const listed = !top;
  useEffect(() => {
    if (listed && at.current.view !== "agents") document.querySelector(".scroll .row.sel, .board .bcard.sel")?.scrollIntoView({ block: "nearest" });
  }, [listed]);

  // Each decision's line goes by itself.
  const settle = useCallback(
    (item: Item, word: Settled["word"]) => setSettled((cur) => [...cur.filter((s) => s.item.number !== item.number), { item, word, at: Date.now() }]),
    [],
  );
  useEffect(() => {
    if (!settled.length) return;
    const t = setTimeout(() => setSettled((cur) => cur.filter((s) => Date.now() - s.at < SETTLED_MS)), Math.max(0, settled[0]!.at + SETTLED_MS - Date.now()));
    return () => clearTimeout(t);
  }, [settled]);
  useEffect(() => {
    if (!failed) return;
    const t = setTimeout(() => setFailed(null), 2 * SETTLED_MS);
    return () => clearTimeout(t);
  }, [failed]);
  const onFailed = useCallback((key: string, why: string) => setFailed({ key, why }), []);
  /** The server's answer to a decision is newer than the list it was made from. */
  const took = useCallback((now: Item) => setItems((cur) => cur.map((i) => (i.number === now.number ? { ...i, ...now } : i))), []);
  useEffect(() => {
    if (!captured) return;
    const t = setTimeout(() => setCaptured(null), SETTLED_MS);
    return () => clearTimeout(t);
  }, [captured]);
  useEffect(() => {
    if (!savedHere) return;
    const t = setTimeout(() => setSavedHere(false), SETTLED_MS);
    return () => clearTimeout(t);
  }, [savedHere]);

  // Until there are teams, every approval is the person's: it counts, notifies and gets buttons for anyone signed in as one.
  const humanHere = me?.kind === "human";
  const mayApprove = useCallback(() => humanHere, [humanHere]);
  const isSettled = useCallback((i: Item) => settled.some((s) => s.item.number === i.number), [settled]);
  const waiting = useMemo(() => items.filter((i) => i.stage.type === "waiting" && !isSettled(i)), [items, isSettled]);
  const waitingSkills = useMemo(() => (humanHere ? (skills ?? []).filter((s) => s.proposal) : []), [humanHere, skills]);
  const mine = useMemo(() => (humanHere ? waiting : []), [waiting, humanHere]);
  const approvalCount = authFailed ? 0 : mine.length + waitingSkills.length;

  // Something new waits in Needs you since this person last looked there: its count says so, small and in
  // place, the same in the browser and the app, until they look. Kept on this device across reloads; until
  // they've looked there on a device, all of it is new.
  const waitKeys = useMemo(() => [...mine.map(approvalKey), ...waitingSkills.map((s) => `skill:${s.proposal!.id}`)], [mine, waitingSkills]);
  const [seenWaiting, setSeenWaiting] = useState<{ me: string; keys: string[] } | null>(null);
  useEffect(() => {
    if (!me || me.kind !== "human" || loaded !== me.id || (!skills && !skillsErr)) return;
    const seen = seenWaiting?.me === me.id ? seenWaiting : (readSeen(me.id) ?? { me: me.id, keys: [] });
    const looking = view === "needs-you" && document.visibilityState === "visible" && document.hasFocus();
    if (!looking) {
      if (seen !== seenWaiting) setSeenWaiting(seen);
      return;
    }
    if (seen.keys.length === waitKeys.length && waitKeys.every((k) => seen.keys.includes(k))) {
      if (seen !== seenWaiting) setSeenWaiting(seen);
      return;
    }
    const now = { me: me.id, keys: waitKeys };
    setSeenWaiting(now);
    writeSeen(now);
  }, [me, loaded, skills, skillsErr, view, waitKeys, seenWaiting, beat]);
  const freshWaiting = !!seenWaiting && seenWaiting.me === me?.id && waitKeys.some((k) => !seenWaiting.keys.includes(k));

  // How many wait on this person, where it shows without looking: the tab, the desktop app's icon.
  useEffect(() => {
    if (location.protocol.startsWith("http")) document.title = approvalCount ? `(${approvalCount}) Trail` : "Trail";
    if (ready || !me) getHost().setBadge?.(approvalCount);
  }, [approvalCount, ready, me]);

  // Where the person is, as this device's clock says: their agents on machines of their own (a server in
  // UTC) show and hand on times on it. Said only when it changed, so a page load writes nothing.
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (me?.kind !== "human" || offline || !zone || me.time_zone === undefined || me.time_zone === zone) return;
    void api.setTimeZone(zone).catch(() => undefined);
  }, [me?.id, me?.kind, me?.time_zone, offline]);

  // The desktop app looks for agent tools on this Mac (Claude, Codex, …) and gives each Trail's rules, so it
  // uses Trail from its next task. A tool is an agent here once it signs in or does something: until then
  // it's only in `trail rules`. Again whenever Agents opens, for a tool installed since.
  const looked = useRef<string | null>(null);
  useEffect(() => {
    const host = getHost();
    if (me?.kind !== "human" || offline || !host.agentTools || (view !== "agents" && looked.current === me.id)) return;
    looked.current = me.id;
    void host.agentTools().catch(() => undefined);
    // Runs once per sign-in, and again on opening Agents.
  }, [me?.id, me?.kind, offline, view]);

  // Approvals that start waiting on this person while Trail is out of sight become system notifications. The
  // first look after signing in (or switching person) only notes what is already waiting. An approval in a piece
  // of work isn't told on its own: the piece is, once nothing in it moves any more or something in it is stuck.
  const seenApprovals = useRef<{ me: string; keys: Set<string>; skills: boolean; pieces: Map<number, Piece> } | null>(null);
  useEffect(() => {
    // Skills come a moment after the rest; what waits isn't known until they have, or couldn't be had.
    if (!me || me.kind !== "human" || offline || loaded !== me.id || (!skills && !skillsErr)) return;
    const keys = new Set([...mine.map(approvalKey), ...waitingSkills.map((s) => `skill:${s.proposal!.id}`)]);
    const before = seenApprovals.current?.me === me.id ? seenApprovals.current : null;
    seenApprovals.current = { me: me.id, keys, skills: !!skills, pieces: new Map(pieces.map((p) => [p.root.number, p])) };
    if (!before) return;
    const inPiece = new Set(pieces.flatMap((p) => p.members.map((m) => m.number)));
    notifyPieces(
      pieces.flatMap((p): PieceNews[] => {
        const news = pieceNews(before.pieces.get(p.root.number), p);
        return news ? [news] : [];
      }),
      (n) => {
        uncover();
        if (n === null) goTo(HOME);
        else openRecord(n);
      },
    );
    notifyProposals(
      waitingSkills
        .filter((s) => before.skills && !before.keys.has(`skill:${s.proposal!.id}`))
        .map((s) => ({
          title: s.proposal!.change ? t("Change a skill: {skill}", { skill: skillTitle(s) }) : t("New skill: {skill}", { skill: skillTitle(s) }),
          by: s.proposal!.by.name,
        })),
      () => {
        uncover();
        goTo(HOME);
      },
    );
    notifyApprovals(
      mine.filter((i) => !before.keys.has(approvalKey(i)) && !inPiece.has(i.number)),
      (n) => {
        uncover();
        if (n === null) goTo(HOME);
        else openRecord(n);
      },
    );
  }, [mine, waitingSkills, pieces, skills, skillsErr, me, loaded, offline, openRecord, goTo, uncover]);

  useEffect(() => {
    if (!subscribeOpen) return;
    return subscribeOpen((n) => {
      refresh();
      uncover();
      openRecord(n);
    });
  }, [subscribeOpen, refresh, openRecord, uncover]);

  useEffect(() => {
    try {
      localStorage.setItem("trail.layout", layout);
    } catch {
      /* ignore */
    }
  }, [layout]);

  // The screens speak the person's language once they're known. Not said yet: the one this device shows by
  // choice (the site page they came from), else the browser's.
  const theirs = me?.kind === "human" ? (me.language?.tag ?? null) : undefined;
  useEffect(() => {
    if (theirs !== undefined) void setLanguage(theirs ?? chosenLanguage());
  }, [theirs]);

  // Asked once, before anything else, of a person the server says hasn't been; one welcomed before
  // languages is asked only that.
  const welcoming = me?.kind === "human" && (me.welcomed === false || me.language === null) && !offline;
  // Nothing recorded anywhere yet: what to say to an agent takes the empty view's place.
  const nothingYet = me?.kind === "human" && loaded === me.id && !items.length;

  // The first record takes the sentences' place: show it, wherever it landed.
  const wasNothing = useRef(false);
  useEffect(() => {
    if (wasNothing.current && !nothingYet && items.length && view === "needs-you" && !at.current.over.length && !items.some((i) => i.stage.type === "waiting"))
      goTo({ view: "open", over: [] }, "replace");
    wasNothing.current = nothingYet;
  }, [nothingYet, items, view, goTo]);

  // Views that list records: they get kind tabs, search and the list/board switch.
  const listView = view !== "agents" && view !== "needs-you" && view !== "skills";
  const project = view.startsWith("project:") ? projects.find((p) => `project:${p.slug}` === view) : undefined;
  const types: readonly StageType[] = view === "finished" ? FINISHED_TYPES : project ? STAGE_TYPES : OPEN_STAGE_TYPES;
  const title =
    view === "needs-you"
      ? t("Needs you")
      : view === "finished"
        ? t("Finished")
        : view === "open"
          ? t("All open")
          : view === "agents"
            ? t("Agents")
            : view === "skills"
              ? t("Skills")
              : project
                ? named(project.name)
                : view.slice("project:".length);

  const inView = useMemo(() => items.filter((i) => types.includes(i.stage.type) && (!project || i.project.slug === project.slug)), [items, types, project]);
  // The language too: kind and stage names Trail gave are shown in it (named).
  const kindTabs = useMemo(() => kindTabsFor(inView, project), [inView, project, language]);
  const filtering = listView && kind !== "all" && kindTabs.some(([k]) => k === kind);
  const visible = useMemo(() => (filtering ? inView.filter((i) => i.kind === kind) : inView), [inView, filtering, kind]);

  const groups = useMemo(
    () => (view === "needs-you" ? approvalGroups([...mine, ...settled.map((s) => s.item)], projects, pieces) : groupsFor(visible, project, layout, types)),
    [view, mine, settled, visible, projects, pieces, project, layout, types, language],
  );

  // Keyboard order follows what is on screen.
  const order = useMemo(
    () => groups.flatMap((g) => g.rows.filter((i) => view !== "needs-you" || !isSettled(i))).map((i) => i.number),
    [groups, view, isSettled],
  );

  // What each agent is on, as the CLI says it: work that has gone quiet isn't work going on.
  const work = useCallback((a: AgentInfo) => agentWork(a, items), [items]);
  const busyAgents = (agents ?? []).filter((a) => work(a).working);

  const looks = useMemo<Looks>(() => ({ projects, people: me ? [{ id: me.id, avatar: me.avatar }, ...people] : people }), [projects, people, me]);

  const step = useCallback(
    (dir: 1 | -1) => {
      const idx = open === null ? -1 : order.indexOf(open);
      const next = order[Math.min(Math.max(idx + dir, 0), order.length - 1)];
      if (next !== undefined && next !== open) openRecord(next, { listed: true, instead: open !== null });
    },
    [open, order, openRecord],
  );

  /** A decision made from Needs you leads to the next one that's this person's, or back to the list. */
  function decided(n: number, word: Settled["word"], now: Item) {
    const item = items.find((i) => i.number === n);
    if (item && view === "needs-you") settle(item, word);
    took(now);
    // Whatever they went to while it was on its way is where they stay.
    const { view: here, over } = at.current;
    const only = over.length === 1 ? over[0] : undefined;
    if (here !== "needs-you" || !only || !("record" in only) || only.record !== n || !only.listed) return;
    const list = order.filter((x) => mine.some((i) => i.number === x));
    const rest = list.filter((x) => x !== n);
    const next = rest.find((x) => list.indexOf(x) > list.indexOf(n)) ?? rest[0];
    if (next === undefined) return close();
    openRecord(next, { listed: true, instead: true });
    setLed(next);
  }
  const onDecided = useRef(decided);
  onDecided.current = decided;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (welcoming || e.defaultPrevented) return;
      if (e.key === "k" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setJumping((v) => !v);
        return;
      }
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [role=dialog], [role=menu]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "c") {
        e.preventDefault();
        setCreating(true);
      } else if (e.key === "/") {
        e.preventDefault();
        setJumping(true);
      } else if (e.key === "b" && !top && listView) setLayout((l) => (l === "list" ? "board" : "list"));
      else if (e.key === "Escape") {
        if (navOpen) setNavOpen(false);
        else close();
      } else if (e.key === "j" || e.key === "k" || e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const down = e.key === "j" || e.key === "ArrowDown";
        if (open !== null) return step(down ? 1 : -1);
        if (top) return;
        const idx = cursor === null ? -1 : order.indexOf(cursor);
        const next = order[Math.min(Math.max(idx + (down ? 1 : -1), 0), order.length - 1)];
        if (next !== undefined) {
          setCursor(next);
          const row = document.querySelector<HTMLElement>(`[data-n="${next}"]`);
          row?.scrollIntoView({ block: "nearest" });
          // The focus goes along, so Enter is the row's own.
          row?.focus({ preventScroll: true });
        }
      } else if (e.key === "Enter" && !e.defaultPrevented && t === document.body && cursor !== null && !top) openRecord(cursor, { listed: true });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The desktop app's menu: Settings…, once someone is in.
  const inside = !!me && !authFailed && !welcoming;
  // `trail login` on this Mac, for the person on screen to approve (the desktop app).
  const [approveHere, setApproveHere] = useState<string | null>(null);
  // Invites, members and passwords, on a server of one's own; not on the cloud.
  const team = useTeam(me?.id);
  useEffect(() => (inside ? getHost().onApproveHere?.(setApproveHere) : undefined), [inside]);
  useEffect(() => {
    if (!inside) return;
    return getHost().onMenu?.(() => setSettings((cur) => cur || null));
  }, [inside]);

  if (route === "/signin")
    return (
      <SignInLinkPage
        onSignedIn={async () => {
          await signedIn();
          setRoute("/");
        }}
      />
    );
  if (handingOff) return <SigningIn />;
  // A newer app is said before signing in too, where the sidebar isn't (the welcome says it above its buttons).
  if (authFailed)
    return (
      <>
        <SignInScreen error={signInError} onDone={() => void signedIn()} note={route === "/device" ? t("Sign in, then approve the code.") : undefined} />
        <UpdateNote alone />
      </>
    );
  if (route === "/device") return <ApproveDevicePage onDone={home} />;
  if (welcoming)
    return (
      <>
        <Tooltips />
        <WelcomePage key={me!.id} me={me!} agents={agents} onDone={refresh} />
      </>
    );

  function go(v: ViewId) {
    setNavOpen(false);
    setSettings(false);
    goTo({ view: v, over: [] });
    setCursor(null);
  }
  function openSettings(id?: string) {
    setNavOpen(false);
    setSettings((cur) => (id ? { id, seq: (cur ? cur.seq : 0) + 1 } : cur || null));
  }

  const openCount = (slug?: string) => items.filter((i) => OPEN_STAGE_TYPES.includes(i.stage.type) && (!slug || i.project.slug === slug)).length;
  // What agents can read, as listed on the page: one that's off still counts, a first proposal doesn't yet.
  const skillCount = (skills ?? []).filter((s) => s.version > 0).length;
  const shownSkill = skills?.find((s) => s.id === skill);
  const wsName = me?.workspace.name ?? "Trail";
  function signOut() {
    host.signOut?.();
    // Forget what this device kept for them.
    void local.clear();
    clearScreen();
    goTo(HOME, "replace");
    setAuthFailed(true);
  }
  const host = getHost();
  // What's open leads back to what it was opened over: a record, a skill, or the list.
  const under = place.over.at(-2);
  const underRecord = under && "record" in under ? items.find((i) => i.number === under.record) : undefined;
  const underSkill = under && "skill" in under ? skills?.find((s) => s.id === under.skill) : undefined;
  const backTo = !under ? (
    <>
      {project ? <ProjectMark slug={project.slug} name={project.name} /> : VIEW_ICON[view] && <Icon name={VIEW_ICON[view]} />}
      {title}
    </>
  ) : "skill" in under ? (
    <>
      <Icon name="skill" />
      {underSkill ? skillTitle(underSkill) : t("Skill")}
    </>
  ) : (
    (underRecord?.key ?? t("Record"))
  );
  /** In place, beside the person's name: why what's on screen may be behind. */
  // Trail on this computer, in the desktop app: nobody signed in to an account.
  const here = !!host.place?.()?.local;
  // A copy from before the workspace moved to another Trail: only to read, and it says where it went.
  const moved = !offline && me?.moved ? movedText(me.moved.to) : null;
  const behind = offline ? t("Offline") : moved ? t("Moved") : trouble || skillsErr ? t("Can't update") : "";
  const whyBehind = offline ? t("Can't reach the server. Showing what this device saved.") : (moved ?? trouble ?? skillsErr);
  const waitWhy = offline ? t("Can't reach the server.") : (trouble ?? (ready && view === "needs-you" ? skillsErr : null));
  const isKnown = !!me && ready === me.id;

  const page = (
    <div className="app">
      <Tooltips />
      {navOpen && <div className="side-scrim" onClick={() => setNavOpen(false)} />}
      <SideNav
        open={navOpen}
        view={view}
        workspace={wsName}
        projects={projects}
        counts={{ approvals: approvalCount, fresh: freshWaiting, open: openCount(), working: busyAgents.length, skills: skillCount, project: openCount }}
        onGo={go}
        onSettings={() => openSettings()}
        onJump={() => (setNavOpen(false), setJumping(true))}
        onCapture={() => (setNavOpen(false), setCreating(true))}
      >
        <UpdateNote />
        {(me || behind) && (
          <div className="account-row">
            {me && <AccountButton me={me} on={accountMenu} onClick={() => setAccountMenu((v) => !v)} />}
            {here && !behind && (
              // On this computer, with no account: signing in is always a click away, and says what it adds.
              <button className="conn" data-tip={t("Sign in to use it on your phone and other devices")} onClick={() => openSettings("server")}>
                {t("Sign in")}
              </button>
            )}
            {behind && (
              <button className="conn" aria-haspopup="menu" aria-expanded={accountMenu} data-tip={whyBehind} onClick={() => setAccountMenu((v) => !v)}>
                <i />
                {behind}
              </button>
            )}
            {accountMenu && (
              <Menu label={t("Account")} onClose={() => setAccountMenu(false)} place="above-start">
                <div className="mi-label">{serverAddress().replace(/^https?:\/\//, "")}</div>
                {behind && <div className="mi-note">{whyBehind}</div>}
                <div className="sep" />
                <button
                  className="mi"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenu(false);
                    openSettings();
                  }}
                >
                  <Icon name="settings" size={14} />
                  {t("Settings")}
                </button>
                {here ? (
                  <button
                    className="mi"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenu(false);
                      openSettings("server");
                    }}
                  >
                    <Icon name="globe" size={14} />
                    {t("Sign in")}
                  </button>
                ) : (
                  host.signOut && (
                    <button className="mi" role="menuitem" onClick={signOut}>
                      <Icon name="signout" size={14} />
                      {t("Sign out")}
                    </button>
                  )
                )}
              </Menu>
            )}
          </div>
        )}
      </SideNav>

      <Panel at={`${view}:${!top ? "" : "record" in top ? (top.record || top.key) : top.skill}`}>
        {top && !me ? (
          <Wait why={waitWhy} />
        ) : skill && !shownSkill ? (
          <>
            <header className="bar">
              <button className="crumb" onClick={close} data-tip={t("Back")} data-keys="Esc">
                {backTo}
              </button>
            </header>
            {skills ? (
              <Empty
                title={t("This skill isn't in your list.")}
                hint={
                  <button className="btn" onClick={() => go("skills")}>
                    {t("Go to Skills")}
                  </button>
                }
              />
            ) : (
              <Wait why={skillsErr ?? waitWhy} />
            )}
          </>
        ) : shownSkill ? (
          <SkillPage
            key={shownSkill.id}
            s={shownSkill}
            meId={me?.id}
            projects={projects}
            canDecide={humanHere}
            offline={offline}
            beat={beat}
            sendBack={sendBackSkill === shownSkill.id}
            back={backTo}
            onClose={close}
            onChanged={refresh}
            onRecord={(n) => openOver({ record: n })}
          />
        ) : open !== null && top && "record" in top ? (
          <RecordPage
            onSkill={(id) => openOver({ skill: id })}
            onRecord={(r) => openRecord(r)}
            key={top.record || top.key}
            n={open}
            asked={top.key ?? (me ? `${me.workspace.prefix}-${open}` : String(open))}
            foreign={!!me && notHere(top, me.workspace.prefix, me.workspace.former_prefixes)}
            me={me}
            beat={beat}
            back={backTo}
            sendBack={sendBack === open}
            position={order.includes(open) ? { index: order.indexOf(open), total: order.length } : null}
            settled={settled.filter((s) => s.item.number !== open).at(-1)}
            offline={offline}
            onClose={close}
            onHome={() => go("needs-you")}
            onStep={step}
            onChanged={refresh}
            hold={led === open}
            onDecided={(word, now) => onDecided.current(now.number, word, now)}
            onFailed={onFailed}
          />
        ) : (
          <>
            <ListBar
              approvals={approvalCount}
              view={view}
              title={title}
              project={project}
              tabs={listView ? kindTabs : []}
              kind={filtering ? kind : "all"}
              onKind={(k) => setKind(k as Kind | "all")}
              layout={listView ? layout : null}
              onLayout={setLayout}
              onMenu={() => setNavOpen(true)}
              fresh={freshWaiting}
            >
              {project?.brief && (
                <button className="crumb sm" aria-label={t("About {project}", { project: named(project.name) })} onClick={() => setAbout(project.slug)}>
                  <Icon name="doc" size={14} />
                  <span className="crumb-word">{t("About")}</span>
                </button>
              )}
            </ListBar>
            {listView && types.some((t) => OPEN_STAGE_TYPES.includes(t)) && cut.open && (
              <p className="notice">{t("Showing the {n} highest-priority open records.", { n: LIST_LIMIT })}</p>
            )}
            {listView && types.some((t) => !OPEN_STAGE_TYPES.includes(t)) && cut.done && (
              <p className="notice">{t("Showing the {n} most recently finished.", { n: LIST_LIMIT })}</p>
            )}
            {view === "agents" ? (
              <AgentsView
                me={me}
                agents={agents}
                work={work}
                error={agentsErr ?? waitWhy}
                onOpen={(n) => openRecord(n)}
                onDeleted={(id) => setAgents((cur) => cur?.filter((x) => x.id !== id) ?? cur)}
              />
            ) : view === "skills" ? (
              <SkillsPage
                skills={skills}
                wait={<Wait why={skillsErr ?? waitWhy} />}
                projects={projects}
                canSwitch={humanHere}
                offline={offline}
                onOpen={(id) => openOver({ skill: id })}
                onChanged={refresh}
              />
            ) : !isKnown || (view === "needs-you" && !skills && !approvalCount && !settled.length) ? (
              <Wait why={waitWhy} />
            ) : view.startsWith("project:") && !project ? (
              <Empty
                title={t("No project {project} in this workspace.", { project: title })}
                hint={
                  <button className="btn" onClick={() => go("needs-you")}>
                    {t("Go to Needs you")}
                  </button>
                }
              />
            ) : nothingYet && !waitingSkills.length ? (
              <Starters key={me!.id} job={me!.job ?? null} agents={agents} offline={offline} onWait={refresh} onSetUp={() => openSettings("cli")} />
            ) : view === "needs-you" ? (
              <ApprovalList
                groups={groups}
                settled={settled}
                skills={waitingSkills}
                onSkill={openSkill}
                sel={cursor}
                canAct={mayApprove}
                offline={offline}
                onOpen={(n) => openRecord(n, { listed: true })}
                onSendBack={(n) => openRecord(n, { sendBack: true, listed: true })}
                onApproved={(item, now) => {
                  settle(item, "approved");
                  took(now);
                }}
                onFailed={onFailed}
                onChanged={refresh}
              />
            ) : layout === "list" ? (
              <ListView groups={groups} sel={cursor} showProject={!project && projects.length > 1} onOpen={(n) => openRecord(n, { listed: true })} />
            ) : groups.length ? (
              // The board always shows the workflow's stages, empty or not, so the shape of the work is visible.
              <BoardView groups={groups} sel={cursor} onOpen={(n) => openRecord(n, { listed: true })} />
            ) : (
              <NoRecords />
            )}
          </>
        )}
      </Panel>
      {failed && (
        <div className="saved-note appear" role="alert">
          <span className="error">{t("{key} wasn't decided: {why}", { key: failed.key, why: failed.why })}</span>
        </div>
      )}
      {captured && !failed && (
        <div className="saved-note appear" role="status">
          {captured.elsewhere
            ? rich("Captured as {record}, in {project}: its project was gone", {
                record: <RecordLink item={captured} href={linkTo(captured.key)} onOpen={() => (setCaptured(null), openRecord(captured.number))} />,
                project: named(captured.elsewhere),
              })
            : rich("Captured as {record}", {
                record: <RecordLink item={captured} href={linkTo(captured.key)} onOpen={() => (setCaptured(null), openRecord(captured.number))} />,
              })}
        </div>
      )}
      {savedHere && !captured && !failed && (
        <div className="saved-note appear" role="status">
          {t("Saved on this device. It goes out when Trail is back.")}
        </div>
      )}
      {about && projects.some((p) => p.slug === about) && (
        <BriefSheet key={about} project={projects.find((p) => p.slug === about)!} meId={me?.id} onClose={() => setAbout(null)} />
      )}
      {settings !== false && (
        <SettingsSheet
          target={settings}
          me={me}
          projects={projects}
          offline={offline}
          team={team}
          onClose={() => setSettings(false)}
          onSignInPhone={() => setLinkDialog({ kind: "device" })}
          onInvite={() => setLinkDialog({ kind: "invite" })}
          onReset={(person) => setLinkDialog({ kind: "reset", person })}
          onSignOut={signOut}
          onChanged={refresh}
        />
      )}
      {jumping && (
        <CommandPalette
          items={items}
          projects={projects}
          views={JUMP_VIEWS.map((v) => ({ ...v, label: t(v.label) }))}
          settings={settingsJumpsFor(me, team)}
          skills={skills ?? []}
          onClose={() => setJumping(false)}
          onPick={(j) => {
            setJumping(false);
            if (j.kind === "setting") openSettings(j.id);
            else if (j.kind === "view" && j.id === "settings") openSettings();
            else if (j.kind === "skill") {
              setSettings(false);
              goTo({ view: "skills", over: [{ skill: j.skill.id }] });
            } else if (j.kind === "record") {
              setSettings(false);
              openRecord(j.item.number);
            } else go(j.kind === "project" ? `project:${j.project.slug}` : (j.id as ViewId));
          }}
        />
      )}
      {linkDialog && <SignInLinkDialog kind={linkDialog.kind} person={linkDialog.person} onClose={() => setLinkDialog(null)} />}
      {approveHere && <ApproveHereDialog code={approveHere} onClose={() => setApproveHere(null)} />}
      {creating && (
        <CreateDialog
          key={keptCapture?.input.key ?? "new"}
          projects={projects}
          initialProject={project?.slug}
          meId={me?.id}
          kept={keptCapture}
          onClose={() => {
            setCreating(false);
            setKeptCapture(null);
          }}
          onCreated={(item, open) => {
            setCreating(false);
            setKeptCapture(null);
            void refresh();
            if (open) openRecord(item.number);
            else setCaptured(item);
          }}
          onKept={() => {
            setCreating(false);
            setKeptCapture(null);
            setSavedHere(true);
          }}
        />
      )}
    </div>
  );
  return <LooksProvider value={looks}>{page}</LooksProvider>;
}
