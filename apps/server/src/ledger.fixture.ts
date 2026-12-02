// A ledger shaped like one a person and their agents build over a week, made through the API as the CLI and the
// pages make it: for tests that pin what next, status and the lists say, and for measuring what they read.
// Made up, and the same every time for the same size: no randomness but a seeded one, and the clock set per call.

export type Call = (token: string, method: string, path: string, body?: unknown) => Promise<{ status: number; body: Record<string, unknown> }>;

export interface Ledger {
  /** The person's token, and each agent's. */
  person: string;
  agents: string[];
  /** When the ledger was made up to: ask with the clock here. */
  now: number;
  /** A session of the first agent with work open in it. */
  session: string;
  items: number;
}

/** A small seeded random, so the same size gives the same ledger. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const START = Date.parse("2026-11-01T08:00:00.000Z");
const HOSTS = ["studio", "air", "devbox"];
const CLIENTS = ["claude-code", "codex", "claude-code", "cursor", "claude-code", "codex"];
const PROJECTS = [
  { name: "Web", template: "release" },
  { name: "Mobile", template: "engineering" },
  { name: "Ops", template: "publishing" },
  { name: "Home", template: "personal" },
];
const STAGES: Record<string, { work: string; ask: string; drop: string }> = {
  engineering: { work: "in-progress", ask: "shipped", drop: "wont-do" },
  release: { work: "in-progress", ask: "ready-to-merge", drop: "wont-do" },
  publishing: { work: "preparing", ask: "confirm", drop: "wont-do" },
  personal: { work: "following-up", ask: "my-call", drop: "wont-do" },
};
// Where each record ends up, as a ledger a week old has them: most finished, some in hand, a few waiting.
type Fate = "done" | "done_relayed" | "dropped" | "todo" | "captured" | "active" | "active_quiet" | "waiting" | "sent_back" | "go_ahead" | "approved_new";
// The first ones are each kind once, so a small ledger has every case; the rest by weight.
const EVERY: Fate[] = ["sent_back", "go_ahead", "approved_new", "waiting", "captured", "active", "active_quiet", "todo", "dropped", "done_relayed", "done"];
const WEIGHTS: [Fate, number][] = [
  ["done", 0.52],
  ["done_relayed", 0.27],
  ["dropped", 0.03],
  ["todo", 0.04],
  ["captured", 0.02],
  ["active", 0.07],
  ["active_quiet", 0.04],
  ["waiting", 0.01],
];

/**
 * Makes `items` records (188 is the size of a week's ledger), over the days before `now`, in a workspace whose person
 * signs in with `person` and has the engineering template's default project.
 */
