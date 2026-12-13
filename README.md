# Secure Digital Legacy Management Platform

A full-stack, security-first digital legacy platform where account **owners** store envelope-encrypted digital asset records and attachments, designate **beneficiaries** (death trigger) and **guardians** (time-boxed incapacity trigger), and enforce multi-stage verification, mandatory waiting periods, owner contest/revocation, tamper-evident hash-chained auditing, and signed legal evidence packages.

> Built as a B.Tech Major Project (Dept. of Computer Engineering, PCCOE Pune, AY 2026–27).

---

## Clean-Machine Quickstart (Local Development)

### Prerequisites

- **Node.js** `>= 22.0.0` (with npm)
- **Docker** & **Docker Compose** (PostgreSQL 16, Redis 7, Mailpit)

### 1. Clone, Install, and Start Backing Services

```bash
npm ci
docker compose up -d
```

This starts:

- Development PostgreSQL (`db`) on `localhost:5434` (`legacy_dev`)
- Integration-test PostgreSQL (`db-test`) on `localhost:5433` (`legacy_test`)
- Redis (`redis`) on `localhost:6379`
- Mailpit (`mailpit`) SMTP on `localhost:1025` & webmail UI at `http://localhost:8025`

### 2. Configure Environment (`.env`)

Copy `.env.example` to `.env` and populate dev Ed25519 keys + a 32-byte base64 KEK:

```bash
cp .env.example .env
```

Generate a dev Ed25519 JWT keypair & KEK in Node:

```bash
node -e "
const { generateKeyPairSync, randomBytes } = require('node:crypto');
const kp = generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
console.log('JWT_PRIVATE_KEY_PEM=\"' + kp.privateKey.replace(/\n/g, '\\n') + '\"');
console.log('JWT_PUBLIC_KEY_PEM=\"' + kp.publicKey.replace(/\n/g, '\\n') + '\"');
console.log('KEK_V1=' + randomBytes(32).toString('base64'));
"
```

### 3. Migrate and Seed Databases

```bash
npm run db:migrate
npm run db:seed
```

> `db:seed` prints generated dev passwords for `admin@legacy.example`, `verifier@legacy.example`, and `owner@legacy.example`. Never reuse dev seeds or keys in production.

### 4. Run API, Background Worker, and Web App

Open three terminals:

```bash
# Terminal 1: API Server (http://localhost:3000)
npm run dev

# Terminal 2: BullMQ Worker (verify-document, waiting-period, expire-releases, notifications, cleanup)
npm run worker --workspace=@legacy/api

# Terminal 3: React Frontend (http://localhost:5173)
npm run dev:web
```

### 5. Run Verification Suites

```bash
npm run format:check
npm run verify           # ESLint + TypeScript across workspaces + Vitest unit & web suites
npm run test:integration # Supertest + Postgres 5433 + Redis 6379 integration & SEC-* suites
npm run build            # Production builds for @legacy/shared, @legacy/api, and @legacy/web
npm run test:e2e         # Playwright E2E Death & Incapacity scenarios + axe-core WCAG checks
```

---

## Repository Structure

```text
apps/
  api/        # Express 5 modular monolith, Prisma schema/migrations, crypto, BullMQ worker
  web/        # React 19 + Vite + TypeScript + Tailwind v4 + TanStack Query + RHF SPA
packages/
  shared/     # Single-source-of-truth Zod DTOs, enums, error codes, OpenAPI schemas
docker/       # Non-root multi-stage Dockerfiles, nginx config, Caddy TLS/CSP proxy, Postgres roles
scripts/      # PostgreSQL backup & restore drill scripts (.sh and .ps1) + benchmarks
tests/e2e/    # Playwright E2E + axe-core WCAG 2.1 AA cross-role tests
docs/         # architecture.md, api.md, threat-model.md, evaluation.md, deployment.md, user-guide.md, demo-script.md, PROGRESS.md, adr/
```

---

## Security Controls Summary

- **Auth & Sessions:** Argon2id password hashing + NIST SP 800-63B / `zxcvbn` policy (`SEC-AUTH-01..02`), mandatory TOTP MFA with 10 hashed single-use recovery codes (`SEC-AUTH-03`), Ed25519 JWT access tokens held strictly in JS memory (`SEC-SESS-01`, `SEC-WEB-01`), single-use rotating `__Host-refresh` (`HttpOnly; Secure; SameSite=Strict; Path=/`) cookie with theft detection (`SEC-SESS-02`), CSRF header + exact-origin guard (`SEC-SESS-03`), 5-minute TOTP step-up enforcement (`SEC-AUTH-07`), and 15-minute idle auto-logout (`SEC-WEB-03`).
- **Cryptography & Storage:** Envelope encryption (`KEK -> VK -> DEK`) with AES-256-GCM and bound AAD (`purpose|ownerId|entityId`) (`SEC-CRYPTO-01..06`), magic-byte verified encrypted attachments (`SEC-FILE-01..04`), auto-mask/30s clipboard clear in UI (`SEC-WEB-04`).
- **Domain Governance & Audit:** RBAC + ABAC separation of duties (`verifier != claimant != owner`), mandatory waiting period with owner contest & automatic living-owner MFA freeze (`SEC-AUTHZ-04`), append-only PostgreSQL trigger + SHA-256 hash-chained `audit_log` + PDF legal evidence package (`SEC-LOG-02`).

---

## Honest Limitations (Spec §1.6)

1. **Simulated Registry Verification:** No public government API exists to verify certificate authenticity externally. Document verification validates structure, OCR name consistency, embedded QR payload integrity, and issuer cryptographic signature against an **admin-managed simulated trusted-issuer registry**, combined with **mandatory human verifier review**. It does not legally establish truth.
2. **Server-Assisted Envelope Encryption (v1):** The platform KEK lives in server environment/secret storage (`SEC-CRYPTO-03`). A database-only or disk-blob leak yields ciphertext only; however, a simultaneous server runtime + KEK compromise could expose wrapped vault keys.
3. **Academic Software Notice:** This software is an engineering prototype and does not constitute legal advice, probate, or a legally binding will. Legal and regulatory compliance (including DPDP Act 2023 alignment) must be validated against primary legal sources before production adoption.
4. **Ops Stubs:** Malware scanning uses `StubMalwareScanner` (EICAR-capable test implementation behind `Scanner`); local disk storage sits behind `StorageService`. Both interfaces support drop-in ClamAV and KMS/S3 adapters without changing business logic.
