# Production Deployment & Operations Guide

## 1. Architecture Overview (`docker-compose.prod.yml`)

Production runs six services behind a TLS reverse proxy:

- **`proxy` (`caddy:2-alpine`):** Terminates TLS automatically, redirects HTTP -> HTTPS, proxies `/api/*` to `api:3000`, proxies static SPA requests to `web:8080`, and applies `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and strict `Content-Security-Policy` ([Caddyfile](file:///C:/Users/HP/Desktop/Btech%20Project/docker/caddy/Caddyfile)).
- **`web` ([web.Dockerfile](file:///C:/Users/HP/Desktop/Btech%20Project/docker/web.Dockerfile)):** Multi-stage non-root `nginxinc/nginx-unprivileged` serving Vite production assets (`sourcemap: false`, zero inline scripts).
- **`api` & `worker` ([api.Dockerfile](file:///C:/Users/HP/Desktop/Btech%20Project/docker/api.Dockerfile)):** Multi-stage non-root `node:22-alpine` (`USER node`, read-only root FS + writable `/app/storage` volume) running Express 5 and BullMQ background jobs.
- **`db` (`postgres:16-alpine`) & `redis` (`redis:7-alpine`):** Internal backing stores with least-privilege DB roles initialized by [init.sql](file:///C:/Users/HP/Desktop/Btech%20Project/docker/postgres/init.sql) (`app_migrator` for DDL, `app_runtime` for DML only).

---

## 2. Deployment Steps

1. Prepare `.env.prod` from [.env.prod.example](file:///C:/Users/HP/Desktop/Btech%20Project/.env.prod.example) using secrets injected by your secret manager (never commit `.env.prod` to Git).
2. Set `SITE_ADDRESS` and `WEB_ORIGIN` to the exact HTTPS origin (`https://your-domain.example`).
3. Build images and start PostgreSQL & Redis first:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.prod up -d db redis
   ```
4. Apply Prisma migrations using `MIGRATION_DATABASE_URL` (`app_migrator`):
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm --no-deps \
     -e MIGRATION_DATABASE_URL="$MIGRATION_DATABASE_URL" api npm run db:migrate
   ```
5. Start the full production stack:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
   ```
6. Verify health endpoints:
   - `GET https://<SITE_ADDRESS>/api/v1/health/live` -> `200 {"data":{"status":"ok"}}`
   - `GET https://<SITE_ADDRESS>/api/v1/health/ready` -> `200`

---

## 3. Key Rotation Runbook (`SEC-CONFIG-03`, `SEC-CRYPTO-03`)

- **JWT Ed25519 Keys:** Generate new PEM pair, roll `JWT_PRIVATE_KEY_PEM` + `JWT_PUBLIC_KEY_PEM`, restart `api`; existing access JWTs expire within `<= 10 min` (`ACCESS_TOKEN_TTL_SEC=600`).
- **KEK Rotation:** Provision `KEK_V2`, increment `KEK_CURRENT_VERSION=2` while retaining `KEK_V1` in environment/KMS until wrapped `user_keys` and historical `claim_documents` are re-wrapped (`KeyWrapper` version tag tracks `kekVersion` per row).

---

## 4. Backup & Restore Drill (`SEC-PRIV-04`)

Reproducible scripts verify PostgreSQL custom-format dumps (`pg_dump -Fc`) and clean restores (`pg_restore`) into an ephemeral verification database (`legacy_restore_drill`) with row-count parity checks:

- **Linux / CI:** `./scripts/backup-restore-drill.sh`
- **Windows:** `powershell -ExecutionPolicy Bypass -File scripts/backup-restore-drill.ps1`

**Verified Drill Baseline (2026-12-13 against `db-test` / `legacy_test`):**

- Source counts (`users, assets, claims, audit_log`): `5, 2, 0, 1536`
- Dump artifact SHA-256: `C62E4C72C19CD1CA14E491248F6B43B73476168AA131E8337A8ADB67DA1302C1` (`251,959 bytes`)
- Restored counts in `legacy_restore_drill`: `5, 2, 0, 1536` (100% row parity, zero errors, ephemeral drill DB dropped afterward).

> In production deployments, encrypt off-site database dumps (`pg_dump`) and `vault_storage_data` snapshots together using KMS/age keys before archiving.
