# Platform Architecture (Phases 0–12)

This document explains **what** was built across Phases 0–12 of the Secure Digital Legacy Management Platform, **why** key architectural and security decisions were made, and **how** the pieces fit together.

---

## 1. System Overview & Monorepo Structure

The platform is built as a **modular monolith** in an npm workspaces monorepo so validation rules, TypeScript types, API handlers, and database invariants stay tightly aligned without distributed-service overhead.

```text
.
├── apps/
│   ├── api/                 # Express 5 REST API, BullMQ worker, Prisma + PostgreSQL 16
│   └── web/                 # React + Vite workspace placeholder (built in Phases 10–12)
├── packages/
│   └── shared/              # Single source of truth for Zod schemas, DTOs, and ERROR_CODES
├── docs/
│   ├── PROGRESS.md          # Phase tracker, deviations, deferred items
│   ├── api.md               # Human-readable endpoint reference (synced with OpenAPI 3.1)
│   ├── architecture.md      # This document
│   ├── threat-model.md      # STRIDE seed threat model (expanded in Phase 9)
│   └── adr/                 # Architecture Decision Records (0001-stack, 0002-crypto-and-storage)
└── docker-compose.yml       # Local PostgreSQL (dev & test), Redis, and Mailpit
```

### Why a Monorepo with `packages/shared`?

- **No contract drift:** Request/response Zod schemas (`auth.ts`, `phase4.ts`, `phase5.ts`, `phase6.ts`, `phase7.ts`) and error codes (`common.ts`) live once in `@legacy/shared` and are reused by API validation, OpenAPI 3.1 generation, and later the React frontend.
- **No circular workspace graphs:** Phase schema modules import only base primitives (`common.ts`) and earlier phase files, never `index.ts`.

---

## 2. Layered Backend Design & Dependency Injection

Every backend module in `apps/api/src/` follows strict downward dependency flow:

```mermaid
flowchart LR
    R[Routes + Middleware] --> C[Controller]
    C --> S[Service]
    S --> D[Pure Domain / AuthZ Policies]
    S --> REPO[Repository]
    REPO --> DB[(PostgreSQL 16)]
    S --> INFRA[Crypto / Storage / Audit / Mail / Queue]
    INFRA --> FS[(Encrypted Local Storage)]
    INFRA --> REDIS[(Redis / BullMQ)]
    INFRA --> SMTP[(Mailpit / SMTP)]
```

### Key Patterns Used

- **Composition Root ([container.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/container.ts)):** The single module that instantiates `PrismaClient`, `Redis`, `RateLimiterRedis`, `EnvKeyWrapper`, `JwtService`, `PostgresAuditLogger`, `StorageService`, `DocumentVerifier` instances, BullMQ `Queue`, and all controllers. Services accept interfaces (e.g., `Clock`, `MailSender`, `StorageService`, `KeyWrapper`, `DocumentVerifier`, `ClaimJobEnqueuer`) rather than global singletons.
- **Why this matters for security testing:** Integration tests inject `FakeClock`, `FakeMailSender`, offline `OcrDocumentVerifier`, and an in-memory `ClaimJobEnqueuer` into `createContainer`, testing real 15-minute account lockouts, 5-minute step-up expiration, and multi-day waiting periods deterministically in milliseconds without network access or `sleep()`.
- **Pure Domain Core (`domain/`, `authz/`):** Business rules with no DB or HTTP dependencies — `canActAsClaimVerifier`, `isVerifiedEmailMatch`, `evaluateClaimTransition`, and `summarizeVerifications` — are covered by fast unit and property-based tests (`fast-check`).

---

## 3. Request Security Pipeline ([app.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/app.ts))

Every HTTP request passes through an ordered defence-in-depth middleware chain before reaching a handler:

1. **Headers & Caching:** `helmet` strict security headers + `Cache-Control: no-store` on authenticated/sensitive responses.
2. **Correlation & Logging:** `requestIdMiddleware` attaches a UUID; `pino-http` logs structured metadata while redacting `authorization`, `cookie`, passwords, secrets, and tokens.
3. **Global Throttling:** Redis-backed IP rate limiting (`200 req/min`, returning `429` with `Retry-After`).
4. **Content-Type & Size Guards:** Enforces `application/json` (`415`) and a `100 KB` body limit (`413`), allowing `multipart/form-data` only on asset-file and claim-document upload endpoints.
5. **Authentication & Authorisation (`authenticate`, `declareAccess`, `requireRole`, `requireStepUp`):**
   - Access JWTs are verified (EdDSA) and cross-checked against the Redis/DB session so revocation is immediate.
   - Pre-MFA tokens (`amr: ['pwd']`) are denied everywhere except MFA enrollment, logout, and refresh.
   - **Deny-by-default routing:** Every mounted route must call `declareAccess(...)` or `requireRole(...)`; an automated router-walk integration test (`sec.authz.int.test.ts`) fails the build if any route lacks explicit access metadata.
