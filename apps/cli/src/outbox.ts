// New records made while the server couldn't be reached wait here, one file each (so agents working at
// the same time never overwrite each other's), and go out with the next command that gets through, as core's
// one policy for the CLI and the app says (outbox.ts there: duplicates, a project gone, a refusal). Only new
// records wait: every other change is about a record's state, which only the server knows.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { type CreateItemInput, sameCapture } from "@trail/core";
import { configPath, type Profile, writeWhole } from "./config.mjs";
import type { Checkout } from "./lib/checkout.ts";

export interface Waiting {
  id: string;
  /** Whose it is: the sign-in it was saved under. Only a hash of the token, never the token. */
  profile: string;
  url: string;
  signed_in_as: string;
  input: CreateItemInput & { key: string };
  /** An agent's record with no project, made in a code checkout: sent, it goes where trail new would put it there. */
  checkout?: Checkout;
  saved_at: string;
  /** The model the agent's session said it was when it made it, so it's sent with that one. */
  model?: string;
  /** Why the server refused it. It stays until someone sends it again or drops it. */
  refused?: string;
}

type Identity = Profile & { name: string };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const dir = () => join(dirname(configPath()), "outbox");
const file = (id: string) => join(dir(), `${id}.json`);

function write(w: Waiting) {
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeWhole(file(w.id), `${JSON.stringify(w, null, 2)}\n`, 0o600);
}

export function waiting(): Waiting[] {
  if (!existsSync(dir())) return [];
  const all: Waiting[] = [];
  for (const f of readdirSync(dir())) {
    if (!f.endsWith(".json")) continue;
    try {
      all.push(JSON.parse(readFileSync(join(dir(), f), "utf8")) as Waiting);
    } catch {
      // sent by another trail meanwhile, or not ours
    }
  }
  return all.sort((a, b) => a.saved_at.localeCompare(b.saved_at));
}

/** Saved under this very sign-in: what goes out by itself. */
export const isMine = (w: Waiting, p: Identity) => w.profile === p.name && w.url === p.url && w.signed_in_as === sha(p.token);

/** Saving the same title again (an agent retrying) keeps the one already waiting. */
export function save(p: Identity, input: Waiting["input"], checkout?: Checkout, model?: string | null): { entry: Waiting; already: boolean } {
  const sameCheckout = (w: Waiting) => w.checkout?.root === checkout?.root && w.checkout?.remote === checkout?.remote;
  const same = waiting().find((w) => isMine(w, p) && sameCapture(w.input, input) && (w.input.key === input.key || sameCheckout(w)));
  if (same) return { entry: same, already: true };
  const entry: Waiting = {
    id: sha(`${p.url}\n${p.name}\n${input.key}`).slice(0, 12),
    profile: p.name,
    url: p.url,
    signed_in_as: sha(p.token),
    input,
    ...(checkout ? { checkout } : {}),
    saved_at: new Date().toISOString(),
    ...(model ? { model } : {}),
  };
  write(entry);
  return { entry, already: false };
}

export const refuse = (w: Waiting, why: string) => write({ ...w, refused: why });
export const forget = (w: Waiting) => rmSync(file(w.id), { force: true });
