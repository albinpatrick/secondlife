import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { config } from './config.ts';

mkdirSync(dirname(config.dbPath), { recursive: true });
export const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

type P = string | number | null | undefined;
const clean = (a: P[]) => a.map((v) => (v === undefined ? null : v));
export const all = <T = any>(sql: string, ...p: P[]): T[] => db.prepare(sql).all(...clean(p)) as T[];
export const get = <T = any>(sql: string, ...p: P[]): T | undefined => db.prepare(sql).get(...clean(p)) as T | undefined;
export const run = (sql: string, ...p: P[]) => {
  const r = db.prepare(sql).run(...clean(p));
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
};

let depth = 0;
/** Run `fn` atomically. Nested calls join the outer transaction. BEGIN IMMEDIATE serialises writers. */
export function tx<T>(fn: () => T): T {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

export const now = (): string => new Date().toISOString();
export const plusMinutes = (m: number, from = Date.now()): string => new Date(from + m * 60000).toISOString();

export function migrate(dir = 'migrations'): string[] {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(all<{ name: string }>('SELECT name FROM schema_migrations').map((r) => r.name));
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    tx(() => {
      db.exec(readFileSync(join(dir, f), 'utf8'));
      run('INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)', f, now());
    });
    applied.push(f);
  }
  return applied;
}

export function audit(actor: number | null, action: string, entity: string, entityId: number | null, detail = ''): void {
  run('INSERT INTO audit_events(actor_id, action, entity, entity_id, detail, created_at) VALUES (?,?,?,?,?,?)', actor, action, entity, entityId, detail.slice(0, 500), now());
}
export function notify(userId: number, text: string, link = ''): void {
  run('INSERT INTO notifications(user_id, text, link, read, created_at) VALUES (?,?,?,0,?)', userId, text, link, now());
}
export const json = <T>(s: string | null | undefined, d: T): T => {
  try { return s ? (JSON.parse(s) as T) : d; } catch { return d; }
};
