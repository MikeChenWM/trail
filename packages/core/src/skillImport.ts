// Bringing in skills people already have: a zip, or a public address on GitHub or skills.sh. The same
// code runs in the CLI, the web app and the desktop app; it only reads, and nothing it reads is run.
import { MAX_SKILL_BYTES, MAX_SKILL_FILES, isScript, readSkill, runsCode, skillProblem, type SkillFile, type SkillMeta, type SkillSource } from "./skills.ts";

/** A skill found somewhere, before it's in Trail. */
export interface FoundSkill {
  name: string;
  title: string | null;
  description: string;
  needs: string | null;
  runs_code: boolean;
  source: SkillSource;
  /** The tools on this machine that have it. */
  clients: string[];
  /** The app that put it there and keeps it up to date, by the sign it left. */
  app: boolean;
  /** Why it can't be added, if so. */
  problem: string | null;
  /** Null until asked for (a link's are fetched when someone reads or picks it). */
  files: SkillFile[] | null;
}

const IGNORED = /(^|\/)(\.git|\.DS_Store|__MACOSX|node_modules|__pycache__|\.trail-skill\.json)(\/|$)/;

export function foundFrom(files: SkillFile[], source: SkillSource, more?: Partial<FoundSkill>): FoundSkill | null {
  const md = files.find((f) => f.path === "SKILL.md");
  if (!md) return null;
  const meta = readSkill(md.text);
  const bad = "problem" in meta;
  const given = /^name:\s*["']?([^"'\n]+)/m.exec(md.text)?.[1]?.trim().slice(0, 64);
  return {
    name: bad ? (given ?? "skill") : meta.name,
    title: bad ? null : meta.title,
    description: bad ? "" : meta.description,
    needs: bad ? null : meta.needs,
    runs_code: runsCode(files),
    source,
    clients: [],
    app: false,
    problem: skillProblem(files),
    files,
    ...more,
  };
}

/** The skills in a pile of files: every folder with a SKILL.md. */
export function skillFolders(files: SkillFile[]): { dir: string; files: SkillFile[] }[] {
  const dirs = files
    .filter((f) => /(^|\/)SKILL\.md$/.test(f.path) && !IGNORED.test(f.path))
    .map((f) => f.path.slice(0, -"SKILL.md".length))
    .sort((a, b) => a.length - b.length);
  // A SKILL.md inside another skill's folder belongs to that skill, unless the outer one is the root.
  const tops = dirs.filter((d) => !dirs.some((o) => o !== d && o !== "" && d.startsWith(o)));
  return tops.map((dir) => ({
    dir: dir.replace(/\/$/, ""),
    files: files
      .filter((f) => f.path.startsWith(dir) && !IGNORED.test(f.path) && (dir !== "" || !tops.some((o) => o !== "" && f.path.startsWith(o))))
      .map((f) => ({ ...f, path: f.path.slice(dir.length) }))
      .sort((a, b) => Number(b.path === "SKILL.md") - Number(a.path === "SKILL.md") || a.path.localeCompare(b.path)),
  }));
}

// ---- zip ---------------------------------------------------------------------------------------

async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    // Stop at the limit, however small the zip claimed to be.
    if (size > limit) {
      await reader.cancel();
      throw new Error("too big");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const MAX_ZIP_ENTRIES = 2000;

/** The text files in a zip. What isn't text stays in as unreadable, so the skill it belongs to says so. */
export async function readZip(zip: Uint8Array): Promise<SkillFile[]> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && end > zip.length - 65_558 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw new Error("That isn't a zip file.");
  const count = v.getUint16(end + 10, true);
  if (count > MAX_ZIP_ENTRIES) throw new Error(`That zip has ${count} files; zip just the skill's folder.`);
  let at = v.getUint32(end + 16, true);
  const out: SkillFile[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || v.getUint32(at, true) !== 0x02014b50) throw new Error("That zip is damaged.");
    const method = v.getUint16(at + 10, true);
    const size = v.getUint32(at + 20, true);
    const nameLen = v.getUint16(at + 28, true);
    const mode = v.getUint32(at + 38, true) >>> 16;
    const local = v.getUint32(at + 42, true);
    const path = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    // Folders, and links (which would point outside it).
    if (path.endsWith("/") || (mode & 0o170000) === 0o120000 || IGNORED.test(path)) continue;
    if (local + 30 > zip.length) throw new Error("That zip is damaged.");
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = zip.subarray(start, start + size);
    let data: Uint8Array;
    if (method === 0) data = raw;
    else if (method === 8) {
      try {
        data = await inflate(raw, MAX_SKILL_BYTES * 4);
      } catch {
        data = new Uint8Array([0]);
      }
    } else throw new Error("That zip is packed in a way Trail can't read; zip it again.");
    total += data.length;
    if (total > 20_000_000) throw new Error("That zip is too big; zip just the skill's folder.");
    out.push({ path, text: new TextDecoder().decode(data), ...(mode & 0o111 && (mode & 0o170000) === 0o100000 ? { exec: true } : {}) });
  }
  return out;
}

