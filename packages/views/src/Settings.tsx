// Settings: you, how Trail looks on this device, where you're signed in, and the workspace.
// It opens over whatever you were looking at; Esc puts you back. Few words: each row says what it
// is and offers at most one thing to do (SettingsRow in ui.tsx).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CLOUD_URL,
  PASSWORD_MIN,
  TEMPLATES,
  needsRepo,
  clientLabel,
  sizeLabel,
  type AgentTool,
  type AppUpdate,
  type AuthStatus,
  type CliCommand,
  type Person,
  type Project,
  type Session,
} from "@trail/core";
import { api, getHost, shownError, type Me } from "./api";
import { useCopy } from "./copy";
import { Icon, type IconName } from "./icons";
import { THEMES, THEME_ICON, THEME_LABEL, savedTheme, setTheme, type Theme } from "./theme";
import { notifyState, setNotify, type NotifyState } from "./notify";
import {
  Avatar,
  LanguageMenu,
  ProjectMark,
  Segmented,
  SettingsRow,
  SettingsSection,
  SettingsTargetProvider,
  Sheet,
  Switch,
  when,
  type SettingsTarget,
} from "./ui";
import { list, msg, named, rich, setLanguage, t } from "./i18n";

export function serverAddress(): string {
  return getHost().serverUrl?.() ?? location.origin;
}

function sessionIcon(label: string | null): IconName {
  if (!label) return "globe";
  if (/CLI|smoke|bootstrap/i.test(label)) return "terminal";
  if (/desktop/i.test(label)) return "laptop";
  if (/iPhone|iPad|Android/i.test(label)) return "phone";
  return "globe";
}

function ThemeSwitch() {
  const [theme, set] = useState<Theme>(savedTheme);
  return (
    <Segmented
      label={t("Theme")}
      value={theme}
      options={THEMES.map((th) => ({ value: th, label: t(THEME_LABEL[th]), icon: THEME_ICON[th] }))}
      onChange={(th) => {
        setTheme(th);
        set(th);
      }}
    />
  );
}

function NotifySwitch() {
  const [state, set] = useState<NotifyState>(notifyState);
  return (
    <SettingsRow
      id="notifications"
      title={t("When work needs your approval")}
      description={state === "blocked" ? t("Blocked in this browser's settings.") : undefined}
      control={
        <Switch
          label={t("Notify me when something needs my approval")}
          on={state === "on"}
          disabled={state === "blocked"}
          onChange={(on) => void setNotify(on).then(set)}
        />
      }
    />
  );
}

/**
 * How agents here get Trail. The desktop app carries the trail command: on puts it in ~/.local/bin, off takes it
 * out, and a file there that isn't Trail's stays. Anywhere else, the line that installs it.
 */
function AgentsCliRow({ server }: { server: string }) {
  const host = getHost();
  const [cli, setCli] = useState<CliCommand | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, copy] = useCopy();
  const command = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    void host.cliCommand?.().then(setCli);
  }, [host]);
  if (!host.cliCommand || cli?.state === "none") {
    const install = `curl -fsSL ${server}/install | sh`;
    return (
      <SettingsRow
        id="cli"
        title={t("Trail for your agents")}
        description={
          <span ref={command} className="code wraps">
            {install}
          </span>
        }
        control={
          <button className="btn sm ghost" onClick={() => copy(install, command.current)}>
            {copied ? t("Copied") : t("Copy")}
          </button>
        }
      />
    );
  }
  if (!cli) return null;
  const description =
    cli.state === "other"
      ? t("{path} is another program, so Trail leaves it.", { path: cli.path })
      : cli.state === "on" && !cli.on_path
        ? t("In {folder}, which isn't on your PATH yet.", { folder: cli.path.replace(/\/trail$/, "") })
        : cli.state === "on"
          ? t("{path} runs the CLI in this app, and updates with it.", { path: cli.path })
          : t("Put the trail command in {folder}, for you and your agents.", { folder: cli.path.replace(/\/trail$/, "") });
  return (
    <SettingsRow
      id="cli"
      title={t("Trail for your agents")}
      description={cli.error ? <span className="error">{cli.error}</span> : description}
      control={
        <Switch
          label={t("The trail command")}
          on={cli.state === "on"}
          disabled={busy || cli.state === "other"}
          onChange={(on) => {
            setBusy(true);
            void host.setCliCommand?.(on).then((c) => {
              setCli(c);
              setBusy(false);
            });
          }}
        />
      }
    />
  );
}