export async function makeLedger(call: Call, setNow: (ms: number) => void, person: string, items = 188): Promise<Ledger> {
  const rnd = random(items);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const span = 6 * 86_400_000;
  const now = START + span + 3_600_000;
  let clock = START;
  const at = (ms: number) => {
    clock = Math.max(clock + 1000, ms);
    setNow(clock);
  };
  const ok = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await call(token, method, path, body);
    if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };

  at(START);
  await ok(person, "PATCH", "/me", { own_sessions: true }).catch(() => undefined);
  const slugs = ["general"];
  for (const p of PROJECTS) {
    at(clock);
    const made = (await ok(person, "POST", "/projects", p)) as { project: { slug: string } };
    slugs.push(made.project.slug);
  }
  const agents: string[] = [];
  for (const [k, client] of CLIENTS.entries()) {
    at(clock);
    const r = (await ok(person, "POST", "/agents/register", { client, host: HOSTS[k % HOSTS.length] })) as { token: string };
    agents.push(r.token);
  }

  // Each agent's sessions take two records each, as one started for a record and its follow-up would.
  const counts = CLIENTS.map(() => 0);
  let sessions = 0;
  const sessionOf = (agent: number) => {
    const id = `s${agent}-${(counts[agent]!++ >> 1) + 1}`;
    sessions++;
    return {
      client: CLIENTS[agent]!,
      id,
      host: HOSTS[agent % HOSTS.length]!,
      folder: `~/work/${id}`,
      branch: `work/${id}`,
      head: (0x1000000 + sessions * 7919).toString(16),
      ...(CLIENTS[agent] === "claude-code" ? { app: `local_${id}` } : {}),
    };
  };
  const changes = (head: string) => ({ branch: "work", base: "main", commits: 2, file_count: 3, added: 40, removed: 7, files: [], head });
  const picture = { name: "screen.png", type: "png", body: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==" };

  const fates: Fate[] = [];
  for (let n = 0; n < items; n++) {
    if (n < EVERY.length) fates.push(EVERY[n]!);
    else {
      let r = rnd();
      fates.push(WEIGHTS.find(([, w]) => (r -= w) < 0)?.[0] ?? "done");
    }
  }
  // The open ones come last, as they would: the newest are the ones still going; what went quiet is older.
  const old = (f: Fate) => f.startsWith("done") || f === "dropped" || f === "active_quiet";
  const finishedFirst = [...fates.filter(old), ...fates.filter((f) => !old(f))].map((f) => ({ f }));
  // What a person decided lately, on records made earlier: done once the week is made, on the clock it was decided.
  const lately: (() => Promise<unknown>)[] = [];

  let firstSession = "";
  const step = span / items;
  for (const [n, { f }] of finishedFirst.entries()) {
    const born = START + n * step;
    // Halfway through the week, an agent writes down where the web project stands.
    if (n === Math.floor(items / 2)) {
      at(born);
      await ok(agents[0]!, "POST", "/projects/web/brief", { body: "Where the web project stands: the sign-in works, the lists are next.", base: 0 });
    }
    const slug = f === "go_ahead" ? "web" : pick(slugs);
    const a = Math.floor(rnd() * agents.length);
    const agent = agents[a]!;
    const byPerson = f === "captured" || rnd() < 0.15;
    at(born);
    const followUp = n > 10 && rnd() < 0.25 ? { follow_up_of: `A-${Math.max(1, n - Math.floor(rnd() * 10))}` } : {};
    const made = (await ok(byPerson ? person : agent, "POST", "/items", {
      title: `Record ${n + 1}: ${pick(["fix", "add", "move", "check", "write"])} the ${pick(["page", "list", "sign-in", "export", "report", "invoice"])} ${n}`,
      body: `What it needs ${n}.`,
      priority: pick(["P1", "P2", "P2", "P3"]),
      project: slug,
      ...followUp,
    })) as { item: { number: number } };
    const num = made.item.number;
    if (f === "captured" || f === "todo") continue;
    const s = sessionOf(a);
    if (!firstSession && a === 0 && f === "active") firstSession = s.id;
    const stages = STAGES[slug === "general" ? "personal" : (PROJECTS.find((p) => p.name.toLowerCase() === slug)?.template ?? "personal")]!;
    const stageOf = (k: "work" | "ask" | "drop") => stages[k];
    at(born + step * 0.1);
    const moved = await call(agent, "POST", `/items/${num}/transition`, { action: "move", to: stageOf("work"), session: s });
    if (moved.status >= 300) continue;
    const comments = 1 + Math.floor(rnd() * 3);
    for (let c = 0; c < comments; c++) {
      at(born + step * (0.2 + c * 0.1));
      await ok(agent, "POST", `/items/${num}/comments`, { body: `Progress ${c + 1} on ${num}.` });
    }
    if (rnd() < 0.12) {
      at(clock);
      await ok(agent, "POST", `/items/${num}/links`, { url: `https://example.com/pull/${num}` });
    }
    if (rnd() < 0.1) {
      at(clock);
      await ok(agent, "PATCH", `/items/${num}`, {
        priority: "P1",
        version: ((await ok(agent, "GET", `/items/${num}`)) as { item: { version: number } }).item.version,
      });
    }
    if (f === "active") continue;
    if (f === "active_quiet") {
      // Its agent went quiet a day ago.
      continue;
    }
    if (f === "dropped") {
      at(born + step * 0.6);
      await ok(agent, "POST", `/items/${num}/transition`, { action: "move", to: stageOf("drop"), session: s, note: "Not needed after all." });
      continue;
    }
    at(born + step * 0.5);
    await ok(agent, "POST", `/items/${num}/result`, { body: `Done: what ${num} needed.\n\nMore about it.`, ...(rnd() < 0.5 ? { files: [picture] } : {}) });
    at(born + step * 0.6);
    const asked = await call(agent, "POST", `/items/${num}/transition`, {
      action: "move",
      to: stageOf("ask"),
      note: `Can ${num} close? It works; a yes only closes it.`,
      session: { ...s, head: (Number.parseInt(s.head, 16) + 1).toString(16) },
      changes: changes(s.head),
      show: [],
    });
    if (asked.status >= 300) continue;
    if (f === "waiting") continue;
    const decide = async () => {
      if (f === "sent_back") return ok(person, "POST", `/items/${num}/transition`, { action: "send_back", note: "The list still cuts off on a phone." });
      if (f === "done_relayed" || f === "go_ahead")
        await ok(agent, "POST", `/items/${num}/transition`, { action: "approve", said: "Yes, go ahead", summary: "They said yes." });
      else await ok(person, "POST", `/items/${num}/transition`, { action: "approve", note: "Looks right." });
      // Approved in a project that releases first: released, and confirmed online.
      if (slug !== "web" || f === "go_ahead") return;
      await ok(agent, "POST", `/items/${num}/transition`, { action: "move", to: "accepted-online", session: s, note: "Live; confirm?", show: [] });
      await ok(person, "POST", `/items/${num}/transition`, { action: "approve" });
    };
    if (f === "approved_new" || f === "go_ahead" || f === "sent_back") lately.push(decide);
    else {
      at(born + step * 0.8);
      await decide();
    }
  }
  for (const [k, decide] of lately.entries()) {
    at(now - 3_600_000 * 2 + k * 60_000);
    await decide();
  }
  // Agents look in now and then, and their main sessions hear of finished ones to tidy.
  for (let k = 0; k < Math.min(agents.length, 3); k++) {
    at(now - 600_000 + k * 1000);
    await ok(agents[k]!, "GET", `/next?session=main-${k}&client=claude-code&tidy=1`);
  }
  setNow(now);
  return { person, agents, now, session: firstSession || "s1", items };
}