// ---- links -------------------------------------------------------------------------------------

export interface SkillLink {
  owner: string;
  repo: string;
  ref: string | null;
  path: string;
  /** skills.sh names the skill, not its folder. */
  skill: string | null;
}

/** Reads a GitHub or skills.sh address, or null when it's neither. */
export function parseSkillLink(text: string): SkillLink | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const parts = url.pathname
    .split("/")
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  if (parts.some((p) => p === "." || p === ".." || p.includes("/"))) return null;
  const [owner, repoRaw, ...rest] = parts;
  const repo = repoRaw?.replace(/\.git$/, "");
  if (!owner || !repo || !/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return null;
  if (host === "skills.sh") return { owner, repo, ref: null, path: "", skill: rest[0] ?? null };
  if (host !== "github.com") return null;
  if ((rest[0] === "tree" || rest[0] === "blob") && rest[1]) {
    const path = rest
      .slice(2)
      .join("/")
      .replace(/(^|\/)SKILL\.md$/, "");
    return { owner, repo, ref: rest[1], path, skill: null };
  }
  return rest.length ? null : { owner, repo, ref: null, path: "", skill: null };
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
}

type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

async function github<T>(get: Fetch, path: string): Promise<T> {
  const res = await get(`https://api.github.com/${path}`, { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(15_000) }).catch(
    () => null,
  );
  if (!res) throw new Error("Can't reach GitHub right now.");
  if (res.status === 404 || res.status === 422) throw new Error("GitHub has nothing public at that address.");
  if (res.status === 403 || res.status === 429) throw new Error("GitHub is limiting requests from here; try again in a while.");
  if (!res.ok) throw new Error(`GitHub answered with an error (${res.status}).`);
  return (await res.json()) as T;
}

const MAX_LINK_SKILLS = 60;

export interface OpenedLink {
  label: string;
  skills: FoundSkill[];
  /** A found skill with its files, fetched now. */
  load(s: FoundSkill): Promise<FoundSkill>;
}

