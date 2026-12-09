import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb, replayLocalJournalIfNeeded } from './client.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runMigrations(): Promise<string[]> {
  const db = await getDb();
  const candidates = [
    path.join(__dirname, 'migrations'),
    path.join(__dirname, 'db', 'migrations'),
    path.resolve(process.cwd(), 'server', 'db', 'migrations'),
  ];
  const migrationsDir = candidates.find((p) => fs.existsSync(p));
  if (!migrationsDir) {
    throw new Error(`Migrations directory not found. Checked: ${candidates.join(', ')}`);
  }

  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const appliedRes = await db.query<{ version: string }>('SELECT version FROM schema_migrations');
  const applied = new Set(appliedRes.rows.map((r) => r.version));

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    // Execute statements cleanly (compatible with both pg and pg-mem)
    const statements = sql
      .split(/;\s*(?:\r?\n|$)/)
      .map((s) =>
        s
          .split(/\r?\n/)
          .filter((line) => !line.trim().startsWith('--'))
          .join('\n')
          .trim()
      )
      .filter((s) => s.length > 0);

    for (const stmt of statements) {
      const upper = stmt.toUpperCase();
      if (
        (process.env.USE_INMEMORY_PG === 'true' || process.env.NODE_ENV === 'test' || !process.env.DATABASE_URL) &&
        (upper.includes('DROP CONSTRAINT') || upper.includes('ADD CONSTRAINT'))
      ) {
        continue;
      }
      await db.query(stmt);
    }
    await db.query('INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING', [file]);
    newlyApplied.push(file);
  }
  await replayLocalJournalIfNeeded(db);
  return newlyApplied;
}

