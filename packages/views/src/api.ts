import { onlyThisMachine, type Language, type LanguageTag, type Piece } from "@trail/core";
import { msg, plural, t } from "./i18n";
import type {
  AppUpdate,
  Brief,
  AgentInfo,
  AgentStats,
  AgentTool,
  AuthStatus,
  CliCommand,
  Move,
  MoveDone,
  Place,
  AgentSettingsInput,
  Skill,
  SkillDetail,
  SkillState,
  CreateItemInput,
  DecisionTrace,
  Item,
  ItemDetail,
  JobId,
  Person,
  Project,
  RedeemInput,
  ResultFileBody,
  ResultText,
  Session,
  SignInLinkInfo,
  Storage,
} from "@trail/core";

/** Server-side cap per list request. */
export const LIST_LIMIT = 500;

/**
 * Where the views run. The web app talks to the server with fetch and keeps the token in the
 * browser; the desktop app keeps the token in its main process and proxies requests over IPC.
 * The views only ever see this interface.
 */
export interface Host {
  /**
   * Call the Trail API (`path` is relative to /api/v1). Resolves with the HTTP status and parsed JSON.
   * `as` is the person on screen, sent as the trail-as header: the server refuses if it's someone else.
   */
  request(method: string, path: string, body?: unknown, as?: string): Promise<{ status: number; data: unknown }>;
  /** A file's bytes, with the same sign-in as `request`. */
  file(path: string, as?: string): Promise<{ status: number; blob: Blob | null }>;
  /** False when there are certainly no credentials, so the sign-in screen can show without a round trip. */
  hasCredentials(): boolean;
  /** Save a token made for this device. Hosts that sign in elsewhere leave this out. */
  signIn?(token: string): void;
  /** Forget the credentials and end them on the server, at once or as soon as it can be reached. */
  signOut?(): void;
  /** The server this host talks to, if it lets people choose one (the desktop app). */
  serverUrl?(): string | null;
  /** The agent tools installed on this machine (the desktop app looks). Browsers leave this out. */
  agentTools?(): Promise<AgentTool[]>;
  /** Skills changed: the desktop app sees that the agents on this machine know. */
  skillsChanged?(): void;
  /** This machine's name, as agents running on it register. */
  hostname?(): string;
  /** The `trail` command the desktop app carries, in ~/.local/bin. Browsers leave these out. */
  cliCommand?(): Promise<CliCommand>;
  setCliCommand?(on: boolean): Promise<CliCommand>;
  /** The desktop app updating itself: where it stands, each change, checking now, restarting into it. */
  appUpdate?(): AppUpdate;
  onAppUpdate?(cb: (u: AppUpdate) => void): () => void;
  checkForUpdates?(): void;
  restartToUpdate?(): void;
  /** A sign-in started on this machine (`trail login`) for the person on screen to approve, by its code. */
  onApproveHere?(cb: (code: string) => void): () => void;
  /** Show a system notification; `onClick` runs after the app is brought forward. Browsers leave this out. */
  notify?(n: { title: string; body: string }, onClick: () => void): void;
  /** How many wait on the person, on the app's icon; 0 takes it off. Browsers leave this out. */
  setBadge?(n: number): void;
  /** Settings… picked in the desktop app's menu. Browsers leave this out. */
  onMenu?(cb: (what: "settings") => void): () => void;
  /** The desktop app matches its native window chrome to the theme. */
  setTheme?(theme: "system" | "light" | "dark"): void;
  /**
   * Sign in with a device code: the host asks `server` for a code, shows it through `onCode`, opens
   * the browser to approve it, and resolves once approved. The desktop app keeps the token itself.
   */
  deviceSignIn?(server: string, onCode: (c: { user_code: string; verify_url: string; expires_at?: string }) => void): Promise<void>;
  /** Where the records are: on this computer (the desktop app runs Trail itself) or on a server. */
  place?(): Place | null;
  /** Start Trail on this computer as `name`, signed in to it. */
  startLocal?(name: string): Promise<void>;
  /**
   * Sign in from this computer: everything here moves to `server`, into the person's empty workspace there. Its
   * sign-in code comes through `onCode`, as with deviceSignIn. Afterwards the host is signed in there.
   */
  moveUp?(server: string, onCode: (c: { user_code: string; verify_url: string; cancel: () => void }) => void): Promise<MoveDone | { recordsThere: number }>;
  /**
   * After moveUp found records of its own there (`recordsThere`): sign in there anyway, this computer's
   * records staying here as they are, never mixed with those.
   */
  signInKeepingHere?(): Promise<void>;
}