/** What skills are behind a public address. Their files come when one is read or picked. */
export async function openSkillLink(link: SkillLink, get: Fetch = (u, i) => fetch(u, i)): Promise<OpenedLink> {
  const { owner, repo } = link;
  const commit = await github<{ sha: string; commit: { tree: { sha: string } } }>(
    get,
    `repos/${owner}/${repo}/commits/${encodeURIComponent(link.ref ?? "HEAD")}`,
  );
  const { tree, truncated } = await github<{ tree: TreeEntry[]; truncated: boolean }>(
    get,
    `repos/${owner}/${repo}/git/trees/${commit.commit.tree.sha}?recursive=1`,
  );
  const under = link.path ? `${link.path}/` : "";
  let dirs = tree
    .filter((e) => e.type === "blob" && e.path.startsWith(under) && /(^|\/)SKILL\.md$/.test(e.path) && !IGNORED.test(e.path))
    .map((e) => e.path.slice(0, -"SKILL.md".length).replace(/\/$/, ""));
  if (link.skill) {
    const named = dirs.filter((d) => d.split("/").at(-1) === link.skill);
    if (named.length) dirs = named.slice(0, 1);
  }
  if (!dirs.length)
    throw new Error(truncated ? "That repository is too big to look through; link to the skill's folder." : "There's no SKILL.md at that address.");
  if (dirs.length > MAX_LINK_SKILLS) throw new Error(`There are ${dirs.length} skills at that address; link to one folder.`);
  const raw = async (path: string) => {
    const res = await get(`https://raw.githubusercontent.com/${owner}/${repo}/${commit.sha}/${path.split("/").map(encodeURIComponent).join("/")}`, {
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!res?.ok) throw new Error("Can't read that from GitHub right now.");
    return res.text();
  };
  const entriesOf = (dir: string) =>
    tree.filter(
      (e) =>
        e.type === "blob" &&
        e.mode !== "120000" &&
        (dir ? e.path.startsWith(`${dir}/`) : !dirs.some((d) => d && e.path.startsWith(`${d}/`))) &&
        !IGNORED.test(e.path),
    );
  const rel = (dir: string, path: string) => (dir ? path.slice(dir.length + 1) : path);
  const found = new Map<FoundSkill, { dir: string; md: string }>();
  const skills = await Promise.all(
    dirs.map(async (dir) => {
      const md = await raw(dir ? `${dir}/SKILL.md` : "SKILL.md");
      const meta: SkillMeta | { problem: string } = readSkill(md);
      const entries = entriesOf(dir);
      const size = entries.reduce((sum, e) => sum + (e.size ?? 0), 0);
      const s = foundFrom([{ path: "SKILL.md", text: md }], {
        label: `github.com/${owner}/${repo}`,
        url: `https://github.com/${owner}/${repo}/tree/${commit.sha}${dir ? `/${dir}` : ""}`,
        repo: `${owner}/${repo}`,
        ...(link.ref && !/^[0-9a-f]{40}$/.test(link.ref) ? { ref: link.ref } : {}),
        path: dir,
        tree: dir ? tree.find((e) => e.type === "tree" && e.path === dir)?.sha : commit.commit.tree.sha,
      })!;
      if (entries.length > MAX_SKILL_FILES) s.problem ??= `It has ${entries.length} files; Trail keeps SKILL.md and up to ${MAX_SKILL_FILES - 1} more.`;
      if (size > MAX_SKILL_BYTES) s.problem ??= `Its files are ${Math.ceil(size / 1000)} KB together; Trail keeps up to ${MAX_SKILL_BYTES / 1000} KB.`;
      s.runs_code = s.runs_code || "problem" in meta || entries.some((e) => isScript({ path: e.path, text: "", exec: e.mode === "100755" }));
      s.files = null;
      found.set(s, { dir, md });
      return s;
    }),
  );
  return {
    label: `github.com/${owner}/${repo}`,
    skills: skills.sort((a, b) => a.name.localeCompare(b.name)),
    async load(s) {
      const at = found.get(s);
      if (!at || s.problem || s.files) return s;
      const files = await Promise.all(
        entriesOf(at.dir).map(async (e): Promise<SkillFile> => {
          const path = rel(at.dir, e.path);
          return { path, text: path === "SKILL.md" ? at.md : await raw(e.path), ...(e.mode === "100755" ? { exec: true } : {}) };
        }),
      );
      files.sort((a, b) => Number(b.path === "SKILL.md") - Number(a.path === "SKILL.md") || a.path.localeCompare(b.path));
      const full = foundFrom(files, s.source)!;
      Object.assign(s, { files, problem: full.problem, runs_code: full.runs_code });
      return s;
    },
  };
}