/**
 * The agent tools on this Mac that read Trail's rules. They're agents once they sign in or do something; until
 * then this is where they show. Changed from the terminal, by the person or their agent with their words.
 */
function AgentRulesRow() {
  const host = getHost();
  const [tools, setTools] = useState<AgentTool[] | null>(null);
  useEffect(() => {
    void host.agentTools?.().then(setTools, () => undefined);
  }, [host]);
  const using = (tools ?? []).filter((x) => x.uses_trail);
  if (!using.length) return null;
  return (
    <SettingsRow
      id="rules"
      title={t("Trail's rules")}
      description={rich("{tools} follow them. To change that: <code>trail rules</code>", {
        tools: list(using.map((x) => clientLabel(x.client))),
        code: (c) => <code>{c}</code>,
      })}
    />
  );
}

/** Where the desktop app's update stands, as it changes; null in a browser, which is always current. */
function useAppUpdate(): AppUpdate | null {
  const host = getHost();
  const [u, setU] = useState<AppUpdate | null>(() => host.appUpdate?.() ?? null);
  useEffect(() => host.onAppUpdate?.(setU), [host]);
  return u;
}

/** A newer app this build knows of: one to download (a preview), even while it looks again, or one waiting for a restart. */
const newer = (u: AppUpdate | null): u is AppUpdate & { next: string } => !!u?.next && (u.state === "ready" || !!u.download);

/**
 * Bottom left, only while a newer app is there to download or waits for a restart: at the sidebar's foot, above the
 * welcome's buttons, or `alone` over the sign-in page. Settings has the rest.
 */
export function UpdateNote({ alone = false }: { alone?: boolean }) {
  const host = getHost();
  const u = useAppUpdate();
  if (!newer(u)) return null;
  return (
    <div className={alone ? "update-note alone" : "update-note"} role="status">
      <span>{u.state === "ready" ? t("Trail {version} is ready", { version: u.next }) : t("Trail {version} is out", { version: u.next })}</span>
      {u.state === "ready" ? (
        <button className="btn sm primary" onClick={() => host.restartToUpdate?.()}>
          {t("Restart to update")}
        </button>
      ) : (
        <a className="btn sm primary" href={u.download} target="_blank" rel="noreferrer">
          {t("Download")}
        </a>
      )}
    </div>
  );
}

/** The desktop app's version, and its update while there is one. */
function AppVersionRow() {
  const host = getHost();
  const u = useAppUpdate();
  if (!u) return null;
  const status =
    u.state === "off"
      ? t("This build doesn't update itself.")
      : u.state === "checking"
        ? t("Checking for updates…")
        : u.state === "downloading"
          ? t("Downloading {version}…", { version: u.next ?? "" })
          : u.state === "ready"
            ? t("{version} is ready.", { version: u.next ?? "" })
            : u.state === "latest"
              ? t("Up to date.")
              : u.state === "available"
                ? t("{version} is out.", { version: u.next ?? "" })
                : u.state === "error"
                  ? t("Can't check for updates right now.")
                  : null;
  return (
    <SettingsRow
      id="version"
      title={t("Version {version}", { version: u.version })}
      description={status}
      control={
        u.state === "ready" ? (
          <button className="btn sm primary" onClick={() => host.restartToUpdate?.()}>
            {t("Restart to update")}
          </button>
        ) : newer(u) ? (
          <a className="btn sm primary" href={u.download} target="_blank" rel="noreferrer">
            {t("Download")}
          </a>
        ) : u.state === "idle" || u.state === "latest" || u.state === "error" ? (
          <button className="btn sm" onClick={() => host.checkForUpdates?.()}>
            {t("Check for updates")}
          </button>
        ) : undefined
      }
    />
  );
}