6. **Validation & Errors:** Request `params`, `query`, and `body` are parsed against strict Zod schemas (`.strict()` rejects unknown fields with `422`), and errors render as RFC 9457 `application/problem+json` without stack traces or internal details.

---

## 4. Phase-by-Phase Architecture Decisions (Phases 0–7)

### Phase 0: Foundations and Guardrails

- **What we did:** Initialised the npm workspaces TypeScript monorepo (`strict: true`, `exactOptionalPropertyTypes: true`), ESLint (`typescript-eslint` + `eslint-plugin-security`), Prettier, Husky + `lint-staged` + `commitlint`, Vitest (`unit` and `integration` projects), Docker Compose backing services, and seeded [threat-model.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/threat-model.md) + [0001-stack.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/adr/0001-stack.md).
- **Why & How:** Catching unsafe patterns (`no-explicit-any`, `security/detect-object-injection`, raw SQL warnings), formatting drift, and non-conventional commits at commit time keeps security hygiene consistent as the codebase grows. Local Postgres (`db`) was mapped to host port `5434` (`db-test` on `5433` with `tmpfs`) to coexist cleanly with existing local PostgreSQL listeners on `5432`.

### Phase 1: Database Schema & Least Privilege

- **What we did:** Modelled 18 tables and 10 enums in [schema.prisma](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/prisma/schema.prisma) with a hand-augmented initial migration ([migration.sql](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/prisma/migrations/20261212000001_init/migration.sql)) and idempotent dev seed ([seed.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/prisma/seed.ts)).
- **Why & How:** Application code can have bugs, so critical invariants are enforced in PostgreSQL itself:
  - **Privilege separation:** `app_migrator` owns DDL migrations, while the running API uses `app_runtime` (DML-only, cannot `DROP`/`ALTER` or bypass triggers).
  - **Database triggers & constraints:** `trg_asset_grants_same_owner` guarantees a release grant cannot link one owner's asset to another owner's contact; `trg_audit_append_only` blocks `UPDATE`/`DELETE` on `audit_log`; `uq_claims_one_open` partial unique index permits only one active claim per `(contact_id, trigger)`; `users_email_check` enforces lowercase normalized emails; `ON DELETE RESTRICT` prevents deleting contacts/grants tied to claims or releases.
  - **Outbox pattern:** `notifications` stores pending emails inside the same DB transaction as state changes so emails are never lost or sent for rolled-back transactions.

### Phase 2: API Skeleton & OpenAPI 3.1

- **What we did:** Built Express 5 app wiring (`app.ts`), health endpoints (`/health/live`, `/health/ready`), RFC 9457 error handling (`errors.ts`), Redis rate limiting (`rate-limit.ts`), and automated OpenAPI 3.1 generation (`openapi.ts`) served only in non-production at `/api/docs`.
- **Why & How:** Separating `createApp()` from `server.ts` lets `supertest` integration tests run against the exact production middleware stack without binding a network port.

### Phase 3: Authentication, MFA & Session Management

- **What we did:** Built `/auth/*` and `/me/mfa/*` endpoints with Argon2id hashing (`SEC-AUTH-01`), `zxcvbn` strength checks, mandatory TOTP enrollment (`otplib` + QR data URL), 10 single-use recovery codes, Ed25519 JWT access tokens (`10m` TTL), `__Host-refresh` httpOnly cookie rotation (`14d` TTL), and Mailpit/SMTP email outbox processing (`send-notifications.job.ts`).
- **Why & How:**
  - **Enumeration resistance:** `register` and `forgot-password` return `202` with generic messages regardless of account existence; failed logins behave uniformly.
  - **Account lockout & reuse defence:** 5 failed logins lock the account for 15 minutes (`Clock`-driven); presenting a previously rotated refresh token revokes the entire session family (`SEC-SESS-03`).
  - **Controlled MFA bootstrapping:** Users without MFA get a restricted `amr: ['pwd']` token valid only to enroll TOTP (`/me/mfa/setup`, `/me/mfa/enable`), preventing access to vault/claims until MFA is active.
  - **Step-up MFA:** High-risk mutations require `sessions.mfa_at` within the last 5 minutes (`POST /auth/step-up`).

### Phase 4: Authorisation, Users, Tamper-Evident Audit & Admin

