import fs from 'node:fs';
import path from 'node:path';

// Load local .env file if present (never modifies or creates .env)
function loadEnvIfPresent() {
  const envPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvIfPresent();

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  appOrigin: process.env.APP_ORIGIN || 'http://localhost:3000',
  databaseUrl: process.env.DATABASE_URL || '',
  useInMemoryPg: process.env.USE_INMEMORY_PG === 'true',
  sessionSecret: process.env.SESSION_SECRET || 'dev-only-session-secret-change-in-production',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 168),
  mediaStorageDir: path.resolve(process.cwd(), process.env.MEDIA_STORAGE_DIR || './storage/media'),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 25) * 1024 * 1024,
  trustProxy: process.env.TRUST_PROXY === 'true',
};