let host: Host | null = null;

export function setHost(h: Host) {
  host = h;
}

export function getHost(): Host {
  if (!host) throw new Error("setHost() must be called before rendering the views");
  return host;
}

export class ApiError extends Error {
  code: string;
  status: number;
  details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * What the server says a person may meet on these pages, word for word, so it can show in their language.
 * Anything else it says shows as it came (English), and the codes below cover what changes from call to call.
 */
const SERVER_SAID: ReadonlySet<string> = new Set([
  msg("Wrong email or password."),
  msg("Your current password is wrong."),
  msg("This sign-in link doesn't exist. Ask for a new one."),
  msg("This sign-in link was just used. Ask for a new one."),
  msg("This sign-in request expired. Start again."),
  msg("This sign-in request was already used. Start again."),
  msg("This sign-in request expired or was already approved. Start again on the device."),
  msg("No sign-in request has this code. Check it, or start again on the device."),
  msg("New accounts here come through Google: continue with Google."),
  msg("This server doesn't have Google sign-in set up."),
  msg("This server already has a workspace. Ask its admin for an invite."),
  msg("Add your email: it's what you sign in with."),
  msg("Choose a new password."),
  msg("Setting up needs a workspace name and a prefix."),
  msg("Setting up needs a workspace name and a prefix of 1-5 letters or digits."),
  msg("Only a workspace admin can rename it."),
  msg("Only a workspace admin can invite people."),
  msg("Only a workspace admin can reset someone's password."),
  msg("No such person in this workspace."),
  msg("This person has no account."),
  msg("No such sign-in of yours, or it is already signed out."),
  msg("A newer proposal came in; read it again."),
  msg("This record has no such file."),
  msg("This record has no result yet."),
  msg("Two files have the same name."),
  msg("This device is signed in as someone else now."),
  msg("Something went wrong on the server."),
]);

/** What went wrong, for a person to read: in their language where Trail knows it, else the server's own words. */
export function shownError(e: unknown): string {
  if (!(e instanceof ApiError)) return e instanceof Error ? e.message : String(e);
  if (e.code === "offline" || e.code === "server_unreachable") return t("Can't reach the Trail server right now.");
  if (SERVER_SAID.has(e.message)) return t(e.message);
  switch (e.code) {
    case "workspace_moved": {
      const to = (e.details as { to?: unknown } | undefined)?.to;
      return typeof to === "string" ? movedText(to) : e.message;
    }
    case "version_conflict":
      return t("Someone changed this first. Read it again and retry.");
    case "locked": {
      const minutes = Number(/in (\d+) minute/.exec(e.message)?.[1]);
      return minutes
        ? plural(minutes, {
            one: "Too many wrong passwords. Try again in {n} minute, or ask your admin for a reset link.",
            other: "Too many wrong passwords. Try again in {n} minutes, or ask your admin for a reset link.",
          })
        : t("Too many wrong passwords. Try again later, or ask your admin for a reset link.");
    }
    case "unauthorized":
      return t("Your sign-in has ended. Sign in again.");
    case "expired_token":
    case "link_used":
      return t("This link or request has expired. Start again.");
    case "email_taken":
      return t("This email already belongs to another account.");
    case "name_taken":
      return t("Someone here already goes by that name.");
    case "confirm_mismatch":
      return t("That doesn't match. Type it exactly as shown.");
    case "admins_only":
      return t("Only a workspace admin can do this.");
    case "note_required":
      return t("Say what needs to change.");
    case "not_awaiting_approval":
      return t("This record isn't awaiting approval any more.");
    case "too_large":
      return t("This file is too large.");
    case "storage_full":
      return t("The workspace has no room for more files.");
    case "not_found": {
      const record = /^No record (\S+) in this workspace\.$/.exec(e.message)?.[1];
      return record ? t("No record {key} in this workspace.", { key: record }) : t("It isn't here, or it's gone.");
    }
    case "http_error":
      // A status and nothing more; what Trail said itself is in the person's language already.
      return /^HTTP \d+$/.test(e.message) ? t("The server said no ({status}).", { status: e.status }) : e.message;
  }
  if (e.status === 429) return t("Too many requests. Try again shortly.");
  if (e.status >= 500) return t("Something went wrong on the server.");
  return e.message;
}

/** The person on screen. Every call but the one that asks who is signed in is made as them. */
let person: string | undefined;
let onOther: () => void = () => undefined;

export function setPerson(id: string | null) {
  person = id ?? undefined;
}

export const personOnScreen = () => person;

/** Called when the server says this device is signed in as someone else than the person on screen. */
export function onSignedInAsOther(cb: () => void) {
  onOther = cb;
  return () => {
    onOther = () => undefined;
  };
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: { status: number; data: unknown };
  try {
    res = await getHost().request(method, path, body, path === "/me" ? undefined : person);
  } catch {
    throw new ApiError(0, "offline", t("Can't reach the Trail server right now."));
  }
  const { status, data } = res;
  if (status < 200 || status >= 300) {
    const e = (data as { error?: { code: string; message: string; details?: unknown } } | null)?.error;
    if (e?.code === "signed_in_as_other") onOther();
    throw new ApiError(status, e?.code ?? "http_error", e?.message ?? `HTTP ${status}`, e?.details);
  }
  return data as T;
}

export interface Me {
  id: string;
  name: string;
  kind: "human" | "agent";
  role?: "admin" | "member";
  /** `former_prefixes`: what its keys started with before it took this prefix; those keys still open. */
  workspace: { id: string; name: string; prefix: string; former_prefixes?: string[] };
  /** People only: their sign-in email, and which ways in they have. */
  email?: string | null;
  /** Their picture, from Google. */
  avatar?: string | null;
  sign_in?: { google: boolean; password: boolean };
  /** People only: what they do, and whether they've been asked. */
  job?: JobId | null;
  welcomed?: boolean;
  /** People only: the language their agents talk to them and write for them in; null until they say. */
  language?: Language | null;
  /** People only: the time zone their own device last said they're in, so their agents elsewhere show times on their clock. */
  time_zone?: string | null;
  /** The workspace's files against what it may keep. */
  storage?: Storage;
  /** People only: this is the workspace's copy from before it moved to another Trail, only to read. */
  moved?: { to: string; message: string };
}

/** Why a workspace here can only be read: where it moved to. */
export function movedText(to: string): string {
  if (onlyThisMachine(to)) return t("This workspace moved to a Trail only your computer reaches. Here it can only be read.");
  let server = to;
  try {
    server = new URL(to).host;
  } catch {
    // as it's written
  }
  return t("This workspace moved to {server}. Here it can only be read.", { server });
}

export const api = {
  /** What you do; null skips the question. */
  setJob: (job: JobId | null) => call<{ welcomed: boolean }>("PATCH", "/me", { job }),
  setLanguage: (language: LanguageTag) => call<{ language: Language }>("PATCH", "/me", { language }),
  setTimeZone: (zone: string) => call<{ time_zone: string }>("PATCH", "/me", { time_zone: zone }),
  signInLink: (code: string) => call<{ link: SignInLinkInfo }>("GET", `/auth/links/${encodeURIComponent(code)}`).then((r) => r.link),
  redeemSignInLink: (code: string, input: RedeemInput) => call<{ token: string }>("POST", `/auth/links/${encodeURIComponent(code)}/redeem`, input),
  /** A one-time link: "device" signs me in elsewhere; admins: "invite" lets someone join, "reset" lets a person set a new password. */
  createSignInLink: (kind: "device" | "invite" | "reset", principalId?: string) =>
    call<{ url: string; expires_at: string }>("POST", "/sign-in-links", { kind, principal_id: principalId }),
  authStatus: () => call<AuthStatus>("GET", "/auth/status"),
  login: (email: string, password: string, client: string) => call<{ token: string }>("POST", "/auth/login", { email, password, client }),
  setPassword: (input: { email?: string; current_password?: string; password: string }) => call<{ ok: true; email: string }>("POST", "/me/password", input),
  /** The workspace's name; admins only. */
  renameWorkspace: (name: string) => call<{ workspace: Me["workspace"] }>("PATCH", "/workspace", { name }),
  device: (code: string) => call<{ device: { client: string; state: string } }>("GET", `/device/${encodeURIComponent(code)}`).then((r) => r.device),
  approveDevice: (code: string) => call<{ ok: true }>("POST", `/device/${encodeURIComponent(code)}/approve`),
  me: () => call<Me>("GET", "/me"),
  /** Who is in the workspace: its people (emails only to people) and its agents. */
  principals: () => call<{ people: Person[]; agents: AgentInfo[] }>("GET", "/principals"),
  projects: () => call<{ projects: Project[] }>("GET", "/projects").then((r) => r.projects),
  /** A project's brief in full: the newest, or one version of it. */
  brief: (slug: string, rev?: number) => call<{ brief: Brief }>("GET", `/projects/${slug}/brief${rev ? `?rev=${rev}` : ""}`).then((r) => r.brief),
  /** `types`: comma-separated stage types; `pieces`: also the pieces of work going on (a record and its follow-ups). */
  list: (types: string, pieces = false) =>
    call<{ items: Item[]; has_more: boolean; pieces?: Piece[] }>("GET", `/items?type=${types}&limit=${LIST_LIMIT}${pieces ? "&pieces=1" : ""}`).then((r) => ({
      items: r.items,
      hasMore: r.has_more,
      pieces: r.pieces ?? [],
    })),
  /** Records anywhere in the workspace whose title or body matches, for jumping to them. */
  search: (q: string) => call<{ items: Item[] }>("GET", `/items?type=all&limit=20&q=${encodeURIComponent(q)}`).then((r) => r.items),
  get: (n: number) => call<{ item: ItemDetail }>("GET", `/items/${n}`).then((r) => r.item),
  create: (input: CreateItemInput) => call<{ item: ItemDetail }>("POST", "/items", input).then((r) => r.item),
  transition: (n: number, action: Move, to?: string, note?: string, version?: number) =>
    call<{ item: ItemDetail }>("POST", `/items/${n}/transition`, { action, to, note, version }).then((r) => r.item),
  /** Every decision on a record, with what each was decided from. */
  decisions: (n: number) => call<{ decisions: DecisionTrace[] }>("GET", `/items/${n}/decisions`).then((r) => r.decisions),
  /** A result's whole text: one version of it. */
  result: (n: number, rev: number) => call<{ result: ResultText }>("GET", `/items/${n}/result?rev=${rev}`).then((r) => r.result),
  /** A file that came with a result, with its content. */
  resultFile: (n: number, id: string) => call<{ file: ResultFileBody }>("GET", `/items/${n}/files/${id}`).then((r) => r.file),
  /** A stored file's bytes: video, PDF, large images. */
  storedFile: async (n: number, id: string): Promise<Blob> => {
    let res: { status: number; blob: Blob | null };
    try {
      res = await getHost().file(`/items/${n}/files/${id}/raw`, person);
    } catch {
      throw new ApiError(0, "offline", t("Can't reach the Trail server right now."));
    }
    if (!res.blob) throw new ApiError(res.status, "http_error", t("Can't open this file right now."));
    return res.blob;
  },
  deleteAgent: (id: string) => call<{ deleted: true }>("DELETE", `/agents/${encodeURIComponent(id)}`),
  /** How each agent the person may see did over the last AGENT_STATS_DAYS: read off events when asked. */
  agentStats: () => call<{ since: string; until: string; agents: AgentStats[] }>("GET", "/agents/stats"),
  /** Rename, set instructions, or stop / resume one of your agents. */
  updateAgent: (id: string, patch: AgentSettingsInput) => call<{ agent: AgentInfo }>("PATCH", `/agents/${id}`, patch).then((r) => r.agent),
  skills: () => call<{ skills: Skill[] }>("GET", "/skills").then((r) => r.skills),
  /** One skill with its files and history. */
  skill: (id: string) => call<{ skill: SkillDetail }>("GET", `/skills/${id}`).then((r) => r.skill),
  /** Approve, or send back, a skill, new or changed, that an agent proposed. */
  decideSkill: (id: string, proposalId: string, action: "approve" | "send_back", note?: string) =>
    call<{ skill: SkillDetail }>("POST", `/skills/${id}/decision`, { proposal_id: proposalId, action, note }).then((r) => r.skill),
  setSkill: (id: string, state: SkillState) => call<{ skill: SkillDetail }>("PATCH", `/skills/${id}`, { state }).then((r) => r.skill),
  /** Where you're signed in, and signing one of those devices out. */
  sessions: () => call<{ sessions: Session[] }>("GET", "/sessions").then((r) => r.sessions),
  revokeSession: (id: string) => call<{ ok: true }>("DELETE", `/sessions/${encodeURIComponent(id)}`),
  /** Everything in the workspace, as the JSON an export file holds. */
  exportAll: () => call<Record<string, unknown>>("GET", "/export"),
  /** Deletes the account for good; `confirm` is what the person typed (their email, or their name without one). */
  deleteAccount: (confirm: string) => call<{ deleted: true }>("DELETE", "/me", { confirm }),
};
