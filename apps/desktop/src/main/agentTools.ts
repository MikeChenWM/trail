// The agent tools installed on this Mac (Claude, Codex, …), each given Trail's rules the first time
// it's seen. The rules code is the CLI's (`trail rules`); this adds what an app
// opened from Finder needs: the PATH the person's login shell would have.
import { app, Notification } from "electron";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { clientLabel, type AgentTool } from "@trail/core";
import { addRulesWhereMissing, findAgentTools } from "../../../cli/src/agentRules";
import { commandForRules } from "./cliCommand";
import { list, t } from "./words";

/**
 * Apps opened from Finder get a bare PATH; agent tools live where the person's shell puts them
 * (Homebrew, nvm, ~/.local/bin, …). Ask the login shell once: its PATH, or null when it didn't say.
 */
let loginOnce: Promise<string | null> | null = null;
export function loginShellPath(): Promise<string | null> {
  loginOnce ??= new Promise((resolve) => {
    const shell = process.env.SHELL || "/bin/zsh";
    execFile(shell, ["-ilc", 'printf "__trail_path__%s__trail_path__" "$PATH"'], { env: { ...process.env, TERM: "dumb" }, timeout: 8000 }, (err, out) => {
      resolve(err ? null : (/__trail_path__(.*)__trail_path__/.exec(out)?.[1] ?? null));
    });
  });
  return loginOnce;
}

/** The login shell's PATH and the usual places, where a tool may be though the shell doesn't say. */
async function shellPath(): Promise<string> {
  const home = homedir();
  const usual = ["/opt/homebrew/bin", "/usr/local/bin", `${home}/.local/bin`, `${home}/.bun/bin`, `${home}/.npm-global/bin`];
  const fromShell = await loginShellPath();
  return [...new Set([...(fromShell ?? process.env.PATH ?? "").split(delimiter), ...usual].filter(Boolean))].join(delimiter);
}

const toldFile = () => join(app.getPath("userData"), "told.json");
let notice: Notification | null = null;

/** Trail wrote in a file of theirs: the person hears it, once for each tool. */
function tell(added: AgentTool[], onClick: () => void) {
  let told: string[] = [];
  try {
    told = JSON.parse(readFileSync(toldFile(), "utf8")) as string[];
  } catch {
    // nothing told yet
  }
  const news = added.filter((t) => !told.includes(t.client));
  if (!news.length || !Notification.isSupported()) return;
  writeFileSync(toldFile(), JSON.stringify([...told, ...news.map((t) => t.client)]));
  notice = new Notification({
    title:
      news.length === 1
        ? t("{tool} now uses Trail", { tool: clientLabel(news[0]!.client) })
        : t("{tools} now use Trail", { tools: list(news.map((n) => clientLabel(n.client))) }),
    // Tools that read one file (a link) had it written once: it's named once, as the file it is.
    body: t("Trail added its rules to {files}", { files: list([...new Set(news.map((n) => n.rules_file ?? n.rules ?? ""))]) }),
  });
  notice.on("click", onClick);
  notice.on("close", () => (notice = null));
  notice.show();
}

/**
 * The agent tools on this Mac. The first time each is seen it gets Trail's rules, like `trail login`
 * gives them, unless the person switched that tool off before.
 */
export async function detectAgentTools(onNoticeClick: () => void): Promise<AgentTool[]> {
  const tools = await findAgentTools(await shellPath());
  // Named so the agents' first command works: `trail`, or this app's script by its path when the shell
  // doesn't find it.
  const given = await addRulesWhereMissing(tools, await commandForRules());
  tell(given, onNoticeClick);
  const added = new Set(given.map((t) => t.client));
  return tools.map((t) => (added.has(t.client) ? { ...t, uses_trail: true } : t));
}
