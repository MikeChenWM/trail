// `trail login` on this Mac, approved here in one step (docs/design.md, Releases). The CLI starts a device
// sign-in as always and leaves its code beside its config (APP_SIGN_IN); this process watches there,
// answers at once and has the main window ask the person (ApproveHereDialog in the views), which approves
// the code with the app's own sign-in. The CLI then gets a token of its own from the server, never the
// app's. Only something on this machine, running as the person, can write there, so a web page can't put
// a code in front of them this way.
import { mkdirSync, readFileSync, watch, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { APP_SIGN_IN } from "@trail/core";
import { configPath } from "../../../cli/src/config.mjs";
import { loadCredentials } from "./credentials";

interface Asked {
  url: string;
  user_code: string;
  expires_at: string;
}

function asked(raw: string): Asked | null {
  try {
    const a = JSON.parse(raw) as Partial<Asked>;
    if (typeof a.url !== "string" || typeof a.user_code !== "string" || typeof a.expires_at !== "string") return null;
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(a.user_code) || !(Date.parse(a.expires_at) > Date.now())) return null;
    return { url: new URL(a.url).origin, user_code: a.user_code, expires_at: a.expires_at };
  } catch {
    return null;
  }
}

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/** Watch for the CLI's requests while the app runs; `ask` puts one in front of the person. */
export function watchCliSignIns(ask: (code: string) => void) {
  const dir = dirname(configPath());
  let last = "";
  const look = () => {
    let raw: string;
    try {
      raw = readFileSync(join(dir, APP_SIGN_IN.request), "utf8");
    } catch {
      return;
    }
    if (raw === last) return;
    last = raw;
    const a = asked(raw);
    if (!a) return;
    const p = loadCredentials();
    // Signed in to that server here: the app asks. Elsewhere, or not at all: the CLI opens the browser.
    const here = !!p && originOf(p.url) === a.url;
    try {
      writeFileSync(join(dir, APP_SIGN_IN.reply), JSON.stringify({ user_code: a.user_code, answer: here ? "asking" : "elsewhere" }), { mode: 0o600 });
    } catch {
      return;
    }
    if (here) ask(a.user_code);
  };
  try {
    mkdirSync(dir, { recursive: true });
    watch(dir, look);
  } catch {
    // the check below still runs
  }
  setInterval(look, 1000);
  look();
}
