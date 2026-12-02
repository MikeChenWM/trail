// Signing in. People sign in with their account on any device: Google, or email and password.
//   /signin#<code>   a one-time link: set up a new server, join by invite, reset a password, or the
//                    phone's QR shortcut
//   /device?code=…   approve a CLI or desktop app that shows that code
// Google sends the browser back with #trail-signin=<one-time code>, which this page trades for a token.
import { useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { CLOUD_URL, PASSWORD_MIN, PREFIX_RE, clientLabel, type AuthStatus, type SignInLinkInfo } from "@trail/core";
import { ApiError, api, getHost, type Me, shownError } from "./api";
import { useCopy } from "./copy";
import { language, rich, t, tc } from "./i18n";
import { Icon } from "./icons";
import { HOME_ADDRESS } from "./place";
import { TrailMark } from "./ui";

/** A short label for this browser, kept with its token: "Safari on iPhone", "Chrome on Mac". */
export function browserLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X/.test(ua)
          ? "Mac"
          : /Windows/.test(ua)
            ? "Windows"
            : /Linux/.test(ua)
              ? "Linux"
              : "";
  return os ? `${browser} on ${os}` : browser;
}

function AuthCard({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <TrailMark />
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

/** Up to five letters from a workspace name: "Acme" → "A", "Night Owls" → "NO"; "T" when it has none to take. */
function suggestPrefix(name: string): string {
  const words = name.normalize("NFD").replace(/\p{M}/gu, "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const s = words.length > 1 ? words.map((w) => w[0]).join("") : words[0]![0]!;
  return (
    s
      .replace(/[^A-Za-z0-9]/g, "")
      .replace(/^\d+/, "")
      .toUpperCase()
      .slice(0, 5) || "T"
  );
}

/** What has nowhere else to go leads here: Trail itself, or signing in to it. */
function WayIn({ me }: { me: Me | null }) {
  return (
    <a className="btn primary auth-submit" href={HOME_ADDRESS}>
      {me ? t("Open Trail") : t("Sign in")}
    </a>
  );
}

/** Who this browser is signed in as; undefined until that's known. */
function useSignedIn(): Me | null | undefined {
  const [me, setMe] = useState<Me | null | undefined>(() => (getHost().hasCredentials() ? undefined : null));
  useEffect(() => {
    if (getHost().hasCredentials()) api.me().then(setMe, () => setMe(null));
  }, []);
  return me;
}

// ---- coming back from Google ---------------------------------------------------------

const SIGNIN_ERRORS: Record<string, (p: URLSearchParams) => string> = {
  expired: () => t("That sign-in took too long. Try again."),
  cancelled: () => t("Google sign-in was cancelled."),
  google_failed: () => t("Google didn't confirm who you are. Try again."),
  unverified: () => t("That Google account's email isn't verified."),
  no_account: (p) => {
    const email = p.get("email");
    return email
      ? t("{email} has no Trail account here. Ask your admin for an invite.", { email })
      : t("That account has no Trail account here. Ask your admin for an invite.");
  },
  link_used: () => t("That link was already used. Ask for a new one."),
  already_set_up: () => t("This server is already set up. Ask its admin for an invite."),
  name_taken: (p) => t('Someone in this workspace is already called "{name}". Ask your admin.', { name: p.get("name") ?? "" }),
  signup_limit: () => t("Too many new accounts from here this hour. Try again later."),
};

/** What Google's return left in the fragment: a one-time code to trade, or why it failed. Read once. */
export function takeSignInReturn(): { handoff: string | null; error: string | null } {
  const p = new URLSearchParams(location.hash.replace(/^#/, ""));
  const handoff = p.get("trail-signin");
  const code = p.get("signin-error");
  if (!handoff && !code) return { handoff: null, error: null };
  // In from a link: what's next is Trail, not the link's page.
  if (handoff) leftWith.take();
  history.replaceState(null, "", handoff && location.pathname === "/signin" ? HOME_ADDRESS : location.pathname + location.search);
  returnError = code ? (SIGNIN_ERRORS[code]?.(p) ?? t("Signing in didn't work. Try again.")) : null;
  return { handoff, error: returnError };
}

/** Why Google's return failed, for the link page it came back to. */
let returnError: string | null = null;

/**
 * The link someone left for Google with, so cancelling comes back to it. It stays in this tab: the
 * address Google comes back to is kept on the server, where a code is only ever its hash.
 */
interface LeftWith {
  code: string;
  workspace: string;
  prefix: string;
}
const leftWith = {
  keep(l: LeftWith) {
    try {
      sessionStorage.setItem("trail.link", JSON.stringify(l));
    } catch {
      /* storage blocked: they open the link again */
    }
  },
  take(): LeftWith | null {
    try {
      const l = JSON.parse(sessionStorage.getItem("trail.link") ?? "null") as LeftWith | null;
      sessionStorage.removeItem("trail.link");
      return l;
    } catch {
      return null;
    }
  },
};

/** Whether /signin was opened with a one-time link (or left for Google with one); plain /signin is signing in. */
export function signInLinkHere(): boolean {
  if (location.hash.replace(/^#/, "")) return true;
  try {
    return !!sessionStorage.getItem("trail.link");
  } catch {
    return false;
  }
}

/** While Google's one-time code is traded for this browser's token. */
export function SigningIn() {
  return <AuthCard title={t("Signing in…")} />;
}

export async function finishSignIn(handoff: string) {
  const { token } = await api.redeemSignInLink(handoff, { client: browserLabel() });
  getHost().signIn?.(token);
}

function useAuthStatus(): AuthStatus | null {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  useEffect(() => {
    api.authStatus().then(setStatus, () => setStatus({ setup_needed: false, google: false }));
  }, []);
  return status;
}

/** Leaves for Google; it comes back to `returnTo`. With a setup or invite link, Google's account sets up or joins. */
function GoogleButton({ returnTo, link, disabled }: { returnTo: string; link?: LeftWith; disabled?: boolean }) {
  const q = new URLSearchParams({ return_to: returnTo });
  if (link) q.set("link", link.code);
  if (link?.workspace) q.set("workspace", link.workspace);
  if (link?.prefix) q.set("prefix", link.prefix);
  return (
    <button
      type="button"
      className="btn auth-submit"
      disabled={disabled}
      onClick={() => {
        if (link) leftWith.keep(link);
        location.assign(`/api/v1/auth/google/start?${q}`);
      }}
    >
      <Icon name="google" size={16} />
      {t("Continue with Google")}
    </button>
  );
}

const Or = () => <div className="auth-or">{t("or")}</div>;

/** Where anyone can sign up, signing in agrees to the terms (/terms, /privacy). */
function Terms({ status }: { status: AuthStatus | null }) {
  if (!status?.terms) return null;
  return (
    <p className="hint auth-terms">
      {rich("By continuing you agree to the <terms>Terms</terms> and the <privacy>Privacy Policy</privacy>.", {
        terms: (s) => <a href="/terms">{s}</a>,
        privacy: (s) => <a href="/privacy">{s}</a>,
      })}
    </p>
  );
}

// ---- /signin#code -----------------------------------------------------------------

/** What to do about a link that's been used, or ran out. */
function gone(link: SignInLinkInfo): string {
  const used = link.state === "used";
  if (link.kind === "setup")
    return used
      ? t("This Trail is set up. Sign in with the account made then.")
      : t("For a new one, run {cmd} on the server.", { cmd: "trail-server setup-link" });
  if (link.kind === "device") return t("Links work once, for 10 minutes. Make a new one where you're signed in, under Devices.");
  const ws = link.workspace?.name;
  if (used)
    return ws
      ? t("Links work once. If that was you, sign in. If not, ask {workspace}'s admin for a new one.", { workspace: ws })
      : t("Links work once. If that was you, sign in. If not, ask the workspace's admin for a new one.");
  return ws ? t("Ask {workspace}'s admin for a new one.", { workspace: ws }) : t("Ask the workspace's admin for a new one.");
}

export function SignInLinkPage({ onSignedIn }: { onSignedIn: () => void }) {
  // The link's code, or the one they left for Google with.
  const [{ code, ...left }] = useState<LeftWith>(() => {
    const kept = leftWith.take();
    const inHash = location.hash.replace(/^#/, "");
    return inHash || !kept ? { code: inHash, workspace: "", prefix: "" } : kept;
  });
  const [link, setLink] = useState<SignInLinkInfo | null>(null);
  const [err, setErr] = useState<string | null>(() => returnError);
  /** Why the link can't be read, and whether trying again may help. */
  const [failed, setFailed] = useState<{ why: string; again: boolean } | null>(null);
  const [elsewhere, setElsewhere] = useState(false);
  const me = useSignedIn();
  const [name, setName] = useState("");
  const [workspace, setWorkspace] = useState(left.workspace);
  const [prefix, setPrefix] = useState(left.prefix);
  const [prefixTouched, setPrefixTouched] = useState(!!left.prefix);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const status = useAuthStatus();

  useEffect(() => {
    // Keep the code out of history once it's been read.
    history.replaceState(null, "", location.pathname);
    // Another link opened in this tab changes only the fragment.
    const another = () => location.reload();
    window.addEventListener("hashchange", another);
    return () => window.removeEventListener("hashchange", another);
  }, []);
  useEffect(() => {
    if (failed) return;
    if (!code) return setFailed({ why: t("This sign-in link is incomplete. Open the whole link you were sent."), again: false });
    api.signInLink(code).then(setLink, (e) => setFailed({ why: shownError(e), again: e instanceof ApiError && e.code === "offline" }));
  }, [code, failed]);

  async function redeem() {
    setBusy(true);
    setErr(null);
    try {
      const { token } = await api.redeemSignInLink(code, {
        name: name.trim() || undefined,
        email: email.trim() || undefined,
        password: password || undefined,
        workspace: workspace.trim() || undefined,
        prefix: prefix.trim() || undefined,
        client: browserLabel(),
      });
      getHost().signIn?.(token);
      history.replaceState(null, "", HOME_ADDRESS);
      onSignedIn();
    } catch (e) {
      setErr(shownError(e));
      setBusy(false);
    }
  }

  if (failed?.again)
    return (
      <AuthCard title={t("Can't check this link")}>
        <p className="auth-text">{failed.why}</p>
        <button className="btn primary auth-submit" onClick={() => setFailed(null)}>
          {t("Try again")}
        </button>
      </AuthCard>
    );
  if (me === undefined || (!link && !failed)) return <AuthCard title={t("Signing in…")}>{<p className="auth-text">{t("Checking your link.")}</p>}</AuthCard>;
  if (!link || link.state !== "ok")
    return (
      <AuthCard title={!link ? t("Can't use this link") : link.state === "used" ? t("This link was already used") : t("This link expired")}>
        <p className="auth-text">{!link ? failed?.why : me ? t("You're signed in as {name}.", { name: me.name }) : gone(link)}</p>
        <WayIn me={me} />
      </AuthCard>
    );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void redeem();
  };
  const google = status?.google;
  // Name, email and password: the way in when Google isn't used.
  const account = (id: string) => (
    <>
      <label className="field-label" htmlFor={`${id}-name`}>
        {t("Your name")}
      </label>
      <input id={`${id}-name`} className="field" autoComplete="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      <label className="field-label" htmlFor={`${id}-email`}>
        {t("Email")}
      </label>
      <input id={`${id}-email`} className="field" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <label className="field-label" htmlFor={`${id}-pw`}>
        {t("Password")} <span className="hint">{t("at least {n} characters", { n: PASSWORD_MIN })}</span>
      </label>
      <input id={`${id}-pw`} className="field" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
    </>
  );
  const accountReady = name.trim() && email.trim() && password.length >= PASSWORD_MIN;

  if (link.kind === "setup") {
    const prefixOk = PREFIX_RE.test(prefix);
    const wsReady = workspace.trim() && prefixOk;
    return (
      <AuthCard title={t("Set up Trail")}>
        <form className="auth-form" onSubmit={submit}>
          <label className="field-label" htmlFor="su-ws">
            {t("Workspace")}
          </label>
          <input
            id="su-ws"
            className="field"
            autoFocus
            maxLength={60}
            placeholder={t("e.g. {example}", { example: "Acme" })}
            value={workspace}
            onChange={(e) => {
              setWorkspace(e.target.value);
              if (!prefixTouched) setPrefix(suggestPrefix(e.target.value));
            }}
          />
          <label className="field-label" htmlFor="su-prefix">
            {t("Record prefix")}{" "}
            <span className="hint">
              {prefixOk ? prefix : "T"}-1, {prefixOk ? prefix : "T"}-2…
            </span>
          </label>
          <input
            id="su-prefix"
            className="field short"
            maxLength={5}
            value={prefix}
            onChange={(e) => {
              setPrefixTouched(true);
              setPrefix(e.target.value.trim().toUpperCase());
            }}
          />
          {(prefixTouched || prefix) && !prefixOk && <p className="error">{t("1 to 5 letters (A to Z) or digits, starting with a letter.")}</p>}
          {google && (
            <>
              <GoogleButton returnTo="/signin" link={{ code, workspace: workspace.trim(), prefix }} disabled={!wsReady} />
              <Or />
            </>
          )}
          {account("su")}
          {err && <p className="error">{err}</p>}
          <button className="btn primary auth-submit" disabled={busy || !wsReady || !accountReady}>
            {t("Create workspace")}
          </button>
        </form>
      </AuthCard>
    );
  }
  const joinTitle = link.workspace ? t("Join {workspace}", { workspace: link.workspace.name }) : t("Join the workspace");
  if (link.kind === "invite" && me && !elsewhere)
    return (
      <AuthCard title={joinTitle}>
        <p className="auth-text">{t("You're signed in as {name}.", { name: me.name })}</p>
        <WayIn me={me} />
        <button className="btn ghost auth-submit" onClick={() => setElsewhere(true)}>
          {t("Join as someone else")}
        </button>
      </AuthCard>
    );
  if (link.kind === "invite" && google && status?.signup)
    return (
      <AuthCard title={joinTitle}>
        {err && <p className="error">{err}</p>}
        <GoogleButton returnTo="/signin" link={{ code, workspace: "", prefix: "" }} />
        <Terms status={status} />
      </AuthCard>
    );
  if (link.kind === "invite")
    return (
      <AuthCard title={joinTitle}>
        <form className="auth-form" onSubmit={submit}>
          {google && (
            <>
              <GoogleButton returnTo="/signin" link={{ code, workspace: "", prefix: "" }} />
              <Or />
            </>
          )}
          {account("in")}
          {err && <p className="error">{err}</p>}
          <button className="btn primary auth-submit" disabled={busy || !accountReady}>
            {joinTitle}
          </button>
        </form>
      </AuthCard>
    );
  if (link.kind === "reset")
    return (
      <AuthCard title={t("Set a new password")}>
        <p className="auth-text">{t("For {person} in {workspace}.", { person: link.person ?? "", workspace: link.workspace?.name ?? "" })}</p>
        <form className="auth-form" onSubmit={submit}>
          <label className="field-label" htmlFor="rs-pw">
            {t("New password")} <span className="hint">{t("at least {n} characters", { n: PASSWORD_MIN })}</span>
          </label>
          <input
            id="rs-pw"
            className="field"
            type="password"
            autoFocus
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {err && <p className="error">{err}</p>}
          <button className="btn primary auth-submit" disabled={busy || password.length < PASSWORD_MIN}>
            {t("Set password and sign in")}
          </button>
        </form>
      </AuthCard>
    );
  return (
    <AuthCard title={t("Sign in as {person}", { person: link.person ?? "" })}>
      <p className="auth-text">
        {t("This signs {browser} in to {workspace} as {person}.", {
          browser: browserLabel(),
          workspace: link.workspace?.name ?? "",
          person: link.person ?? "",
        })}
      </p>
      {err && <p className="error">{err}</p>}
      <button className="btn primary auth-submit" autoFocus disabled={busy} onClick={() => void redeem()}>
        {t("Sign in")}
      </button>
    </AuthCard>
  );
}

// ---- /device?code= ------------------------------------------------------------------

interface Device {
  client: string;
  state: string;
  /** A machine an agent keeps running, signing in as that agent instead of the person. */
  agent?: { client?: string; host?: string | null } | null;
}

/** What is signing in: "Claude on box", or what it calls itself. */
function deviceName(d: Device | null): string {
  if (!d) return t("The device");
  if (!d.agent?.client) return d.client;
  const host = d.agent.host?.replace(/\.local$/, "");
  return host ? t("{client} on {host}", { client: clientLabel(d.agent.client), host }) : clientLabel(d.agent.client);
}

/**
 * The desktop app approving a sign-in started on this machine (`trail login`, docs/design.md, Releases):
 * the question /device asks, about the code the terminal shows, in one step.
 */
export function ApproveHereDialog({ code, onClose }: { code: string; onClose: () => void }) {
  const [device, setDevice] = useState<Device | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.me().then(
      (m) => setMe(`${m.name} · ${m.workspace.name}`),
      () => setMe(null),
    );
    api.device(code).then(setDevice, (e) => setErr(shownError(e)));
  }, [code]);
  const waiting = device?.state === "waiting";
  async function approve() {
    setBusy(true);
    try {
      await api.approveDevice(code);
      onClose();
    } catch (e) {
      setErr(shownError(e));
      setBusy(false);
    }
  }
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-labelledby="ah-title"
        tabIndex={-1}
        ref={(el) => el?.focus()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <div className="dialog-head">
          <div className="dialog-title">
            <b id="ah-title">{t("Approve a sign-in")}</b>
            <div className="meta">{t("Check that this code matches the one on the device that's signing in.")}</div>
          </div>
          <button className="ib sm" aria-label={t("Close (Esc)")} data-tip={t("Close")} data-keys="Esc" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>
        <div className="dialog-body centered">
          <span className="dialog-code">{code}</span>
          {device && (
            <p className="auth-text">
              {waiting && device.agent?.client
                ? rich("{device} wants to sign in as your agent. It acts as your agent and can't sign in as you.", { device: <b>{deviceName(device)}</b> })
                : waiting
                  ? me
                    ? rich("{device} wants to sign in as {who}.", { device: <b>{device.client}</b>, who: me })
                    : rich("{device} wants to sign in as you.", { device: <b>{device.client}</b> })
                  : device.state === "approved" || device.state === "used"
                    ? t("This code was already approved.")
                    : t("This code expired. Start again on the device.")}
            </p>
          )}
          {err && <p className="error">{err}</p>}
        </div>
        <div className="dialog-foot">
          <div className="grow" />
          <button className="btn ghost" onClick={onClose}>
            {t("Cancel")}
          </button>
          <button className="btn primary" disabled={busy || !waiting} onClick={() => void approve()}>
            {tc("sign-in", "Approve")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ApproveDevicePage({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState(() => new URLSearchParams(location.search).get("code")?.toUpperCase() ?? "");
  const [device, setDevice] = useState<Device | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const isDesktop = /^trail desktop\b/i.test(device?.client ?? "");

  useEffect(() => {
    api.me().then(
      (m) => setMe(`${m.name} · ${m.workspace.name}`),
      () => setMe(null),
    );
  }, []);
  useEffect(() => {
    setDevice(null);
    setErr(null);
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return;
    // What's described is what's approved: an answer about a code typed before doesn't count.
    let stale = false;
    api.device(code).then(
      (d) => stale || setDevice(d),
      (e) => stale || setErr(shownError(e)),
    );
    return () => {
      stale = true;
    };
  }, [code]);

  async function approve() {
    setBusy(true);
    try {
      await api.approveDevice(code);
      setApproved(true);
      // The desktop app signs itself in now; hand the person back to it.
      if (isDesktop) location.href = "trail://signed-in";
    } catch (e) {
      setErr(shownError(e));
    } finally {
      setBusy(false);
    }
  }

  if (approved)
    return isDesktop ? (
      <AuthCard title={t("Signed in")}>
        <p className="auth-text">{t("Back to the Trail app.")}</p>
        <a className="btn primary auth-submit" href="trail://signed-in">
          {t("Open Trail")}
        </a>
      </AuthCard>
    ) : (
      <AuthCard title={t("Signed in")}>
        <p className="auth-text">{t("{device} can go on. You can close this tab.", { device: deviceName(device) })}</p>
        <button className="btn primary auth-submit" onClick={onDone}>
          {t("Open Trail")}
        </button>
      </AuthCard>
    );
  if (denied)
    return (
      <AuthCard title={t("Nothing was approved")}>
        <p className="auth-text">{t("{device} isn't signed in. Its code runs out by itself.", { device: deviceName(device) })}</p>
        <button className="btn primary auth-submit" onClick={onDone}>
          {t("Open Trail")}
        </button>
      </AuthCard>
    );
  const waiting = device?.state === "waiting";
  return (
    <AuthCard title={t("Approve a sign-in")}>
      {(!device || waiting) && <p className="auth-text">{t("Check that this code matches the one on the device that's signing in.")}</p>}
      <input
        className="field auth-code"
        aria-label={tc("sign-in", "Code")}
        placeholder="ABCD-EFGH"
        maxLength={9}
        value={code}
        onChange={(e) => {
          const raw = e.target.value
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, "")
            .slice(0, 8);
          setCode(raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw);
        }}
      />
      {device && (
        <p className="auth-text">
          {waiting && device.agent?.client
            ? rich("{device} wants to sign in as your agent. It acts as your agent and can't sign in as you.", { device: <b>{deviceName(device)}</b> })
            : waiting
              ? me
                ? rich("{device} wants to sign in as {who}.", { device: <b>{device.client}</b>, who: me })
                : rich("{device} wants to sign in as you.", { device: <b>{device.client}</b> })
              : device.state === "approved" || device.state === "used"
                ? t("This code was already approved.")
                : t("This code expired. Start again on the device.")}
        </p>
      )}
      {err && <p className="error">{err}</p>}
      {(!device || waiting) && (
        <button className="btn primary auth-submit" disabled={busy || !waiting} onClick={() => void approve()}>
          {tc("sign-in", "Approve")}
        </button>
      )}
      <button className={`btn auth-submit ${device && !waiting ? "primary" : "ghost"}`} disabled={busy} onClick={() => (waiting ? setDenied(true) : onDone())}>
        {waiting ? t("Deny") : t("Open Trail")}
      </button>
    </AuthCard>
  );
}

// ---- signed out -------------------------------------------------------------------

export function SignInScreen({ onDone, note, error }: { onDone: () => void; note?: string; error?: string | null }) {
  const host = getHost();
  const place = host.place?.() ?? null;
  // The desktop app's first screen: signing in, to the cloud unless they name their own server, and Trail on
  // this computer with no account a click away; signing in later brings everything here along (Settings).
  const canLocal = !!host.startLocal && !!place?.available;
  const [server, setServer] = useState(() => (place?.local ? null : host.serverUrl?.()) ?? CLOUD_URL);
  const [starting, setStarting] = useState(false);
  const [pending, setPending] = useState<{ user_code: string; verify_url: string; expires_at?: string; cancel?: () => void } | null>(null);
  const [err, setErr] = useState<string | null>(error ?? null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const status = useAuthStatus();

  async function deviceSignIn() {
    setErr(null);
    try {
      await host.deviceSignIn!(server.trim(), setPending);
      onDone();
    } catch (e) {
      setPending(null);
      // Cancelled: nothing went wrong.
      if (!(e instanceof Error && e.name === "AbortError")) setErr(shownError(e));
    }
  }

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const { token } = await api.login(email.trim(), password, browserLabel());
      host.signIn?.(token);
      onDone();
    } catch (e) {
      setErr(shownError(e));
      setBusy(false);
    }
  }

  // The desktop app keeps its token out of the page: it signs in through the browser.
  function useHere() {
    setStarting(true);
    setErr(null);
    host.startLocal!(place?.name ?? "").then(onDone, (e: unknown) => {
      setErr(shownError(e));
      setStarting(false);
    });
  }
  if (host.deviceSignIn)
    return (
      <AuthCard title={t("Sign in to Trail")}>
        {pending ? (
          <>
            <p className="auth-text">{t("Approve this computer in your browser. It shows this code:")}</p>
            <div className="auth-code-show">{pending.user_code}</div>
            {pending.expires_at && (
              <p className="hint">
                {t("The code is good for {minutes} minutes, until {time}.", {
                  minutes: Math.max(1, Math.round((Date.parse(pending.expires_at) - Date.now()) / 60_000)),
                  time: new Date(pending.expires_at).toLocaleTimeString(language(), { timeStyle: "short" }),
                })}
              </p>
            )}
            <p className="hint">
              {rich("Browser didn't open? <a>Open the page</a>", {
                a: (s) => (
                  <a href={pending.verify_url} target="_blank" rel="noreferrer">
                    {s}
                  </a>
                ),
              })}
            </p>
            <button
              className="btn ghost auth-submit"
              onClick={() => {
                pending.cancel?.();
                setPending(null);
              }}
            >
              {t("Cancel")}
            </button>
          </>
        ) : (
          <form
            className="auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              void deviceSignIn();
            }}
          >
            <label className="field-label" htmlFor="si-server">
              {t("Server")}
            </label>
            <input id="si-server" className="field" value={server} onChange={(e) => setServer(e.target.value)} placeholder="https://trail.example.com" />
            {err && <p className="error">{err}</p>}
            <button className="btn primary auth-submit" disabled={!server.trim() || starting}>
              {t("Sign in with your browser")}
            </button>
            {canLocal && (
              <>
                <Or />
                <button type="button" className="btn auth-submit" disabled={starting} onClick={useHere}>
                  {starting ? t("Starting…") : t("Use it on this computer, without an account")}
                </button>
                <p className="hint">{t("Sign in later, and everything here comes along.")}</p>
              </>
            )}
          </form>
        )}
      </AuthCard>
    );

  // Once the ways in are known, so the form doesn't change under someone typing. Where anyone can sign up (the
  // cloud), Google is the only way in; a server of one's own also takes a password.
  const form = status?.signup ? (
    <>
      <div className="auth-form">
        <GoogleButton returnTo={location.pathname + location.search} />
        {err && <p className="error">{err}</p>}
      </div>
      <Terms status={status} />
    </>
  ) : (
    <>
      <form className="auth-form" onSubmit={(e) => void login(e)}>
        {status?.google && (
          <>
            <GoogleButton returnTo={location.pathname + location.search} />
            <Or />
          </>
        )}
        <label className="field-label" htmlFor="si-email">
          {t("Email")}
        </label>
        <input
          id="si-email"
          className="field"
          type="email"
          autoComplete="email"
          autoFocus={!status?.google}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <label className="field-label" htmlFor="si-pw">
          {t("Password")}
        </label>
        <input id="si-pw" className="field" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <p className="error">{err}</p>}
        <button className="btn primary auth-submit" disabled={busy || !email.trim() || !password}>
          {t("Sign in")}
        </button>
      </form>
      <p className="hint">{t("Forgot it? Ask your workspace admin for a reset link.")}</p>
    </>
  );
  if (status?.setup_needed)
    return (
      <AuthCard title={t("This Trail isn't set up yet")}>
        <p className="auth-text">
          {rich("The server printed a setup link when it started. Lost it? Run <code>trail-server setup-link</code>.", { code: (s) => <code>{s}</code> })}
        </p>
      </AuthCard>
    );
  return (
    <AuthCard title={t("Sign in to Trail")}>
      {note ? (
        <p className="auth-text">{note}</p>
      ) : (
        <p className="auth-text">
          {t("The one ledger you share with all your agents.")}
          {status && (
            <>
              <br />
              <span className="hint">{status.signup ? t("New here? Continue with Google.") : t("Invite only for now.")}</span>
            </>
          )}
        </p>
      )}
      {status && form}
    </AuthCard>
  );
}

// ---- dialogs on a signed-in device ---------------------------------------------------------

function QrCode({ text, size = 200 }: { text: string; size?: number }) {
  const qr = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    return q;
  }, [text]);
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return (
    <svg className="qr" width={size} height={size} viewBox={`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label={t("QR code")} shapeRendering="crispEdges">
      <rect x="-2" y="-2" width={n + 4} height={n + 4} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

function CopyLink({ url }: { url: string }) {
  const [copied, copy] = useCopy();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="copy-link">
      <input ref={ref} className="field" readOnly value={url} aria-label={t("Link")} onFocus={(e) => e.currentTarget.select()} />
      <button className="btn" onClick={() => copy(url, ref.current)}>
        <Icon name="link" size={14} />
        {copied ? t("Copied") : t("Copy")}
      </button>
    </div>
  );
}

/** "device": a QR code and link that sign this person in elsewhere. "invite": a link for someone new. */
export function SignInLinkDialog({
  kind,
  person,
  onClose,
}: {
  kind: "device" | "invite" | "reset";
  person?: { id: string; name: string };
  onClose: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.createSignInLink(kind, person?.id).then(
      (l) => setUrl(l.url),
      (e) => setErr(shownError(e)),
    );
  }, [kind, person?.id]);
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-labelledby="sil-title"
        tabIndex={-1}
        ref={(el) => el?.focus()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <div className="dialog-head">
          <div className="dialog-title">
            <b id="sil-title">
              {kind === "device"
                ? t("Sign in your phone")
                : kind === "invite"
                  ? t("Invite someone")
                  : person
                    ? t("Reset {name}'s password", { name: person.name })
                    : t("Reset their password")}
            </b>
            <div className="meta">
              {kind === "device"
                ? t("Scan with the phone's camera. Works once, for 10 minutes.")
                : kind === "invite"
                  ? t("Send this to the person joining. Works once, for 7 days.")
                  : t("Send this to them. Works once, for 24 hours.")}
            </div>
          </div>
          <button className="ib sm" aria-label={t("Close (Esc)")} data-tip={t("Close")} data-keys="Esc" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>
        <div className="dialog-body centered">
          {err && <p className="error">{err}</p>}
          {!url && !err && <p className="meta">{t("Making a link…")}</p>}
          {url && kind === "device" && <QrCode text={url} />}
          {url && <CopyLink url={url} />}
        </div>
      </div>
    </div>
  );
}
