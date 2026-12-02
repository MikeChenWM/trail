// The database the store talks to: the small part of Cloudflare D1's API that Trail uses, backed by a
// SQLite file through node:sqlite. Keeping D1's shape keeps the store unchanged and portable.
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

export interface Result<T = Record<string, unknown>> {
  results: T[];
  success: true;
  /** size_after: the database's bytes once the statement is done, as D1 gives it; here only from run(). */
  meta: { changes: number; last_row_id: number; size_after?: number };
}

export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<Result<T>>;
  run(): Promise<Result>;
}

export interface Db {
  prepare(sql: string): Statement;
  /** Runs the statements in order inside one transaction; any failure rolls all of them back. */
  batch<T = Record<string, unknown>>(statements: Statement[]): Promise<Result<T>[]>;
}

const READS = /^\s*(select|with|pragma)\b|\breturning\b/i;

function toSql(v: unknown): SQLInputValue {
  if (v === undefined) throw new TypeError("cannot bind undefined; use null");
  if (typeof v === "boolean") return v ? 1 : 0;
  return v as SQLInputValue;
}

class SqliteStatement implements Statement {
  private db: SqliteDb;
  readonly sql: string;
  private values: SQLInputValue[];
  constructor(db: SqliteDb, sql: string, values: SQLInputValue[] = []) {
    this.db = db;
    this.sql = sql;
    this.values = values;
  }
  bind(...values: unknown[]): Statement {
    return new SqliteStatement(this.db, this.sql, values.map(toSql));
  }
  private stmt(): StatementSync {
    return this.db.statement(this.sql);
  }
  exec<T>(): Result<T> {
    if (READS.test(this.sql)) {
      const results = this.stmt().all(...this.values) as T[];
      return { results, success: true, meta: { changes: 0, last_row_id: 0 } };
    }
    const r = this.stmt().run(...this.values);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async first<T>(): Promise<T | null> {
    return (this.stmt().get(...this.values) as T | undefined) ?? null;
  }
  async all<T>(): Promise<Result<T>> {
    return this.exec<T>();
  }
  async run(): Promise<Result> {
    const r = this.exec<Record<string, unknown>>();
    r.meta.size_after = this.db.bytes();
    return r;
  }
}

export class SqliteDb implements Db {
  readonly raw: DatabaseSync;
  private cache = new Map<string, StatementSync>();

  constructor(path: string) {
    this.raw = new DatabaseSync(path);
    this.raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  }
  statement(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }
  prepare(sql: string): Statement {
    return new SqliteStatement(this, sql);
  }
  bytes(): number {
    const pages = this.statement("PRAGMA page_count").get() as { page_count: number };
    const size = this.statement("PRAGMA page_size").get() as { page_size: number };
    return pages.page_count * size.page_size;
  }
  async batch<T>(statements: Statement[]): Promise<Result<T>[]> {
    this.raw.exec("BEGIN IMMEDIATE");
    try {
      const out = statements.map((s) => (s as SqliteStatement).exec<T>());
      this.raw.exec("COMMIT");
      return out;
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    }
  }
}