- **What we did:** Added RBAC + ABAC enforcement (`authorize.ts`, `policies.ts`), `/me` and `/me/sessions` management, `/audit` and `/admin/*` user/role/issuer endpoints, and `PostgresAuditLogger` (`audit-logger.ts`).
- **Why & How:**
  - **Hash-chained audit log:** Each audit write acquires a transaction-scoped PostgreSQL advisory lock (`pg_advisory_xact_lock`), reads the previous `row_hash`, and stores `SHA-256(prev_hash + canonical row payload)`. `/api/v1/admin/audit/verify` walks and verifies the full chain, detecting any out-of-band DB tampering.
  - **Admin guardrails:** Admins cannot modify their own status or remove their own last `ADMIN` role; `VERIFIER`/`ADMIN` cannot disable MFA; trusted issuer public keys are validated as SPKI PEMs on registration.

### Phase 5: Cryptography & Encrypted Vault

- **What we did:** Implemented authenticated envelope encryption (`aes-gcm.ts`, `key-wrapper.ts`, `envelope.ts`), `/asset-categories` and `/assets` CRUD + `/reveal`, and encrypted attachment upload/download/delete (`/assets/:id/files/*`), documented in [0002-crypto-and-storage.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/adr/0002-crypto-and-storage.md).
- **Why & How:**
  - **Two-tier key hierarchy (`KEK -> VK -> DEK`):** When MFA is enabled, each user gets a random 32-byte Vault Key (`VK`) wrapped by environment-managed `KEK_V1`. Each asset secret and file gets a unique 32-byte Data Encryption Key (`DEK`) wrapped by the owner's `VK`. KEK rotation (`KeyWrapper.rewrap`) only re-wraps `user_keys` without re-encrypting every vault payload.
  - **Cryptographic binding (AAD):** Every AES-256-GCM operation binds `purpose|ownerId|entityId` into Additional Authenticated Data, blocking ciphertext/DEK swapping across rows or users.
  - **Upload hygiene & IDOR protection:** Files are validated by magic bytes (`file-type`), scanned via the pluggable `Scanner` interface (EICAR-detecting stub in v1), stored under random `<uuid>.bin` keys in `LocalStorageService`, and streamed with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`. Foreign asset IDs always return `404` to hide existence.

### Phase 6: Contacts, Designations & Release Grants

- **What we did:** Built `/contacts`, `/me/designations`, `/assets/:id/grants`, and `/grants/:id`, including self-designation rejection, verified-email matching (`isVerifiedEmailMatch`), owner-scoped `CONTACT_DESIGNATED` email notifications, and `+StepUp` protection on `DELETE /grants/:id`.
- **Why & How:** Separating **who a contact is** (`contacts`) from **what they receive under which trigger** (`asset_grants`) enforces least privilege (`INCAPACITY` grants require bounded `accessDays`) while preventing designated claimants from seeing asset names or secrets beforehand (`GET /me/designations` reveals only designating owner info).

### Phase 7: Claims, Verification Pipeline & Verifier Queue

- **What we did:** Implemented claimant endpoints (`/claims/*`), verifier workflow endpoints (`/verifier/claims/*`), pure domain state machine ([claim-state-machine.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/domain/claim-state-machine.ts)), advisory scoring ([verification-scoring.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/domain/verification-scoring.ts)), `DocumentVerifier` adapters (`verifiers.ts`), and the BullMQ `verify-document` worker ([verify-document.job.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/jobs/verify-document.job.ts)).
- **Why & How:**
  - **Why claim docs use `KEK -> DEK` (`encryptWithKek`):** Asset secrets belong to an owner's `VK`, whereas claim evidence (e.g., death certificate) must be decrypted asynchronously by the BullMQ background worker and by any independent human `VERIFIER` without sharing a claimant's vault key. Using `purpose: 'claim_doc'`, `ownerId: claimId`, `entityId: docId` keeps evidence encrypted at rest with full AAD binding.
  - **Automated checks are strictly advisory:** On submission (`SUBMITTED`), the `verify-document` worker runs `OcrDocumentVerifier` (`tesseract.js`), `QrDocumentVerifier` (`sharp` + `jsqr` + Ed25519/ECDSA-P256 verification against active `TrustedIssuer` SPKI keys), and `SignatureDocumentVerifier`, records `document_verifications`, checks `contentSha256` duplicates across claims, and moves the claim to `UNDER_REVIEW`. Automated checks never auto-approve claims.
  - **Human verifier + Separation of Duties (SoD):** `canActAsClaimVerifier` requires `VERIFIER` role and explicitly rejects anyone holding `ADMIN`, the claim owner, or the claimant's email. Queue listings prioritise `UNDER_REVIEW`; owners viewing `/claims/:id` see status without claimant documents/verification details; `approve` and `reject` require fresh `+StepUp`. Approving snapshots the owner's `waitingPeriodDays` into `waitingPeriodEndsAt` and notifies both owner and claimant; 3 or more rejections against an owner raise a `claim.repeated_rejections_alert` audit entry.

```mermaid
sequenceDiagram
    actor Claimant
    participant API as Express API
    participant DB as PostgreSQL
    participant Queue as BullMQ Worker
    actor Verifier
    actor Owner

    Claimant->>API: POST /claims (DRAFT) + POST /documents (KEK-encrypted)
    Claimant->>API: POST /claims/:id/submit
    API->>DB: Status -> SUBMITTED + outbox notification
    API->>Queue: Enqueue verify-document job
    API-->>Owner: Email: Claim submitted
    Queue->>DB: Decrypt doc, run OCR / QR / Signature checks
    Queue->>DB: Save document_verifications, Status -> UNDER_REVIEW
    Verifier->>API: GET /verifier/claims/:id (SoD enforced)
    Verifier->>API: POST /verifier/claims/:id/approve (+StepUp)
    API->>DB: Record MANUAL PASS, snapshot waitingPeriodEndsAt, Status -> WAITING_PERIOD
    API-->>Owner: Email: Waiting period started (can contest until deadline)
```

### Phase 8: Policy Engine, Releases, Lifecycle Jobs & Legal Evidence

- **What we did:** Added the pure policy engine ([policy-engine.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/domain/policy-engine.ts)), BullMQ repeatable release & expiry jobs + owner MFA presence hook ([release-lifecycle.job.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/jobs/release-lifecycle.job.ts)), PDF evidence-package generator ([pdf-generator.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/lib/evidence/pdf-generator.ts)), owner contest/revoke & `/me/claims-against-me` & `/claims/:id/evidence` endpoints, and the `releases` module ([releases.service.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/modules/releases/releases.service.ts)).
- **Why & How:**
  - **Time-bounded & staged releases (`evaluatePolicyEngine`, `isReleaseAccessible`):** Once a claim passes `waitingPeriodEndsAt`, each matching grant produces a snapshotted release window (`availableFrom = waitingPeriodEndsAt + delayDays`, optional `expiresAt = availableFrom + accessDays`). Release decryption (`/releases/:id/reveal` and `/releases/:id/files/:fileId`) unwraps the owner's `VK` only when `claimStatus === 'RELEASED'` and `isReleaseAccessible(release, now)` holds, under claimant `+StepUp` and `release.accessed` auditing.
  - **Auto-contest & auto-revoke on owner full-MFA login:** Completing `POST /auth/login/mfa` invokes `handleOwnerMfaPresence` inside the login transaction so a living owner signing in immediately freezes `WAITING_PERIOD` claims to `CONTESTED` (alerting admins) and revokes active `INCAPACITY` releases (`REVOKED`), alongside explicit `+StepUp` `POST /claims/:id/contest` and `/revoke` endpoints.
  - **Self-contained evidence PDF (`pdfkit`):** Release, expiry, contest, and revocation events persist an `EvidencePackage` PDF (claim summary, document SHA-256 hashes, verification trail, release windows, and hash-chained audit excerpt) with SHA-256 verification on download (`GET /claims/:id/evidence`).

### Phase 9: Backend Hardening, Daily Maintenance Jobs & Evaluation

- **What we did:** Added `verify-audit-chain` and `cleanup` BullMQ daily jobs ([maintenance.job.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/jobs/maintenance.job.ts)), a comprehensive security hardening regression suite ([sec.hardening.int.test.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/sec.hardening.int.test.ts)), benchmark harness ([benchmark.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/scripts/benchmark.ts)), upgraded `sharp@^0.35.6`, added ADR `0003` ([0003-claims-verification-and-contest.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/adr/0003-claims-verification-and-contest.md)), finalised [threat-model.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/threat-model.md), and published benchmark + coverage results in [evaluation.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/evaluation.md).
- **Why & How:** Reused `AuditService.verifyChain()` for automated daily tamper detection (`SECURITY_ALERT` to admins), automated expired token/session pruning without touching `audit_log`, verified IDOR/JWT algorithm confusion/injection/upload abuse controls, and established reproducible latency and coverage baselines (`domain` 100%, `services` 81.26%) before starting the React frontend.

### Phase 10: Frontend Foundation & Secure App Shell (`apps/web`)

- **What we did:** Built the Vite + React 19 + TypeScript + Tailwind CSS v4 frontend foundation in `apps/web` with Radix/shadcn primitives (`Button`, `Card`, `Badge`, `Input`, `Label`, `AlertBanner`, `Dialog`, `ConfirmDialog`, `StepUpDialog`), centralized TanStack Query `queryKeys` ([query-keys.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/api/query-keys.ts)), typed `apiRequest` client ([client.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/api/client.ts)), `AuthProvider` & `useAuth` ([auth-context.tsx](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/app/auth-context.tsx)), route guards ([guards.tsx](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/app/guards.tsx)), navy sidebar / light canvas `AppShellLayout` + `AuthLayout` ([layouts.tsx](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/app/layouts.tsx)), RHF + `@legacy/shared` `/login` flow ([login-page.tsx](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/features/auth/login-page.tsx)), `ErrorBoundary`, Sonner notifications, idle-timeout hook ([use-idle-timer.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/lib/use-idle-timer.ts)), and Vitest + React Testing Library (`jsdom`) coverage ([phase10.test.tsx](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/phase10.test.tsx)).
- **Why & How:**
  - **Zero browser-storage tokens (`SEC-WEB-01`, `SEC-SESS-03`):** Access tokens stay exclusively in JS module memory in `client.ts`; reloads bootstrap via single-flight `silentRefresh()` (`POST /api/v1/auth/refresh` with `credentials: 'include'` and `X-Requested-With: XMLHttpRequest`), and `STEP_UP_REQUIRED` errors are intentionally excluded from refresh retries so callers can trigger `StepUpDialog`.
  - **Shared contract & CSP hygiene (`SEC-WEB-02`):** Forms validate with `@legacy/shared` schemas, map RFC 9457 `errors` into RHF fields via `applyProblemErrors`, Vite sets `sourcemap: false` with `/api` proxy (`changeOrigin: false` preserving `WEB_ORIGIN`), and [index.html](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/index.html) keeps zero inline scripts or external font CDN requests.

### Phase 11: Frontend Feature Workflows (`apps/web/src/features/*`)

- **What we did:** Implemented all public auth, pre-MFA enrollment, owner, claimant, verifier, and admin workflows behind feature public entrypoints (`features/<name>/index.ts`), global `StepUpProvider` ([step-up-context.tsx](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/app/step-up-context.tsx)), shared widgets (`ClaimTimeline`, `SecretMaskViewer`, `DataTable`, status badges), extended multipart/blob API helpers in [client.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/api/client.ts), browser-safe UTF-8 byte-length validation in [phase5.ts](file:///C:/Users/HP/Desktop/Btech%20Project/packages/shared/src/phase5.ts), and `SEC-WEB-04..06` tests ([phase11.test.tsx](file:///C:/Users/HP/Desktop/Btech%20Project/apps/web/src/phase11.test.tsx)).
- **Why & How:**
  - **Secret handling (`SEC-WEB-04`):** Owner asset reveals and claimant release reveals use `gcTime: 0` mutations, mask values by default inside `SecretMaskViewer`, auto-hide after 30 seconds, and auto-clear clipboard copies via `copyWithAutoClear` after 30 seconds.
  - **Transparent Step-Up UX (`SEC-AUTH-07`):** `StepUpProvider` intercepts `STEP_UP_REQUIRED` errors globally across destructive and decryption flows (reveal, file downloads, grant deletion, password/MFA/policy changes, contest/revoke, verifier approve/reject, admin user/issuer edits), prompts `StepUpDialog` for a fresh TOTP code, and retries cleanly without duplicating dialog plumbing per page.

### Phase 12: End-to-End Verification, Deployment Hardening & Delivery

- **What we did:** Added cross-role Playwright E2E + `@axe-core/playwright` WCAG 2.1 AA test suite covering full Death & Incapacity scenarios ([legacy.e2e.spec.ts](file:///C:/Users/HP/Desktop/Btech%20Project/tests/e2e/legacy.e2e.spec.ts)), production multi-stage non-root Dockerfiles ([api.Dockerfile](file:///C:/Users/HP/Desktop/Btech%20Project/docker/api.Dockerfile), [web.Dockerfile](file:///C:/Users/HP/Desktop/Btech%20Project/docker/web.Dockerfile)), Caddy TLS reverse proxy enforcing §9.7 HSTS/CSP headers ([Caddyfile](file:///C:/Users/HP/Desktop/Btech%20Project/docker/caddy/Caddyfile)), production Compose ([docker-compose.prod.yml](file:///C:/Users/HP/Desktop/Btech%20Project/docker-compose.prod.yml)), verified PostgreSQL backup & restore drill ([backup-restore-drill.ps1](file:///C:/Users/HP/Desktop/Btech%20Project/scripts/backup-restore-drill.ps1)), CI workflow updates ([ci.yml](file:///C:/Users/HP/Desktop/Btech%20Project/.github/workflows/ci.yml)), [README.md](file:///C:/Users/HP/Desktop/Btech%20Project/README.md), [user-guide.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/user-guide.md), [deployment.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/deployment.md), and [demo-script.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/demo-script.md).
- **Why & How:** Running E2E against the compiled Vite bundle (`vite preview`) + real PostgreSQL/Redis caught and fixed three genuine integration issues: optional blank phone inputs in RHF, deferred `accessDays` null-to-0 coercion, MFA recovery-code acknowledgment before session promotion, post-logout redirect leakage across users, and the RFC 6265bis conflict between `__Host-refresh` and `Path=/api/v1/auth` (fixed cleanly to `Path=/`).

---

## 5. Developer Playbook (What Every Developer Must Know)

### 5.1 Local Backing Services (`docker-compose.yml`)

| Service   | Purpose                        | Host Port(s)    | Persistence / Notes                                                |
| --------- | ------------------------------ | --------------- | ------------------------------------------------------------------ |
| `db`      | Development PostgreSQL 16      | `5434` (`5432`) | Named volume `pg_data`; mapped to `5434` to avoid host conflicts.  |
| `db-test` | Integration-test PostgreSQL 16 | `5433` (`5432`) | Ephemeral `tmpfs`; re-run migrate + seed after container restarts. |
| `redis`   | Rate limits, sessions, BullMQ  | `6379`          | Shared by dev server, worker, and integration tests.               |
| `mailpit` | Local SMTP sink + webmail UI   | `1025` / `8025` | Inspect outgoing verification/notification emails at `:8025`.      |

### 5.2 Environment Variables & Least-Privilege Roles (`apps/api/src/config/env.ts`)

Startup fails fast (`parseEnv`) if any variable is missing or malformed:

- `DATABASE_URL` (`app_runtime`): DML-only Postgres role used by the running API and worker. Cannot run DDL or `UPDATE`/`DELETE` on `audit_log`.
- `MIGRATION_DATABASE_URL` (`app_migrator`): Used only by `apps/api/scripts/prisma-migrator.ts` (`db:migrate`, `db:reset`).
- `KEK_CURRENT_VERSION` & `KEK_V1`: Base64-encoded 32-byte (256-bit) Key Encryption Key stored only in environment/secrets manager.
- `JWT_PRIVATE_KEY_PEM` / `JWT_PUBLIC_KEY_PEM`: Ed25519 PKCS8/SPKI PEM pair; `ACCESS_TOKEN_TTL_SEC` bounded `60..600` (`600` = 10 min).
- `STORAGE_DIR` & `MAX_UPLOAD_MB` (`1..100`): Encrypted blob directory (`LocalStorageService`) and upload size ceiling.
- `TRUST_PROXY`: Boolean string (`'true' | 'false'`); `WEB_ORIGIN`: Exact allowed origin for CORS/CSRF checks.

### 5.3 Database Schema Overview (18 Tables)

- **Identity & Auth:** `roles`, `users`, `user_roles`, `user_mfa`, `mfa_recovery_codes`, `sessions`, `refresh_tokens`, `one_time_tokens`
- **Vault:** `user_keys` (wrapped VK), `asset_categories`, `assets`, `asset_secrets`, `asset_files`
- **Contacts & Grants:** `contacts`, `asset_grants`
- **Claims & Verification:** `claims`, `claim_documents`, `trusted_issuers`, `document_verifications`
- **System / Phase 8 Ready:** `notifications` (transactional outbox), `audit_log` (append-only hash chain), `releases` & `evidence_packages` (schema ready for Phase 8)

Dev seed ([seed.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/prisma/seed.ts)) populates roles (`USER`, `VERIFIER`, `ADMIN`), 10 `asset_categories`, and synthetic non-production accounts (`admin@legacy.example`, `verifier@legacy.example`, `owner@legacy.example`). It refuses to run if `NODE_ENV === 'production'`.

### 5.4 Daily Commands & Workflow Rules

```powershell
# Start infrastructure
docker compose up -d

# Run API and BullMQ background worker
npm run dev --workspace=@legacy/api
npm run worker --workspace=@legacy/api

# Migrate and seed DB (set DATABASE_URL / MIGRATION_DATABASE_URL as needed)
npm run db:migrate --workspace=@legacy/api
npm run db:seed --workspace=@legacy/api

# Full verification (ESLint + shared build + typecheck + unit tests)
npm run verify

# Integration tests (requires Postgres on 5433/5434 and Redis on 6379)
npm run test:integration
```

> **Windows PowerShell note:** If PowerShell execution policy blocks `npm.ps1`, use `npm.cmd` and `npx.cmd`.

### 5.5 Code & Security Conventions (Common Pitfalls to Avoid)

- **Rebuild `@legacy/shared` after schema edits:** Running `npm run typecheck` (or `npm run build --workspace=@legacy/shared`) refreshes generated `.d.ts` declarations consumed by `apps/api`.
- **ESM `.js` extensions & `strict` TS:** Imports across TypeScript files must use `.js` suffixes (`NodeNext`). Under `exactOptionalPropertyTypes: true` and `noUncheckedIndexedAccess: true`, omit optional properties with `...(val !== undefined ? { val } : {})` rather than passing `undefined` to Prisma.
- **ESLint security rules:** `no-explicit-any`, `explicit-module-boundary-types` on non-test exports, zero `$queryRawUnsafe`/`$executeRawUnsafe`, and `security/detect-object-injection` (use `Map`, `.at()`, or `switch` instead of dynamic `obj[key]` indexing). Use `tx.$executeRaw` (not `$queryRaw`) for `pg_advisory_xact_lock`.
- **Adding a new API route checklist:**
  1. Add `.strict()` Zod schema(s) in `packages/shared/src/` (no circular imports from `index.ts`).
  2. Call `declareAccess(...)` or `requireRole(...)` on the route (`sec.authz.int.test.ts` fails if any route omits it).
  3. If accepting multipart uploads on a new path, update `requireJsonContentType` allow-list in [require-json.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/middleware/require-json.ts).
  4. Register the endpoint in [openapi.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/openapi/openapi.ts), [docs/api.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/api.md), and the `sec.authz.int.test.ts` authorisation matrix.
- **Audit & FK invariants in tests:** `app_runtime` cannot `DELETE` from `audit_log`, and `claims` / `releases` restrict deleting contacts or grants (`ON DELETE RESTRICT`). Clean up test rows in FK order (`documentVerification` -> `claimDocument` -> `claim` -> `contact`/`user`) and avoid calling `auditLog.deleteMany`. Isolate high-volume rate-limit tests via `rateLimitPrefix` in `createContainer`.
- **Git hooks:** Husky runs `lint-staged` (`eslint --fix`, `prettier --write`) and `commitlint` (`@commitlint/config-conventional`, commit body line length <= 100 chars).

---

## 6. Honest Scope & What Comes Next

### 5.1 Local Backing Services (`docker-compose.yml`)

| Service   | Purpose                        | Host Port(s)    | Persistence / Notes                                                |
| --------- | ------------------------------ | --------------- | ------------------------------------------------------------------ |
| `db`      | Development PostgreSQL 16      | `5434` (`5432`) | Named volume `pg_data`; mapped to `5434` to avoid host conflicts.  |
| `db-test` | Integration-test PostgreSQL 16 | `5433` (`5432`) | Ephemeral `tmpfs`; re-run migrate + seed after container restarts. |
| `redis`   | Rate limits, sessions, BullMQ  | `6379`          | Shared by dev server, worker, and integration tests.               |
| `mailpit` | Local SMTP sink + webmail UI   | `1025` / `8025` | Inspect outgoing verification/notification emails at `:8025`.      |

### 5.2 Environment Variables & Least-Privilege Roles (`apps/api/src/config/env.ts`)

Startup fails fast (`parseEnv`) if any variable is missing or malformed:

- `DATABASE_URL` (`app_runtime`): DML-only Postgres role used by the running API and worker. Cannot run DDL or `UPDATE`/`DELETE` on `audit_log`.
- `MIGRATION_DATABASE_URL` (`app_migrator`): Used only by `apps/api/scripts/prisma-migrator.ts` (`db:migrate`, `db:reset`).
- `KEK_CURRENT_VERSION` & `KEK_V1`: Base64-encoded 32-byte (256-bit) Key Encryption Key stored only in environment/secrets manager.
- `JWT_PRIVATE_KEY_PEM` / `JWT_PUBLIC_KEY_PEM`: Ed25519 PKCS8/SPKI PEM pair; `ACCESS_TOKEN_TTL_SEC` bounded `60..600` (`600` = 10 min).
- `STORAGE_DIR` & `MAX_UPLOAD_MB` (`1..100`): Encrypted blob directory (`LocalStorageService`) and upload size ceiling.
- `TRUST_PROXY`: Boolean string (`'true' | 'false'`); `WEB_ORIGIN`: Exact allowed origin for CORS/CSRF checks.

### 5.3 Database Schema Overview (18 Tables)

- **Identity & Auth:** `roles`, `users`, `user_roles`, `user_mfa`, `mfa_recovery_codes`, `sessions`, `refresh_tokens`, `one_time_tokens`
- **Vault:** `user_keys` (wrapped VK), `asset_categories`, `assets`, `asset_secrets`, `asset_files`
- **Contacts & Grants:** `contacts`, `asset_grants`
- **Claims & Verification:** `claims`, `claim_documents`, `trusted_issuers`, `document_verifications`
- **System / Phase 8 Ready:** `notifications` (transactional outbox), `audit_log` (append-only hash chain), `releases` & `evidence_packages` (schema ready for Phase 8)

Dev seed ([seed.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/prisma/seed.ts)) populates roles (`USER`, `VERIFIER`, `ADMIN`), 10 `asset_categories`, and synthetic non-production accounts (`admin@legacy.example`, `verifier@legacy.example`, `owner@legacy.example`). It refuses to run if `NODE_ENV === 'production'`.

### 5.4 Daily Commands & Workflow Rules

```powershell
# Start infrastructure
docker compose up -d

# Run API and BullMQ background worker
npm run dev --workspace=@legacy/api
npm run worker --workspace=@legacy/api

# Migrate and seed DB (set DATABASE_URL / MIGRATION_DATABASE_URL as needed)
npm run db:migrate --workspace=@legacy/api
npm run db:seed --workspace=@legacy/api

# Full verification (ESLint + shared build + typecheck + unit tests)
npm run verify

# Integration tests (requires Postgres on 5433/5434 and Redis on 6379)
npm run test:integration
```

> **Windows PowerShell note:** If PowerShell execution policy blocks `npm.ps1`, use `npm.cmd` and `npx.cmd`.

### 5.5 Code & Security Conventions (Common Pitfalls to Avoid)

- **Rebuild `@legacy/shared` after schema edits:** Running `npm run typecheck` (or `npm run build --workspace=@legacy/shared`) refreshes generated `.d.ts` declarations consumed by `apps/api`.
- **ESM `.js` extensions & `strict` TS:** Imports across TypeScript files must use `.js` suffixes (`NodeNext`). Under `exactOptionalPropertyTypes: true` and `noUncheckedIndexedAccess: true`, omit optional properties with `...(val !== undefined ? { val } : {})` rather than passing `undefined` to Prisma.
- **ESLint security rules:** `no-explicit-any`, `explicit-module-boundary-types` on non-test exports, zero `$queryRawUnsafe`/`$executeRawUnsafe`, and `security/detect-object-injection` (use `Map`, `.at()`, or `switch` instead of dynamic `obj[key]` indexing). Use `tx.$executeRaw` (not `$queryRaw`) for `pg_advisory_xact_lock`.
- **Adding a new API route checklist:**
  1. Add `.strict()` Zod schema(s) in `packages/shared/src/` (no circular imports from `index.ts`).
  2. Call `declareAccess(...)` or `requireRole(...)` on the route (`sec.authz.int.test.ts` fails if any route omits it).
  3. If accepting multipart uploads on a new path, update `requireJsonContentType` allow-list in [require-json.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/middleware/require-json.ts).
  4. Register the endpoint in [openapi.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/src/openapi/openapi.ts), [docs/api.md](file:///C:/Users/HP/Desktop/Btech%20Project/docs/api.md), and the `sec.authz.int.test.ts` authorisation matrix.
- **Audit & FK invariants in tests:** `app_runtime` cannot `DELETE` from `audit_log`, and `claims` / `releases` restrict deleting contacts or grants (`ON DELETE RESTRICT`). Clean up test rows in FK order (`documentVerification` -> `claimDocument` -> `claim` -> `contact`/`user`) and avoid calling `auditLog.deleteMany`. Isolate high-volume rate-limit tests via `rateLimitPrefix` in `createContainer`.
- **Git hooks:** Husky runs `lint-staged` (`eslint --fix`, `prettier --write`) and `commitlint` (`@commitlint/config-conventional`, commit body line length <= 100 chars).

---

## 6. Honest Scope & Limitations (v1.0)

- **Current intentional v1 trade-offs:** Server-assisted envelope encryption (`KEK` in server environment), local filesystem storage behind `StorageService`, and an EICAR-capable stub behind `Scanner` are abstracted behind clean interfaces so KMS/S3/ClamAV adapters can replace them without changing domain logic. Certificate checks verify structure, OCR consistency, QR format, and Ed25519/ECDSA signatures against a simulated admin-managed registry plus mandatory human review, rather than external civil government APIs.
- **v1.0 Delivery Status:** All 12 planned phases (0–12) are implemented, verified (`verify`, `test:integration`, `test:e2e`, `backup-restore-drill`), and tagged `v1.0`. Stretch items deferred post-v1 per YAGNI include PostgreSQL RLS (`SEC-AUTHZ-07`), Shamir-split VK, ClamAV container integration, and external OWASP ZAP/Trivy runtime pipeline execution.
