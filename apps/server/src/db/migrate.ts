import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { log } from '../log.ts';
import { pool } from './pool.ts';

/** Applies migrations/*.sql in order, each once and in its own transaction. */
export async function migrate(): Promise<void> {
  const base = import.meta.url.endsWith('.ts') ? '../../migrations/' : '../migrations/';
  const dir = fileURLToPath(new URL(base, import.meta.url));
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(727001)');
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await c.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.query('BEGIN');
      try {
        await c.query(await readFile(dir + f, 'utf8'));
        await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await c.query('COMMIT');
        log.info({ migration: f }, 'migration applied');
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      }
    }
  } finally {
    await c.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    c.release();
  }
}
