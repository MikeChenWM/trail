// Applies migrations/*.sql in name order, once each, recording them in d1_migrations (the table
// wrangler used, so databases created before the move to Node keep working).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { SqliteDb } from "./db";

export function migrate(db: SqliteDb, dir: string): string[] {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS d1_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`);
  const done = new Set((db.raw.prepare("SELECT name FROM d1_migrations").all() as { name: string }[]).map((r) => r.name));
  const applied: string[] = [];
  for (const name of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    if (done.has(name)) continue;
    const sql = readFileSync(join(dir, name), "utf8");
    // Some migrations rebuild tables, which needs foreign keys off for the duration (as wrangler did).
    db.raw.exec("PRAGMA foreign_keys = OFF");
    db.raw.exec("BEGIN");
    try {
      db.raw.exec(sql);
      db.raw.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(name);
      db.raw.exec("COMMIT");
    } catch (e) {
      db.raw.exec("ROLLBACK");
      throw new Error(`migration ${name} failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      db.raw.exec("PRAGMA foreign_keys = ON");
    }
    applied.push(name);
  }
  return applied;
}

/** TRAIL_MIGRATIONS, else migrations/ next to the running file (bundled) or one level up (source). */
export function migrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const dir = [process.env.TRAIL_MIGRATIONS ?? "", join(here, "migrations"), join(here, "../migrations")]
    .filter(Boolean)
    .map((d) => resolve(d))
    .find((d) => existsSync(d));
  if (!dir) throw new Error("migrations directory not found (set TRAIL_MIGRATIONS)");
  return dir;
}
