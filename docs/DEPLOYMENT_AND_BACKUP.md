# Deployment, Migrations & Backup/Recovery

## 1. Environment Variables

Configure via your host's secret manager or `.env` (never commit `.env`):
- `PORT` — HTTP port (default `3000`)
- `NODE_ENV=production`
- `APP_ORIGIN` — Public HTTPS origin
- `DATABASE_URL` — PostgreSQL connection string (`postgresql://user:pass@host:5432/familytree`)
- `SESSION_SECRET` — 32+ byte random secret
- `SESSION_TTL_HOURS` — Session expiry window (default `168`)
- `MEDIA_STORAGE_DIR` — Persistent directory (or mounted volume) for uploaded photos/documents
- `TRUST_PROXY=true` — Enable when running behind Nginx / reverse proxy with TLS

## 2. Database Migrations (Additive & Safe)

Migrations live in `server/db/migrations/` and are tracked in `schema_migrations`.
```bash
npm run build
npm run db:migrate
```
- Migrations use `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`.
- Never run destructive `DROP TABLE`, `TRUNCATE`, or `DELETE` commands in production migrations.
- **Rollback guidance:** Take a logical `pg_dump` before any schema release. If an application release must be rolled back, revert the application artifact while keeping additive columns/tables intact so no user data is lost.

## 3. Non-Destructive Deployment Pattern

```bash
git pull origin main
npm install
npm run build
npm run db:migrate
pm2 restart kinweave || pm2 start npm --name "kinweave" -- run start
pm2 save
```
Never overwrite `.env`, Nginx config, SSL certificates, or `MEDIA_STORAGE_DIR` during deployment.

## 4. Backup & Recovery

- **In-app Tree Snapshots:** Tree owners can create JSON snapshots from **Settings → Data Portability & Backups** and download full JSON or GEDCOM 5.5.1 exports at any time.
- **Database Backups:** Schedule encrypted daily `pg_dump -Fc` backups of PostgreSQL plus incremental backups of `MEDIA_STORAGE_DIR`.
- **Restore Drill:** Test restoring `pg_dump` into a staging database and verifying `/api/health`, login, and media downloads before public launch.