/** Set a password (the first time, with an email to sign in with) or change it. */
function PasswordForm({ me, onDone }: { me: Me; onDone: (changed: boolean) => void }) {
  const has = !!me.sign_in?.password;
  const [email, setEmail] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="set-form"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onDone(false);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        api.setPassword({ email: me.email ? undefined : email.trim(), current_password: has ? current : undefined, password: next }).then(
          () => onDone(true),
          (e: Error) => {
            setErr(shownError(e));
            setBusy(false);
          },
        );
      }}
    >
      {!me.email && (
        <input
          className="field sm"
          type="email"
          autoComplete="email"
          placeholder={t("Email")}
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      )}
      {has && (
        <input
          className="field sm"
          type="password"
          autoComplete="current-password"
          placeholder={t("Current password")}
          autoFocus
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      )}
      <input
        className="field sm"
        type="password"
        autoComplete="new-password"
        placeholder={t("New password, 10+ characters")}
        autoFocus={!!me.email && !has}
        value={next}
        onChange={(e) => setNext(e.target.value)}
      />
      {err && <p className="error">{err}</p>}
      <button type="button" className="btn sm ghost" disabled={busy} onClick={() => onDone(false)}>
        {t("Cancel")}
      </button>
      <button className="btn sm primary" disabled={busy || next.length < PASSWORD_MIN || (!me.email && !email.trim()) || (has && !current)}>
        {t("Save")}
      </button>
    </form>
  );
}

/** The workspace's name, changed in its own row. */
function WorkspaceForm({ name, onDone }: { name: string; onDone: (changed: boolean) => void }) {
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const next = value.trim();
  return (
    <form
      className="set-form"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onDone(false);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (next === name) return onDone(false);
        setBusy(true);
        setErr(null);
        api.renameWorkspace(next).then(
          () => onDone(true),
          (e: Error) => {
            setErr(shownError(e));
            setBusy(false);
          },
        );
      }}
    >
      <input
        className="field sm"
        aria-label={t("Workspace name")}
        maxLength={60}
        autoFocus
        onFocus={(e) => e.target.select()}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {err && <p className="error">{err}</p>}
      <button type="button" className="btn sm ghost" disabled={busy} onClick={() => onDone(false)}>
        {t("Cancel")}
      </button>
      <button className="btn sm primary" disabled={busy || !next}>
        {t("Save")}
      </button>
    </form>
  );
}

/**
 * Where the records are: a server, or in the desktop app this computer (the app runs Trail itself). On this
 * computer, signing in moves everything to the server, history and files, into the person's empty workspace,
 * whose names and prefix it takes (said once here, old keys still opening); one with records of its own takes
 * nothing, and the person may sign in anyway, this computer's records staying here as they are. Nothing moves
 * from a server back to this computer.
 */
function PlaceRow({ server, canMove }: { server: string; canMove: boolean }) {
  const host = getHost();
  const here = !!host.place?.()?.local;
  const [signingIn, setSigningIn] = useState(false);
  const [address, setAddress] = useState(CLOUD_URL);
  const [code, setCode] = useState<{ user_code: string; cancel: () => void } | null>(null);
  const [there, setThere] = useState(false);
  // Moved, with keys that took the prefix there: said once, before the app shows it.
  const [rekeyed, setRekeyed] = useState<{ prefix: string; was: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!here || !host.moveUp) return <SettingsRow id="server" title={t("Server")} description={server} />;
  const back = () => {
    code?.cancel();
    setCode(null);
    setThere(false);
    setSigningIn(false);
    setErr(null);
    setBusy(false);
  };
  const failed = (e: unknown) => {
    setCode(null);
    setBusy(false);
    if (!(e instanceof Error && e.name === "AbortError")) setErr(shownError(e));
  };
  if (rekeyed)
    return (
      <SettingsRow
        id="server"
        title={t("Signed in")}
        description={t("Keys start {prefix}- now; {was}- keys still open their records.", rekeyed)}
        control={
          <button className="btn sm primary" autoFocus onClick={() => location.reload()}>
            {t("OK")}
          </button>
        }
      />
    );
  return (
    <>
      <SettingsRow
        id="server"
        title={t("Server")}
        description={t("This computer")}
        control={
          canMove &&
          !signingIn && (
            <button className="btn sm primary" onClick={() => setSigningIn(true)}>
              {t("Sign in")}
            </button>
          )
        }
      />
      {signingIn && (
        <SettingsRow
          title={there ? t("Records are there already") : code?.user_code}
          description={
            there
              ? t("Sign in anyway, and this computer's stay here, as they are.")
              : code
                ? t("Approve this computer in your browser. It shows this code:")
                : t("Everything moves with its history and files. Where it is now keeps a copy.")
          }
        />
      )}
      {signingIn && (
        <SettingsRow>
          <form
            className={there ? "set-form end" : "set-form"}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              back();
            }}
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              setErr(null);
              if (there) {
                host.signInKeepingHere!().then(() => location.reload(), failed);
                return;
              }
              host.moveUp!(address.trim(), setCode).then((r) => {
                if ("recordsThere" in r) {
                  setCode(null);
                  setBusy(false);
                  setThere(true);
                } else if (r.former_prefix && r.workspace) {
                  setCode(null);
                  setRekeyed({ prefix: r.workspace.prefix, was: r.former_prefix });
                } else location.reload();
              }, failed);
            }}
          >
            {!there && <input className="field sm" aria-label={t("Server")} disabled={busy} value={address} onChange={(e) => setAddress(e.target.value)} />}
            {err && <p className="error">{err}</p>}
            <button type="button" className="btn sm ghost" onClick={back}>
              {t("Cancel")}
            </button>
            <button className="btn sm primary" disabled={busy || (!there && !address.trim())}>
              {there ? t("Sign in anyway") : busy ? t("Signing in…") : t("Sign in")}
            </button>
          </form>
        </SettingsRow>
      )}
    </>
  );
}

