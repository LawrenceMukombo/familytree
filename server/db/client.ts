import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { config } from '../config.ts';

export interface QueryResultLike<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

export interface DbClient {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResultLike<T>>;
  close(): Promise<void>;
}

interface JournalEntry {
  text: string;
  params?: unknown[];
}

let activeDb: DbClient | null = null;
let replayingJournal = false;

const LOCAL_JOURNAL_PATH = path.resolve(process.cwd(), 'storage', 'local-db.journal.jsonl');

function isWriteQuery(sql: string): boolean {
  const trimmed = sql.trim().toUpperCase();
  return (
    (trimmed.startsWith('INSERT ') || trimmed.startsWith('UPDATE ') || trimmed.startsWith('DELETE ')) &&
    !trimmed.includes('SCHEMA_MIGRATIONS')
  );
}

function appendJournalEntry(entry: JournalEntry) {
  fs.mkdirSync(path.dirname(LOCAL_JOURNAL_PATH), { recursive: true });
  fs.appendFileSync(LOCAL_JOURNAL_PATH, `${JSON.stringify(entry)}\n`, 'utf8');
}

function isTestInMemoryMode(): boolean {
  return config.useInMemoryPg || process.env.USE_INMEMORY_PG === 'true' || process.env.NODE_ENV === 'test';
}

export async function replayLocalJournalIfNeeded(db: DbClient): Promise<void> {
  if (config.databaseUrl || isTestInMemoryMode()) return;
  if (!fs.existsSync(LOCAL_JOURNAL_PATH)) return;

  const content = fs.readFileSync(LOCAL_JOURNAL_PATH, 'utf8');
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return;

  replayingJournal = true;
  try {
    for (const line of lines) {
      try {
        const entry = JSON.parse(line) as JournalEntry;
        await db.query(entry.text, entry.params);
      } catch {
        // Skip any superseded or non-applicable historical entry safely
      }
    }
  } finally {
    replayingJournal = false;
  }
}

export async function getDb(): Promise<DbClient> {
  if (activeDb) return activeDb;

  if (isTestInMemoryMode() || !config.databaseUrl) {
    const { newDb } = await import('pg-mem');
    const mem = newDb({ autoCreateForeignKeyIndices: true });
    const adapter = mem.adapters.createPg();
    const pool = new adapter.Pool();
    const persistToDisk = !isTestInMemoryMode();

    activeDb = {
      async query<T = Record<string, unknown>>(text: string, params?: unknown[]) {
        const res = await pool.query(text, params);
        if (persistToDisk && !replayingJournal && isWriteQuery(text)) {
          appendJournalEntry({ text, params });
        }
        return { rows: res.rows as T[], rowCount: res.rowCount };
      },
      async close() {
        await pool.end();
        activeDb = null;
      },
    };
    return activeDb;
  }

  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

  activeDb = {
    async query<T = Record<string, unknown>>(text: string, params?: unknown[]) {
      const res = await pool.query(text, params);
      return { rows: res.rows as T[], rowCount: res.rowCount };
    },
    async close() {
      await pool.end();
      activeDb = null;
    },
  };
  return activeDb;
}

export function setDbForTesting(db: DbClient | null) {
  activeDb = db;
}
