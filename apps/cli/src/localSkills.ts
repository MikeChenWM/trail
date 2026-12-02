// A skill in a folder on this machine, for `trail skills add <folder>`. It only reads.
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { join, relative } from "node:path";
import { MAX_SKILL_BYTES, foundFrom, type FoundSkill, type SkillFile } from "@trail/core";

const IGNORED = new Set([".git", ".DS_Store", "node_modules", "__pycache__", ".trail-skill.json"]);
const MAX_FOLDER_FILES = 200;

/** A folder's files as a skill would keep them. Links that point out of it are left out. */
function readFolder(dir: string): SkillFile[] {
  const out: SkillFile[] = [];
  const root = realpathSync(dir);
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (IGNORED.has(e.name) || out.length >= MAX_FOLDER_FILES) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        const st = statSync(p);
        // Too big to keep anyway; enough of it to say so.
        const text = st.size > MAX_SKILL_BYTES ? "x".repeat(MAX_SKILL_BYTES + 1) : readFileSync(p, "utf8");
        out.push({ path: relative(root, p).split("\\").join("/"), text, ...(st.mode & 0o111 ? { exec: true } : {}) });
      }
    }
  };
  walk(root);
  return out.sort((a, b) => Number(b.path === "SKILL.md") - Number(a.path === "SKILL.md") || a.path.localeCompare(b.path));
}

export const machineName = () => hostname().replace(/\.local$/, "");

/** The skill in a folder a person names. */
export function folderSkill(dir: string): FoundSkill | null {
  return foundFrom(readFolder(dir), { label: machineName() });
}