/** Saves everything in the workspace as a JSON file. */
function ExportButton({ me, disabled }: { me: Me; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      {err && <span className="error">{err}</span>}
      <button
        className="btn sm"
        disabled={disabled || busy}
        onClick={() => {
          setBusy(true);
          setErr(null);
          api.exportAll().then(
            (data) => {
              const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = `trail-${me.workspace.prefix.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
              setBusy(false);
            },
            (e: Error) => {
              setErr(shownError(e));
              setBusy(false);
            },
          );
        }}
      >
        {busy ? t("Exporting…") : t("Export")}
      </button>
    </>
  );
}

/** Deleting the account for good, once the person has typed their email (or name) to say they mean it. */
function DeleteAccountForm({ me, onDone, onCancel }: { me: Me; onDone: () => void; onCancel: () => void }) {
  const expected = me.email ?? me.name;
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="set-form"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onCancel();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        api.deleteAccount(value.trim()).then(onDone, (e: Error) => {
          setErr(shownError(e));
          setBusy(false);
        });
      }}
    >
      <input
        className="field sm"
        aria-label={me.email ? t("Type your email to confirm") : t("Type your name to confirm")}
        placeholder={expected}
        autoComplete="off"
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {err && <p className="error">{err}</p>}
      <button type="button" className="btn sm ghost" disabled={busy} onClick={onCancel}>
        {t("Cancel")}
      </button>
      <button className="btn sm danger" disabled={busy || value.trim().toLowerCase() !== expected.toLowerCase()}>
        {t("Delete for good")}
      </button>
    </form>
  );
}

/**
 * What ⌘K can jump to inside settings. `terms` are other words people might type for it, in English. `team`: only
 * where people join by invite and may have a password (a server of their own), never on the cloud.
 */
export const SETTINGS_JUMPS: { id: string; label: string; terms: string; who: "anyone" | "human"; team?: true }[] = [
  { id: "account", label: msg("Account"), terms: "profile name email sign out log out", who: "anyone" },
  { id: "language", label: msg("Language"), terms: "language locale chinese english japanese korean spanish agents write talk reply", who: "human" },
  { id: "password", label: msg("Password"), terms: "change set reset sign in login google", who: "human", team: true },
  { id: "theme", label: msg("Theme"), terms: "appearance dark light mode system", who: "anyone" },
  { id: "notifications", label: msg("Notifications"), terms: "notify alert approval desktop", who: "human" },
  { id: "devices", label: msg("Devices"), terms: "sessions signed in sign out phone mobile", who: "human" },
  { id: "members", label: msg("Members"), terms: "people team invite add join reset password", who: "human", team: true },
  { id: "export", label: msg("Export"), terms: "download backup data json copy take out", who: "human" },
  { id: "delete-account", label: msg("Delete account"), terms: "remove close erase data leave cancel", who: "human" },
  { id: "projects", label: msg("Projects"), terms: "repo repository code", who: "anyone" },
  { id: "workspace", label: msg("Workspace name"), terms: "rename team company", who: "anyone" },
  { id: "server", label: msg("Server address"), terms: "url host", who: "anyone" },
  { id: "files", label: msg("Files"), terms: "storage space quota limit uploads video pdf", who: "anyone" },
  { id: "cli", label: msg("Trail for your agents"), terms: "cli terminal command line agent install set up machine curl", who: "anyone" },
];

/** The jumps for this person, named in their language; typing the English name still finds each one. */
export function settingsJumpsFor(me: Me | null, team: boolean) {
  return SETTINGS_JUMPS.filter((j) => (j.who === "anyone" || me?.kind === "human") && (team || !j.team)).map((j) => ({
    ...j,
    label: t(j.label),
    terms: `${j.label} ${j.terms}`,
  }));
}

/**
 * Whether this server has people join by invite and sign in with a password too, as a server of one's own does.
 * The cloud (open sign-up, Google only) doesn't: no invites, members, roles or passwords show there. Unknown
 * (not answered yet, or offline) counts as no, so nothing shows only to go.
 */
export function useTeam(signedIn: string | undefined): boolean {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  // Asked again once someone is signed in: the desktop app asks its server only then.
  useEffect(() => {
    if (!signedIn) return;
    let gone = false;
    api.authStatus().then(
      (s) => !gone && setStatus(s),
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [signedIn]);
  // Trail on this computer has only its one person, with no password: nothing to invite or set there either.
  return !!status && !status.signup && !getHost().place?.()?.local;
}

/** When a device was last here, and what signing it out leaves alone. */
function SessionLine({ s }: { s: Session }) {
  if (s.current) return t("This device");
  const seen = s.last_used_at ? t("Active {when}", { when: when(s.last_used_at) }) : t("Signed in {when}", { when: when(s.created_at) });
  return sessionIcon(s.label) === "terminal" ? <span className="wraps">{t("{seen} · Its agents keep their own sign-in", { seen })}</span> : seen;
}

type SettingsProps = {
  me: Me | null;
  projects: Project[];
  offline: boolean;
  /** Invites, members, roles and passwords: a server of one's own has them, the cloud doesn't (useTeam). */
  team: boolean;
  onSignInPhone: () => void;
  onInvite: () => void;
  onReset: (person: { id: string; name: string }) => void;
  onSignOut: () => void;
  onChanged: () => void;
};

/** Settings over the current page. Esc, the close button or a click outside put you back. */
export function SettingsSheet({ target, onClose, ...props }: SettingsProps & { target: SettingsTarget; onClose: () => void }) {
  // Rows that come later push the one someone jumped to away: once they're in, go there again, unless
  // they've moved on by then.
  const [settled, setSettled] = useState(false);
  const moved = useRef<SettingsTarget>(null);
  const onSettled = useCallback(() => setSettled(true), []);
  const shown = useMemo(() => (target && settled && moved.current !== target ? { ...target } : target), [target, settled]);
  return (
    <Sheet label={t("Settings")} title={t("Settings")} icon="settings" onClose={onClose}>
      <SettingsTargetProvider value={shown}>
        <SettingsView {...props} onSettled={onSettled} onMoved={() => (moved.current = target)} />
      </SettingsTargetProvider>
    </Sheet>
  );
}

function SettingsView({
  me,
  projects,
  offline,
  team,
  onSignInPhone,
  onInvite,
  onReset,
  onSignOut,
  onChanged,
  onSettled,
  onMoved,
}: SettingsProps & { onSettled: () => void; onMoved: () => void }) {
  const [members, setMembers] = useState<Person[] | null>(null);
  const [membersErr, setMembersErr] = useState<string | null>(null);
  const [languageErr, setLanguageErr] = useState<string | null>(null);
  const [editingPassword, setEditingPassword] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const human = me?.kind === "human";

  const load = useCallback(() => {
    // What's already here stays when the server can't be reached.
    if (!human || offline) return;
    const members = team
      ? api.principals().then(
          ({ people }) => {
            setMembers(people.filter((p) => p.member));
            setMembersErr(null);
          },
          (e: Error) => setMembersErr(shownError(e)),
        )
      : undefined;
    const sessions = api.sessions().then(
      (s) => {
        setSessions(s);
        setErr(null);
      },
      (e: Error) => setErr(shownError(e)),
    );
    void Promise.all([members, sessions]).then(onSettled);
  }, [human, offline, team, onSettled]);
  useEffect(load, [load]);
  /** In place of what hasn't loaded: why, or that it's on its way. */
  const missing = (why: string | null) =>
    why && !offline ? (
      <SettingsRow>
        <p className="error">{why}</p>
      </SettingsRow>
    ) : (
      <SettingsRow description={offline ? t("Needs the server.") : t("Loading…")} />
    );

  async function revoke(s: Session) {
    setBusy(s.id);
    try {
      await api.revokeSession(s.id);
      setSessions((cur) => cur?.filter((x) => x.id !== s.id) ?? null);
    } catch (e) {
      setErr(shownError(e));
    } finally {
      setBusy(null);
    }
  }

  const server = serverAddress();
  const app = !!getHost().appUpdate;

  return (
    <div className="scroll" onWheel={onMoved} onTouchMove={onMoved} onPointerDown={onMoved} onKeyDown={onMoved}>
      <div className="settings">
        {me && (
          <SettingsSection id="account" title={t("Account")}>
            <SettingsRow
              lead={<Avatar p={{ id: me.id, name: me.name, kind: me.kind, client: null }} size={32} />}
              title={<b>{me.name}</b>}
              description={me.email ?? (team ? (me.role === "admin" ? t("Admin") : t("Member")) : undefined)}
              control={
                // On this computer there's nothing to sign out of: signing in is under the workspace.
                !getHost().place?.()?.local && (
                  <button
                    className="btn sm"
                    onClick={onSignOut}
                    data-tip={t("Everything stays on the server. This device forgets its copy, except what's not sent yet.")}
                  >
                    {t("Sign out")}
                  </button>
                )
              }
            />
            {human && (
              <SettingsRow
                id="language"
                title={t("Language")}
                description={t("What Trail and your agents use with you")}
                control={
                  <LanguageMenu
                    value={me.language?.tag ?? null}
                    disabled={offline}
                    onChange={(tag) => {
                      // The screens change at once; if the server doesn't take it, back to what they were.
                      const before = me.language?.tag ?? null;
                      setLanguageErr(null);
                      void setLanguage(tag);
                      void api.setLanguage(tag).then(onChanged, (e: Error) => {
                        void setLanguage(before);
                        setLanguageErr(shownError(e));
                      });
                    }}
                  />
                }
              />
            )}
            {languageErr && (
              <SettingsRow>
                <p className="error">{languageErr}</p>
              </SettingsRow>
            )}
            {human && team && (
              <SettingsRow
                id="password"
                title={t("Sign in with")}
                description={[me.sign_in?.google && "Google", me.sign_in?.password && t("Password")].filter(Boolean).join(" · ") || t("No password yet")}
                control={
                  !editingPassword && (
                    <button className="btn sm" disabled={offline} onClick={() => setEditingPassword(true)}>
                      {me.sign_in?.password ? t("Change password") : t("Set password")}
                    </button>
                  )
                }
              />
            )}
            {editingPassword && (
              <SettingsRow>
                <PasswordForm
                  me={me}
                  onDone={(changed) => {
                    setEditingPassword(false);
                    if (!changed) return;
                    onChanged();
                    load();
                  }}
                />
              </SettingsRow>
            )}
          </SettingsSection>
        )}

        <SettingsSection title={t("Appearance")}>
          <SettingsRow id="theme" title={t("Theme")} control={<ThemeSwitch />} />
        </SettingsSection>

        {me && (
          <SettingsSection title={t("Agents")}>
            <AgentsCliRow server={server} />
            <AgentRulesRow />
          </SettingsSection>
        )}

        {human && notifyState() !== "unsupported" && (
          <SettingsSection title={t("Notifications")}>
            <NotifySwitch />
          </SettingsSection>
        )}

        {human && (
          <SettingsSection
            id="devices"
            title={t("Devices")}
            action={
              <button className="btn sm ghost" onClick={onSignInPhone}>
                <Icon name="phone" size={14} />
                {t("Sign in your phone")}
              </button>
            }
          >
            {sessions === null && missing(err)}
            {sessions?.map((s) => (
              <SettingsRow
                key={s.id}
                icon={sessionIcon(s.label)}
                title={s.label ?? t("Unknown device")}
                description={<SessionLine s={s} />}
                control={
                  !s.current && (
                    <button className="btn sm ghost" disabled={busy === s.id || offline} onClick={() => void revoke(s)}>
                      {t("Sign out")}
                    </button>
                  )
                }
              />
            ))}
            {sessions && err && (
              <SettingsRow>
                <p className="error">{err}</p>
              </SettingsRow>
            )}
          </SettingsSection>
        )}

        {human && team && (
          <SettingsSection
            id="members"
            title={t("Members")}
            action={
              me?.role === "admin" && (
                <button className="btn sm ghost" disabled={offline} onClick={onInvite}>
                  <Icon name="invite" size={14} />
                  {t("Invite someone")}
                </button>
              )
            }
          >
            {members === null && missing(membersErr)}
            {members?.map((m) => (
              <SettingsRow
                key={m.id}
                lead={<Avatar p={{ id: m.id, name: m.name, kind: "human", client: null }} size={24} />}
                title={
                  <>
                    {m.name}
                    {m.you && <span className="meta"> · {t("you")}</span>}
                  </>
                }
                description={[m.email, m.role === "admin" && t("Admin")].filter(Boolean).join(" · ")}
                control={
                  me?.role === "admin" &&
                  !m.you && (
                    <button className="btn sm ghost" disabled={offline} onClick={() => onReset({ id: m.id, name: m.name })}>
                      {t("Reset password")}
                    </button>
                  )
                }
              />
            ))}
          </SettingsSection>
        )}

        {human && me && (
          <SettingsSection title={t("Your data")}>
            <SettingsRow
              id="export"
              title={t("Export")}
              description={t("All of this workspace, as a JSON file.")}
              control={<ExportButton me={me} disabled={offline} />}
            />
            <SettingsRow
              id="delete-account"
              title={t("Delete account")}
              description={
                deleting
                  ? me.email
                    ? t("Type your email to confirm. This can't be undone.")
                    : t("Type your name to confirm. This can't be undone.")
                  : members && members.length > 1
                    ? t("You leave; what you made stays. Workspaces only you are in go.")
                    : t("You, this workspace and everything in it.")
              }
              control={
                !deleting && (
                  <button className="btn sm danger" disabled={offline} onClick={() => setDeleting(true)}>
                    {t("Delete account")}
                  </button>
                )
              }
            />
            {deleting && (
              <SettingsRow>
                <DeleteAccountForm me={me} onCancel={() => setDeleting(false)} onDone={onSignOut} />
              </SettingsRow>
            )}
          </SettingsSection>
        )}

        {me && projects.length > 0 && (
          <SettingsSection id="projects" title={t("Projects")}>
            {projects.map((p) => (
              <SettingsRow
                key={p.slug}
                lead={<ProjectMark slug={p.slug} name={named(p.name)} />}
                title={named(p.name)}
                description={p.repo ?? (needsRepo(p.template) ? t("Not set yet; an agent sets it") : named(TEMPLATES[p.template].name))}
              />
            ))}
          </SettingsSection>
        )}

        {me && (
          <SettingsSection title={t("Workspace")}>
            <SettingsRow
              lead={<span className="ws-mark">{me.workspace.name.slice(0, 1).toUpperCase()}</span>}
              id="workspace"
              title={renaming ? undefined : <b>{me.workspace.name}</b>}
              description={renaming ? undefined : t("Records {prefix}-1, {prefix}-2…", { prefix: me.workspace.prefix })}
              control={
                human &&
                me.role === "admin" &&
                !renaming && (
                  <button className="btn sm" disabled={offline} onClick={() => setRenaming(true)}>
                    {t("Rename")}
                  </button>
                )
              }
            >
              {renaming && (
                <WorkspaceForm
                  name={me.workspace.name}
                  onDone={(changed) => {
                    setRenaming(false);
                    if (changed) onChanged();
                  }}
                />
              )}
            </SettingsRow>
            <PlaceRow server={server} canMove={human && me.role === "admin" && !offline} />
            {me.storage?.limit && (
              <SettingsRow
                id="files"
                title={t("Files")}
                description={t("{used} of {limit}", { used: sizeLabel(me.storage.used), limit: sizeLabel(me.storage.limit) })}
              />
            )}
          </SettingsSection>
        )}

        {app && (
          <SettingsSection title={t("This Mac")}>
            <AppVersionRow />
          </SettingsSection>
        )}
      </div>
    </div>
  );
}
