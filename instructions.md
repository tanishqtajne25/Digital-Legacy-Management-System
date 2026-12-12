# Secure Digital Legacy Management Platform — Project Instructions

> **Audience:** Claude Code (AI pair-programmer) and the project team.
> **Project:** B.Tech major project, Dept. of Computer Engineering, PCCOE Pune, AY 2026-27.
> **Team:** Tanishq Tajne, Ujwal Wagh, Pradnya Wakode, Shreeya Patil. **Guide:** Mrs. Dhanashree Patil.
> **Status of this file:** the specification. Progress is tracked separately in `docs/PROGRESS.md`.

---

## 0. How to use this file

**For Claude Code**

1. At the start of every session read **Sections 1–3** (always binding), then the section(s) for the current phase.
2. The **phase plan (Section 11)** is the source of truth for *what to build next*. Never build ahead of the current phase.
3. Security requirements in **Section 9** have IDs (e.g. `SEC-AUTH-03`). Reference them in commits and tests.
4. If this file is ambiguous or conflicts with itself, **stop and ask**. Do not guess on security, cryptography, schema or legal behaviour.

**For the humans**

- Claude Code auto-loads `CLAUDE.md`, not `instructions.md`. In Phase 0 a short `CLAUDE.md` is created that points here (template below). Skill bodies load only when used, so long procedures live in skills (Section 5), not in `CLAUDE.md`.
- Drive the build one phase at a time. Example prompt:
  > *"Read instructions.md sections 1–3 and Phase 3. Enter plan mode, show me the plan, then implement. Run `npm run verify` before you finish and update docs/PROGRESS.md."*
- After each phase, review the diff yourself before saying "go" for the next. You are accountable for this project in the viva, not the AI.

**`CLAUDE.md` template (create in Phase 0, keep under ~40 lines)**

```md
# Project rules (always apply)
Full spec: @instructions.md  (read Sections 1-3 every session; read the current phase before coding)
- One phase at a time. Never build ahead (YAGNI). State is in docs/PROGRESS.md.
- Follow SOLID, DRY, KISS, YAGNI (Section 3). Security > KISS when they conflict.
- Run `npm run verify` before every commit. Conventional commits. No secrets in git.
- Never invent cryptography. Use only apps/api/src/lib/crypto. Never log secrets.
- Synthetic data only. Never real personal data or real credentials.
- Ask before: schema changes, crypto/auth changes, new dependencies, deviating from the spec.
- Use the skills in .claude/skills/ (add-api-endpoint, db-migration, crypto-usage, ...).
```

---

## 1. Project overview

### 1.1 Problem

People now own many digital assets: bank and investment accounts, cloud storage, email and social accounts, subscriptions, crypto wallets, insurance and property records, personal photos. Inheritance processes were designed for physical assets. After death or long-term incapacity, families often cannot find, verify or lawfully access these assets, and existing tools rely on inactivity timers, manual executors or complex blockchain setups, with weak document verification, no support for temporary incapacity, and no court-usable evidence trail.

### 1.2 Solution

A web platform where an **owner** stores encrypted digital-asset records, names **contacts** (beneficiaries and guardians) and defines **release policies**. After a **claim** supported by official documents is verified by a human **verifier** and survives a mandatory **waiting period** in which the owner can contest it, a **policy engine** releases the designated assets to the right contacts: staged, conditional and audited. For incapacity, access is **time-boxed and automatically revoked**. Every critical action is written to a **tamper-evident audit log**, and a **legal evidence package** (PDF) is generated for each completed claim.

### 1.3 Actors

| Actor | Kind | Description |
|---|---|---|
| **Owner** | contextual | A user managing their own vault. Not a global role: any `USER` is an owner of their own data. |
| **Contact** | relationship | A person an owner designates. Has a `relationship_kind`. Used as **beneficiary** (death) and/or **guardian** (incapacity) via `asset_grants.trigger`. Matched to a registered user by **verified email**. |
| **Claimant** | contextual | A registered user whose verified email matches an owner's contact entry, who files a claim. |
| **Verifier** | global role | Reviews claim documents and approves or rejects. Cannot be the claimant or owner of the same claim. |
| **Admin** | global role | Manages users, trusted issuers, audit. Cannot approve claims. |

Global roles are only `USER`, `VERIFIER`, `ADMIN`. "Beneficiary" and "guardian" are **relationships** (ABAC), never global roles.

### 1.4 In scope (MVP)

Registration and login with mandatory TOTP MFA · encrypted asset vault with file attachments · contacts and per-asset release grants (trigger, delay, access duration) · claim lifecycle for **death** and **incapacity** · document verification (OCR + signed-QR/signature against a trusted-issuer registry + manual verifier review) · waiting period with owner notification and contest · policy engine and release · automatic expiry and revocation for incapacity · hash-chained audit log · evidence-package PDF · email notifications · React web app for all roles.

### 1.5 Non-goals (do not build; see YAGNI list in 3.4)

Legally determining inheritance rights or replacing wills, probate or court orders · integrating with banks or government systems · real-time financial or market transactions · storing real credentials for production use · mobile apps · blockchain.

### 1.6 Honest limitations (must also appear in the report and docs)

- No public API can confirm a death certificate is genuine. The platform verifies **format, consistency and issuer signature** against a **simulated trusted-issuer registry**, plus **human review**. It does not prove truth.
- v1 uses **server-assisted decryption** (Section 6.1). A database-only breach exposes only ciphertext; a combined server + master-key breach exposes everything.
- This is an academic project, not legal advice. Indian-law alignment (e.g. the DPDP Act 2023) must be **checked against primary sources** by the team before being claimed in the report.

### 1.7 Glossary

**DEK** data-encryption key (per asset or file) · **VK** vault key (per user) · **KEK** key-encryption key (platform master key) · **AAD** additional authenticated data · **Grant** an owner's rule "contact C may receive asset A on trigger T after D days for N days" · **Release** a concrete, time-bounded access right created when a claim completes.

---

## 2. Working agreement for Claude Code

1. **One phase at a time**, in order. Do not start phase N+1 until phase N meets its Definition of Done (DoD) and the user says go.
2. **Plan first** for anything touching the DB schema, crypto, auth or authorisation: show the plan, wait for approval. Elsewhere proceed, but summarise the plan in one paragraph first.
3. **Verify loop:** `npm run verify` (lint + typecheck + test) must pass before every commit. Fix failures; never skip, delete or weaken tests, lint rules or security checks to get green.
4. **Small, conventional commits** (`feat(auth): ...`, `fix(vault): ...`, `test(...)`, `docs(...)`, `chore(...)`). One logical change per commit.
5. **Never:** invent or hand-roll cryptography · log or return secrets · commit `.env`, keys or real data · use `--no-verify` or `git push --force` · run destructive DB commands outside the local dev/test databases · add `any`, `// @ts-ignore` or `eslint-disable` without a one-line justification comment.
6. **Dependencies:** prefer the standard library and the stack in Section 4. Adding a package needs a one-line justification in the commit message. Check it is maintained and has no open critical advisories.
7. **Tests with the code.** A bug fix starts with a failing test that reproduces it.
8. **YAGNI discipline:** if a feature is not required by the current phase, write it down in `docs/PROGRESS.md` under "Deferred ideas" instead of building it.
9. **Record decisions** as short ADRs in `docs/adr/NNNN-title.md` (context, decision, consequences).
10. **End every task** with a short report: what changed, how to verify it manually, what was deferred, and any spec deviation.
11. **Ask, do not assume,** when: the spec is ambiguous, two requirements conflict, a security control seems to block progress, or a legal claim is involved.

---

## 3. Engineering principles

When principles conflict, the order is: **Security and correctness > KISS > DRY > YAGNI > other style.** Security controls are never "over-engineering".

### 3.1 SOLID: how it applies here

| Principle | Rule in this codebase | Red flag |
|---|---|---|
| **S**ingle Responsibility | Strict layers: *route* (wiring) → *controller* (HTTP in/out only) → *service* (business rules) → *repository* (DB access only). One module = one feature. The policy engine, state machine and crypto module are separate, pure, independently testable units. | A controller that queries the DB. A service that builds HTTP responses. A function that both validates and persists and notifies. |
| **O**pen/Closed | Extend by **adding** an implementation, not editing a switch: new `DocumentVerifier` strategies (OCR, QR, Signature), new `StorageService` backends, new notification templates, new asset categories (a DB row, not code). | `if (type === 'X') ... else if (type === 'Y')` growing in a service. |
| **L**iskov Substitution | Every implementation of an interface (`StorageService`, `KeyWrapper`, `MailSender`, `DocumentVerifier`) must honour the same contract. Each interface has a shared **contract test suite** that every implementation (and every test fake) runs. | A fake that behaves differently from the real thing; an implementation that throws where the interface promises a result. |
| **I**nterface Segregation | Small, role-specific interfaces: `MailSender.send()`, `Clock.now()`, `AuditLogger.record()`. No `IUtilityService`. | A class forced to implement methods it does not use. |
| **D**ependency Inversion | Services depend on **interfaces** injected through constructors, wired in one **composition root** (`container.ts`). Domain logic never imports Express, Prisma or Node `fs`. No `new PrismaClient()` outside the container. | `import { prisma }` inside a service; `Date.now()` in business logic (inject `Clock`). |

### 3.2 DRY

- **Single sources of truth:** request/response **Zod schemas live once** in `packages/shared` and are used by the API (validation), the web app (forms) and OpenAPI generation. Enums are defined once in the Prisma schema and re-exported. Error mapping, authorisation policies and audit recording each have **one** module.
- **Rule of three:** tolerate duplication twice; abstract on the third occurrence. A wrong abstraction costs more than duplication.
- Do not DRY across **security boundaries** if it couples unrelated concerns (e.g. do not share a single "token" helper between password-reset tokens and JWTs).

### 3.3 KISS

- A **modular monolith**: one API process, one worker process, one database. No microservices, CQRS, event sourcing or message-broker topologies.
- Manual dependency injection (no DI framework). Polling/repeatable jobs (BullMQ) instead of event buses.
- Local-disk encrypted file storage behind a `StorageService` interface; swap to S3-compatible later only if needed.
- Limits (soft): functions ≤ 40 lines, files ≤ 300 lines, cyclomatic complexity ≤ 10, ≤ 4 parameters (use an options object beyond that). Early returns over nesting.
- Prefer explicit code over clever code. Comments explain **why**, not what.

### 3.4 YAGNI: explicitly deferred (do not build unless a phase says so)

Multi-tenancy/organisations · social login/SSO · SMS or push notifications · blockchain or smart contracts · mobile app · i18n · in-app chat · payments · WebSockets/real-time · soft-delete everywhere · caching layers · admin analytics dashboards · plugin systems · GraphQL · generic "workflow engine" · client-side key management · Shamir secret sharing (stretch goal in Phase 9 only).

---

## 4. Tech stack and repository layout

### 4.1 Stack (pin exact versions in `package.json`; use the current LTS/stable at build time)

| Layer | Choice |
|---|---|
| Runtime / language | Node.js (current LTS), **TypeScript with `strict: true`**, ESM |
| API | Express 5, Zod, `helmet`, `cors`, `pino` + `pino-http` |
| ORM / DB | **PostgreSQL 16+**, Prisma (schema + migrations; raw SQL migrations for triggers/constraints Prisma cannot express) |
| Auth | `argon2` (Argon2id), `jose` (JWT, asymmetric), `otplib` (TOTP), `zxcvbn` (password strength) |
| Jobs / rate limit | Redis, BullMQ (repeatable jobs), `rate-limiter-flexible` |
| Files / verification | `multer` (memory storage + hard size limits), `file-type` (magic bytes), `tesseract.js` (OCR), `jsqr` + `sharp` (QR), Node `crypto` (AES-256-GCM, Ed25519/ECDSA verify), `pdfkit` (evidence PDF) |
| Mail | `nodemailer`; **Mailpit/Mailhog** in dev |
| Frontend | React 18+, Vite, TypeScript, React Router, TanStack Query, React Hook Form + `@hookform/resolvers/zod`, Tailwind CSS, Radix UI primitives/shadcn-ui |
| Testing | Vitest, Supertest, React Testing Library, Playwright, `fast-check` (property tests), `axe-core` (a11y) |
| Tooling | ESLint (`typescript-eslint`, `eslint-plugin-security`), Prettier, Husky + lint-staged, commitlint, `gitleaks`, Docker + Docker Compose, GitHub Actions |

### 4.2 Repository layout (npm workspaces monorepo)

```
.
├── CLAUDE.md                      # short pointer file (template in §0)
├── instructions.md                # this file
├── .claude/
│   └── skills/<skill-name>/SKILL.md   # see Section 5
├── apps/
│   ├── api/                       # Express API + worker entrypoints
│   │   ├── prisma/                # schema.prisma, migrations/, seed.ts
│   │   └── src/
│   │       ├── app.ts  server.ts  worker.ts  container.ts
│   │       ├── config/            # Zod-validated env
│   │       ├── lib/               # crypto/, storage/, mail/, clock, logger, errors, hash-chain
│   │       ├── middleware/        # authenticate, authorize, validate, rateLimit, errorHandler, requestId
│   │       ├── authz/             # RBAC + ABAC policy functions (single module)
│   │       ├── domain/            # PURE logic: claim-state-machine, policy-engine, verification-scoring
│   │       ├── modules/<feature>/ # auth, users, mfa, assets, files, contacts, grants, claims, verification, releases, evidence, audit, admin, notifications
│   │       │   └── {routes,controller,service,repository,*.test}.ts
│   │       └── jobs/              # waiting-period, expire-releases, send-notifications, verify-document, verify-audit-chain
│   └── web/                       # React app (see Section 12)
├── packages/
│   └── shared/                    # Zod schemas, DTO types, enums, error codes (used by api + web)
├── docs/
│   ├── PROGRESS.md  threat-model.md  api.md
│   └── adr/
├── docker-compose.yml             # db, db-test, redis, mailpit
└── .github/workflows/ci.yml
```

### 4.3 Standard npm scripts (root)

`dev` · `build` · `lint` · `typecheck` · `test` · `test:integration` · `test:e2e` · `db:migrate` · `db:seed` · `db:reset` (dev/test only) · **`verify`** (= lint + typecheck + test; must be fast and green before every commit).

---

## 5. Skills for Claude Code

Claude Code project skills live in **`.claude/skills/<skill-name>/SKILL.md`**. Each file has YAML frontmatter (`name`, `description`) followed by markdown instructions. The `description` is what lets Claude decide when to load a skill automatically; the body loads only when the skill is used, so long checklists cost nothing until needed. They can also be invoked manually as `/skill-name`.

**Phase 0 task:** create the files below. For each, use the `name` and `description` as given for the frontmatter and the steps as the body (expand with project-specific examples as the code base grows).

### 5.1 `add-api-endpoint`
**description:** Use whenever adding or changing an HTTP endpoint in apps/api. Enforces the route→controller→service→repository layering, validation, authorisation, audit and tests.
1. Define request/response **Zod schemas in `packages/shared`** first (DRY). Register them for OpenAPI.
2. Add the route with middleware in this order: `rateLimit` → `authenticate` → `requireRole/…` → `requireMfa/stepUp` (if listed in §8) → `validate`.
3. Controller: parse validated input, call one service method, return DTO. No business logic, no DB access.
4. Service: business rules **and object-level authorisation** via `authz/` policy functions (never trust an ID from the client). Non-owned resource → respond **404**, not 403 (`SEC-AUTHZ-03`).
5. Repository: Prisma queries only. Select explicit fields; never return password hashes, secrets or wrapped keys.
6. Emit an audit event for every state change and every sensitive read (see `audit-logging`).
7. Tests: happy path · validation failure (422) · unauthenticated (401) · other user's resource (404) · wrong role (403) · rate limit (429) where applicable.
8. Update `docs/api.md`/OpenAPI. Run `npm run verify`.

### 5.2 `db-migration`
**description:** Use for any schema change: Prisma models, migrations, constraints, triggers, indexes, seeds. Enforces 3NF and safe migrations.
1. Check the change against §7: every non-key attribute depends on **the key, the whole key, and nothing but the key**. Derived data is **not** stored unless it is a documented snapshot.
2. Edit `schema.prisma`; generate a migration; for triggers, partial indexes, CHECKs, enum tweaks and DB roles add **hand-written SQL** in the same migration folder.
3. Never edit an applied migration; add a new one. Include a comment describing rollback steps.
4. Name things: tables plural snake_case; FKs `<entity>_id`; index `idx_<table>_<cols>`; every FK is indexed; set explicit `ON DELETE` behaviour.
5. Seeds contain **synthetic** data only and are idempotent.
6. Add/adjust DB-level tests for each new constraint or trigger. Update §7 if the design changed (and write an ADR).

### 5.3 `crypto-usage`
**description:** Use whenever code encrypts, decrypts, wraps keys, hashes secrets, or generates tokens. Prevents misuse of cryptography.
1. All crypto goes through `apps/api/src/lib/crypto`. **No direct `crypto.createCipheriv` anywhere else.**
2. Payloads: AES-256-GCM, fresh random 96-bit nonce per encryption (`randomBytes`), binary layout `[version][nonce][ciphertext][tag]`, **AAD** binds ciphertext to its context (`purpose|ownerId|entityId`).
3. Key hierarchy: KEK → VK (per user) → DEK (per asset/file). Never reuse a DEK across rows. Never store an unwrapped key.
4. Passwords: Argon2id only. Tokens: 256-bit random, store **SHA-256 hash** only. Comparisons: `timingSafeEqual`.
5. Never log keys, plaintext or ciphertext. Overwrite key buffers after use where practical.
6. Every change needs: round-trip test, tamper test (flip a bit → must fail), wrong-AAD test, wrong-key test.

### 5.4 `secure-coding-review`
**description:** Run before finishing any task or phase. A security checklist against the diff, mapped to OWASP Top 10 and Section 9.
Check the diff for: broken object-level authorisation (IDOR) · missing `authenticate`/role guard · unvalidated input or unknown fields accepted · string-built SQL · secrets or PII in logs/errors · weak/missing rate limits on auth or claim endpoints · missing audit event · unbounded queries (no pagination/limits) · unsafe file handling · new dependency without justification · cookies/CORS/headers regressions · error responses leaking internals · timing leaks on secret comparison. Report findings by `SEC-*` ID; fix before committing.

### 5.5 `write-tests`
**description:** Use when writing or reviewing tests for api or web code.
- Pyramid: many unit tests (pure `domain/`, `lib/crypto`, authz policies) → integration tests (Supertest + test Postgres) → few Playwright e2e.
- Arrange-Act-Assert; one behaviour per test; names describe behaviour (`rejects approval when verifier is the claimant`).
- Inject `Clock`; no `sleep`; no network; factories create **synthetic** data.
- Policy engine and state machine also get **property-based tests** (`fast-check`).
- Security regression tests live in `sec.*.test.ts` and reference the `SEC-*` ID.

### 5.6 `audit-logging`
**description:** Use when a change creates, updates, deletes, reveals, approves, releases or revokes anything.
- Record through `AuditLogger.record()` **inside the same DB transaction** as the change (all-or-nothing).
- Action names `entity.verb` in lowercase, e.g. `auth.login.success`, `auth.login.failure`, `mfa.enabled`, `asset.created`, `asset.secret.revealed`, `claim.submitted`, `claim.approved`, `claim.contested`, `release.created`, `release.revoked`, `release.accessed`, `admin.role.granted`.
- Metadata is an **allow-list** of non-sensitive fields (IDs, status transitions, reasons). Never secrets, tokens, document contents or full PII.
- Include `actor_user_id`, `ip`, `user_agent`, `entity_type`, `entity_id`. The chain hash is computed by the logger, never by callers.

### 5.7 `claim-lifecycle`
**description:** Use for any change to claim statuses, transitions, verification, waiting period, policy engine, releases, expiry or revocation.
1. The transition table in §6.2 is the **only** definition of legal transitions; implement it as data in `domain/claim-state-machine.ts` and test every legal and illegal edge.
2. Any new transition needs: actor rule, side effects (notifications, audit, jobs), and tests.
3. Separation of duties must hold (verifier ≠ claimant ≠ owner; admin cannot approve).
4. `domain/policy-engine.ts` stays **pure** (inputs in, release drafts out). Property-test it.
5. Update §6 and the threat model if behaviour changes.

### 5.8 `react-feature`
**description:** Use when building or changing a page or component in apps/web.
1. Route + role guard (UX only; the server enforces).
2. Server state via TanStack Query hooks in the feature folder; **no tokens or secrets in localStorage/sessionStorage**.
3. Forms: React Hook Form + the **shared Zod schema**; show field errors from `problem+json`.
4. Every screen handles loading, empty, error and success states.
5. Accessibility: labels, keyboard navigation, focus management, contrast, `aria-live` for async results.
6. Sensitive data: masked by default, timed re-hide, `gcTime: 0` for secret queries, never logged.
7. Tests: component test for logic-heavy parts; Playwright for key flows.

### 5.9 `phase-review`
**description:** Use at the end of every phase to verify the Definition of Done and hand off cleanly.
1. Walk the phase's DoD checklist (Section 11) item by item, with evidence (test names, commands).
2. Run `npm run verify` and the `secure-coding-review` skill on the phase diff.
3. Check SOLID/DRY/KISS/YAGNI: layering respected, no duplicated schemas, nothing built ahead.
4. Update `docs/PROGRESS.md` (done, deviations, deferred ideas, next phase).
5. Write or update ADRs; update threat model if new attack surface appeared.
6. Produce a handoff summary for the human.

*Optional extras:* a Claude Code subagent dedicated to security review and a hook that runs Prettier/ESLint after edits. Check the current Claude Code docs for their file formats before adding them.

---

## 6. Domain model and business rules

### 6.1 Key custody and encryption design (v1: server-assisted envelope encryption)

```
KEK  (platform master key; from env/secret manager; versioned; NEVER in the DB)
 └─ wraps → VK   (32-byte random vault key, one per user; stored wrapped in user_keys)
     └─ wraps → DEK (32-byte random key, one per asset secret / file; stored wrapped next to the ciphertext)
         └─ encrypts → payload (AES-256-GCM)
```

- **Binary layout** (payloads and wrapped keys): `[version:1][nonce:12][ciphertext:n][tag:16]`. `crypto_version` columns allow algorithm agility.
- **AAD:** `purpose|ownerId|entityId` so a ciphertext cannot be moved to another row or owner.
- **Owner reads:** authenticated + step-up → unwrap VK with KEK → unwrap DEK with VK → decrypt → return over TLS; audit `asset.secret.revealed`.
- **Beneficiary reads:** only through an active **release** (Section 6.3). Server performs the same chain, returns the decrypted payload view-only over TLS, writes `release.accessed`. No bulk export, no persistent plaintext, no caching.
- **VK provisioning:** created when the user enables MFA (before they can store assets).
- **Rotation:** rotating the KEK only re-wraps VKs (cheap). Rotating a VK re-wraps its DEKs.
- **Interface:** `KeyWrapper { wrap(key, aad, kekVersion); unwrap(blob, aad) }` so a KMS or Shamir-based implementation can replace the env-KEK one without touching services (Open/Closed, Dependency Inversion).
- **Threat statement (put in the report):** DB-only compromise → attacker gets only ciphertext and wrapped keys. Server **and** KEK compromise → full exposure. Stretch upgrade (Phase 9, optional): Shamir-split VK across platform + verifier + beneficiaries so no single party can decrypt.

### 6.2 Claim lifecycle (single source of truth for legal transitions)

`claim_status`: `DRAFT, SUBMITTED, UNDER_REVIEW, NEEDS_INFO, WAITING_PERIOD, CONTESTED, RELEASED, REJECTED, WITHDRAWN, EXPIRED, REVOKED`

| From | To | Trigger | Actor | Side effects |
|---|---|---|---|---|
| — | DRAFT | create claim | claimant | audit |
| DRAFT | SUBMITTED | submit (≥ 1 document required) | claimant | notify owner on all channels; enqueue `verify-document` jobs; audit |
| SUBMITTED | UNDER_REVIEW | automated checks finished | system | store `document_verifications`; appears in verifier queue |
| UNDER_REVIEW | NEEDS_INFO | request more info | verifier | notify claimant |
| NEEDS_INFO | SUBMITTED | claimant adds docs and resubmits | claimant | re-run checks |
| UNDER_REVIEW | REJECTED | reject (reason required) | verifier | notify claimant + owner |
| UNDER_REVIEW | WAITING_PERIOD | approve | verifier (≠ claimant, ≠ owner) | snapshot `waiting_period_ends_at = now + owner.waiting_period_days`; notify owner (all channels); audit |
| WAITING_PERIOD | CONTESTED | owner contests **or owner completes a full-MFA login** | owner / system | freeze claim; flag claimant; alert admins; notify; audit |
| WAITING_PERIOD | RELEASED | `waiting_period_ends_at` reached, no contest | system job | policy engine creates `releases`; notify contacts; generate evidence package |
| RELEASED | EXPIRED | all releases expired (incapacity) | system job | notify; refresh evidence |
| RELEASED | REVOKED | owner "I'm back" action **or owner full-MFA login** (incapacity) / admin | owner/system/admin | set `revoked_at` on releases; notify; audit |
| DRAFT, SUBMITTED, NEEDS_INFO | WITHDRAWN | withdraw | claimant | audit |

`CONTESTED`, `REJECTED`, `WITHDRAWN`, `EXPIRED`, `REVOKED` are terminal. A living owner logging in with MFA during a waiting period is strong evidence the claim is false, so the system auto-contests. *Record this in an ADR; the team may refine it (e.g. require explicit confirmation).*

At most **one open claim** per `(contact_id, trigger)` (partial unique index).

### 6.3 Policy engine (pure function)

```ts
evaluate({ claim, grants, waitingPeriodEndsAt }): ReleaseDraft[]
// grants = asset_grants where contact_id = claim.contact_id AND trigger = claim.trigger
// availableFrom = waitingPeriodEndsAt + grant.delayDays          (staged release)
// expiresAt     = grant.accessDays ? availableFrom + accessDays : null   (time-boxed; required for INCAPACITY)
```

Access check for any release read: `now >= available_from AND (expires_at IS NULL OR now < expires_at) AND revoked_at IS NULL`, plus the caller is the claimant tied to that claim's contact.

### 6.4 Verification pipeline (advisory; a human always decides)

1. **Upload:** size and magic-byte checks, AV hook interface, encrypt and store, compute plaintext `content_sha256` (duplicate-document detection across claims).
2. **Job `verify-document`:** run all `DocumentVerifier` strategies and store one `document_verifications` row each:
   - **OCR** (tesseract.js / PDF text): extract name, date, certificate number by per-document-type patterns; fuzzy-match name to the owner's full name; `confidence` 0–1.
   - **QR:** decode; payload is JSON `{issuer, certNo, name, date, signature}`; verify the signature with the issuer's public key from `trusted_issuers`. No QR → `INCONCLUSIVE`.
   - **SIGNATURE:** optional detached signature file verified over the document bytes against `trusted_issuers`.
3. **Scoring** (`domain/verification-scoring.ts`, pure): summarise results for the verifier UI. **Never auto-approve.**
4. **Manual:** verifier reviews documents + scores and records a `MANUAL` verification and the decision.

### 6.5 Fraud and abuse controls (domain-level)

Mandatory waiting period with multi-channel owner notification · owner contest and auto-contest on MFA login · separation of duties (verifier ≠ claimant ≠ owner; admin cannot approve) · one open claim per contact/trigger · claim submission rate limits · duplicate-document detection · claimant must have the **verified** email that matches the owner's contact entry · releases are view-only, time-bounded, revocable · everything audited.

---

## 7. Database schema (PostgreSQL, 3NF)

### 7.1 Normalisation decisions

- **1NF:** atomic columns. `jsonb` is used only for opaque raw evidence/metadata (`details`, `metadata`, `payload`) that business logic never filters on.
- **2NF/3NF:** every non-key attribute depends on the key, the whole key and nothing but the key. Examples: `sessions` is separate from `refresh_tokens` (user-agent/IP belong to the session); `user_mfa` and `user_keys` are separate 1:1 tables (secrets isolated, no nullable clusters in `users`); contact person details are stored **once** in `contacts`; `claims` has **no `owner_id`** (derive via `contacts.owner_id`); `contacts` stores **no linked user id** (derive via verified email match).
- **Documented snapshots (not 3NF violations):** `claims.waiting_period_ends_at`, `releases.available_from/expires_at` are values **frozen at decision time**; they must not change if the owner later edits settings.
- **Lookup tables** for extensible reference data (`roles`, `asset_categories`); **ENUMs** for fixed state-machine vocabularies.
- **Cross-table invariant:** `asset_grants.asset_id` and `.contact_id` must belong to the **same owner**. Enforced by a trigger (not by duplicating `owner_id`).
- **Least-privilege DB roles:** `app_migrator` (DDL) and `app_runtime` (DML only). `app_runtime` has **INSERT + SELECT only** on `audit_log`.

### 7.2 DDL (design reference: implement through Prisma schema + raw-SQL migrations)

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- gen_random_uuid()

-- ===== ENUMS =====
CREATE TYPE user_status          AS ENUM ('PENDING_VERIFICATION','ACTIVE','LOCKED','DISABLED');
CREATE TYPE token_purpose        AS ENUM ('EMAIL_VERIFY','PASSWORD_RESET');
CREATE TYPE relationship_kind    AS ENUM ('SPOUSE','CHILD','PARENT','SIBLING','OTHER_RELATIVE','FRIEND','LEGAL_REP');
CREATE TYPE trigger_event        AS ENUM ('DEATH','INCAPACITY');
CREATE TYPE claim_status         AS ENUM ('DRAFT','SUBMITTED','UNDER_REVIEW','NEEDS_INFO','WAITING_PERIOD','CONTESTED','RELEASED','REJECTED','WITHDRAWN','EXPIRED','REVOKED');
CREATE TYPE document_type        AS ENUM ('DEATH_CERTIFICATE','MEDICAL_CERTIFICATE','COURT_ORDER','CLAIMANT_ID_PROOF');
CREATE TYPE verification_method  AS ENUM ('OCR','QR','SIGNATURE','MANUAL');
CREATE TYPE verification_result  AS ENUM ('PASS','FAIL','INCONCLUSIVE');
CREATE TYPE notification_status  AS ENUM ('PENDING','SENT','FAILED');
CREATE TYPE notification_template AS ENUM ('EMAIL_VERIFY','PASSWORD_RESET','NEW_LOGIN','SECURITY_ALERT','CONTACT_DESIGNATED',
  'CLAIM_SUBMITTED_OWNER','CLAIM_UPDATE_CLAIMANT','WAITING_PERIOD_STARTED_OWNER','CLAIM_CONTESTED','RELEASE_AVAILABLE','RELEASE_REVOKED');

-- ===== IDENTITY & ACCESS =====
CREATE TABLE roles (
  id   smallint PRIMARY KEY,                 -- 1 USER, 2 VERIFIER, 3 ADMIN
  name text NOT NULL UNIQUE
);

CREATE TABLE users (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email                text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash        text NOT NULL,                       -- Argon2id
  full_name            text NOT NULL,
  phone                text,
  status               user_status NOT NULL DEFAULT 'PENDING_VERIFICATION',
  email_verified_at    timestamptz,
  failed_login_count   smallint NOT NULL DEFAULT 0,
  locked_until         timestamptz,
  waiting_period_days  smallint NOT NULL DEFAULT 7 CHECK (waiting_period_days BETWEEN 3 AND 30),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_roles (
  user_id uuid     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id smallint NOT NULL REFERENCES roles(id),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE user_mfa (                                   -- 1:1 with users
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc bytea NOT NULL,                              -- TOTP secret, encrypted via crypto module
  enabled_at timestamptz                                  -- NULL until first successful verification
);

CREATE TABLE mfa_recovery_codes (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,                                -- Argon2id or SHA-256 of a high-entropy code
  used_at   timestamptz
);
CREATE INDEX idx_mfa_recovery_user ON mfa_recovery_codes(user_id);

CREATE TABLE sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent text,
  ip         inet,
  mfa_at     timestamptz,                                 -- last full MFA / step-up time
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE refresh_tokens (                             -- rotation + reuse detection
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE,                      -- SHA-256 of the opaque token
  issued_at   timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz                                 -- set on rotation; presenting a used token revokes the session
);
CREATE INDEX idx_refresh_session ON refresh_tokens(session_id);

CREATE TABLE one_time_tokens (                            -- email verification, password reset
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    token_purpose NOT NULL,
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_ott_user ON one_time_tokens(user_id, purpose);

CREATE TABLE user_keys (                                  -- 1:1, vault key wrapped by KEK
  user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  wrapped_vault_key bytea NOT NULL,
  kek_version       smallint NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- ===== VAULT =====
CREATE TABLE asset_categories (
  id   smallint PRIMARY KEY,
  code text NOT NULL UNIQUE,                              -- BANK_ACCOUNT, INVESTMENT, CRYPTO_WALLET, EMAIL_ACCOUNT, SOCIAL_MEDIA,
  name text NOT NULL                                      -- CLOUD_STORAGE, SUBSCRIPTION, INSURANCE, PROPERTY_DOC, OTHER
);

CREATE TABLE assets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id smallint NOT NULL REFERENCES asset_categories(id),
  name        text NOT NULL,                              -- NON-sensitive label chosen by the owner (UI warns)
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);
CREATE INDEX idx_assets_owner ON assets(owner_id);

CREATE TABLE asset_secrets (                              -- 1:1, sensitive payload
  asset_id       uuid PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  ciphertext     bytea NOT NULL,
  wrapped_dek    bytea NOT NULL,
  crypto_version smallint NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE asset_files (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id       uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  original_name  text NOT NULL,
  mime_type      text NOT NULL,
  size_bytes     bigint NOT NULL CHECK (size_bytes > 0),
  storage_key    text NOT NULL UNIQUE,                    -- random key, never user-controlled
  ciphertext_sha256 bytea NOT NULL,                       -- integrity of the stored blob
  wrapped_dek    bytea NOT NULL,
  crypto_version smallint NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_asset_files_asset ON asset_files(asset_id);

-- ===== CONTACTS & GRANTS =====
CREATE TABLE contacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  full_name    text NOT NULL,
  email        text NOT NULL CHECK (email = lower(email)),
  relationship relationship_kind NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, email)
);
CREATE INDEX idx_contacts_email ON contacts(email);       -- designation lookup by verified user email

CREATE TABLE asset_grants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id    uuid NOT NULL REFERENCES assets(id)   ON DELETE CASCADE,
  contact_id  uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  trigger     trigger_event NOT NULL,
  delay_days  smallint NOT NULL DEFAULT 0 CHECK (delay_days >= 0),      -- staged release
  access_days smallint CHECK (access_days > 0),                         -- NULL = unlimited
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, contact_id, trigger),
  CHECK (trigger = 'DEATH' OR access_days IS NOT NULL)                  -- incapacity access is always time-boxed
);
CREATE INDEX idx_grants_contact ON asset_grants(contact_id, trigger);
-- TRIGGER trg_asset_grants_same_owner: RAISE if assets.owner_id <> contacts.owner_id for the row.

-- ===== CLAIMS & VERIFICATION =====
CREATE TABLE claims (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id              uuid NOT NULL REFERENCES contacts(id),  -- claimant identity + owner derived from here
  trigger                 trigger_event NOT NULL,
  status                  claim_status NOT NULL DEFAULT 'DRAFT',
  submitted_at            timestamptz,
  decided_by              uuid REFERENCES users(id),              -- verifier
  decided_at              timestamptz,
  decision_note           text,
  waiting_period_ends_at  timestamptz,                            -- SNAPSHOT at approval
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_claims_contact ON claims(contact_id);
CREATE INDEX idx_claims_status  ON claims(status, waiting_period_ends_at);
CREATE UNIQUE INDEX uq_claims_one_open ON claims(contact_id, trigger)
  WHERE status IN ('DRAFT','SUBMITTED','UNDER_REVIEW','NEEDS_INFO','WAITING_PERIOD','RELEASED');

CREATE TABLE claim_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id       uuid NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  doc_type       document_type NOT NULL,
  original_name  text NOT NULL,
  mime_type      text NOT NULL,
  size_bytes     bigint NOT NULL CHECK (size_bytes > 0),
  storage_key    text NOT NULL UNIQUE,
  content_sha256 bytea NOT NULL,                                  -- duplicate-document detection
  wrapped_dek    bytea NOT NULL,
  crypto_version smallint NOT NULL,
  uploaded_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_claim_docs_claim ON claim_documents(claim_id);
CREATE INDEX idx_claim_docs_hash  ON claim_documents(content_sha256);

CREATE TABLE trusted_issuers (                                    -- simulated registry of certificate issuers
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL UNIQUE,
  key_alg        text NOT NULL CHECK (key_alg IN ('ED25519','ECDSA_P256')),
  public_key_pem text NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE document_verifications (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_document_id uuid NOT NULL REFERENCES claim_documents(id) ON DELETE CASCADE,
  method            verification_method NOT NULL,
  result            verification_result NOT NULL,
  confidence        numeric(4,3) CHECK (confidence BETWEEN 0 AND 1),
  issuer_id         uuid REFERENCES trusted_issuers(id),
  details           jsonb NOT NULL DEFAULT '{}',                  -- raw extracted fields (opaque)
  verified_by       uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((method = 'MANUAL') = (verified_by IS NOT NULL))
);
CREATE INDEX idx_doc_verif_doc ON document_verifications(claim_document_id);

-- ===== RELEASES & EVIDENCE =====
CREATE TABLE releases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id        uuid NOT NULL REFERENCES claims(id),
  asset_grant_id  uuid NOT NULL REFERENCES asset_grants(id) ON DELETE RESTRICT,
  available_from  timestamptz NOT NULL,                           -- SNAPSHOT
  expires_at      timestamptz,                                    -- SNAPSHOT (NULL = no expiry)
  revoked_at      timestamptz,
  revoked_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (claim_id, asset_grant_id)
);
CREATE INDEX idx_releases_active ON releases(claim_id, available_from, expires_at);

CREATE TABLE evidence_packages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id     uuid NOT NULL REFERENCES claims(id),
  storage_key  text NOT NULL UNIQUE,
  sha256       bytea NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_evidence_claim ON evidence_packages(claim_id, generated_at DESC);

-- ===== NOTIFICATIONS (transactional outbox) =====
CREATE TABLE notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_email text NOT NULL,
  template        notification_template NOT NULL,
  payload         jsonb NOT NULL DEFAULT '{}',                    -- no secrets; links carry one-time tokens only where required
  status          notification_status NOT NULL DEFAULT 'PENDING',
  attempts        smallint NOT NULL DEFAULT 0,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz
);
CREATE INDEX idx_notifications_pending ON notifications(status, created_at) WHERE status = 'PENDING';

-- ===== AUDIT (append-only, hash-chained) =====
CREATE TABLE audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid,                                             -- intentionally NO FK (log must survive user deletion)
  action        text NOT NULL,
  entity_type   text,
  entity_id     uuid,
  ip            inet,
  user_agent    text,
  metadata      jsonb NOT NULL DEFAULT '{}',
  prev_hash     bytea NOT NULL,
  hash          bytea NOT NULL                                    -- SHA-256(prev_hash || canonical_json(row fields))
);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);
CREATE INDEX idx_audit_actor  ON audit_log(actor_user_id, occurred_at);
-- TRIGGER trg_audit_append_only: RAISE on UPDATE, DELETE, TRUNCATE.
-- Chain writes are serialised with pg_advisory_xact_lock so the chain has no forks.
```

### 7.3 Seeds (synthetic, idempotent)

`roles` (USER, VERIFIER, ADMIN) · `asset_categories` (the 10 codes above) · dev-only admin and verifier accounts with **generated** passwords printed once · one demo `trusted_issuers` row with a freshly generated dev key pair · demo owner, contacts, assets for the e2e scenarios. **Never** seed in production.

---

## 8. API design

### 8.1 Conventions

- **Base path** `/api/v1`. JSON only (`Content-Type: application/json`, except multipart uploads). Reject other content types with 415.
- **Auth:** `Authorization: Bearer <access JWT>`. Refresh uses an httpOnly cookie (Section 9, `SEC-SESS-*`).
- **IDs** are UUIDs. **Timestamps** are ISO-8601 UTC.
- **Success envelope:** `{ "data": ..., "meta"?: { "nextCursor": "..." } }`. Lists use **cursor pagination** (`?limit=` default 20, max 100, `&cursor=`).
- **Errors:** RFC 9457 `application/problem+json`: `{ type, title, status, detail, code, requestId, errors?: [{ field, message }] }`. `code` is a stable machine-readable value from `packages/shared` (e.g. `VALIDATION_FAILED`, `MFA_REQUIRED`, `STEP_UP_REQUIRED`, `CLAIM_INVALID_TRANSITION`). Never include stack traces, SQL or internal paths.
- **Status codes:** 200, 201, 204, 400 (malformed), 401 (unauthenticated / `STEP_UP_REQUIRED`), 403 (authenticated but not permitted for this *role/action*), 404 (not found **or not yours**, to avoid enumeration), 409 (state conflict, duplicates), 413, 415, 422 (validation), 429 (rate limited, with `Retry-After`).
- **Unknown JSON fields are rejected** (strict Zod). Request body limit 100 KB (uploads handled separately).
- **Access labels** below: `Public` · `Auth` (any logged-in user, MFA completed) · `Owner` (owns the resource) · `Claimant` (verified-email match to the contact) · `Verifier` · `Admin` · `+StepUp` (re-auth with TOTP/password within the last 5 min).

### 8.2 Endpoints

**Auth** (rate-limited per IP **and** per account; responses never reveal whether an email exists)

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/auth/register` | Public | Always returns the same 202 message. Sends verify email. |
| POST | `/auth/verify-email` | Public | Body: one-time token. |
| POST | `/auth/login` | Public | Password step. Returns `{ mfaRequired, mfaToken }` (short-lived, single-purpose). |
| POST | `/auth/login/mfa` | Public (mfaToken) | TOTP or recovery code → access token + sets refresh cookie. |
| POST | `/auth/refresh` | Cookie | Rotates refresh token; reuse detection revokes the whole session. Requires custom header + Origin check. |
| POST | `/auth/logout` | Auth | Revokes current session. |
| POST | `/auth/logout-all` | Auth | Revokes all sessions. |
| POST | `/auth/forgot-password` | Public | Same response always. |
| POST | `/auth/reset-password` | Public | One-time token; revokes all sessions. |
| POST | `/auth/change-password` | Auth +StepUp | Revokes other sessions. |
| POST | `/auth/step-up` | Auth | Re-verify TOTP/password; sets `sessions.mfa_at`. |

**Me, MFA, sessions**

| Method | Path | Access | Notes |
|---|---|---|---|
| GET / PATCH | `/me` | Auth | Profile; PATCH allows `fullName`, `phone`, `waitingPeriodDays` (+StepUp for waiting period). |
| POST | `/me/mfa/setup` | Auth (pre-MFA allowed) | Returns otpauth URI + QR data. |
| POST | `/me/mfa/enable` | Auth (pre-MFA allowed) | Verifies first code; provisions VK; returns recovery codes **once**. |
| POST | `/me/mfa/disable` | Auth +StepUp | Disallowed for VERIFIER/ADMIN. |
| POST | `/me/mfa/recovery-codes` | Auth +StepUp | Regenerates codes. |
| GET | `/me/sessions` | Auth | List active sessions. |
| DELETE | `/me/sessions/:id` | Auth | Revoke one session. |
| GET | `/me/designations` | Auth | Owners who designated my **verified** email as a contact (id, owner name, relationship, trigger grants summary). |
| GET | `/me/claims-against-me` | Auth | Claims filed about my account (for alerts and contest). |

**Assets (vault)**

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/assets` | Owner | Paginated; names/categories only (never secrets). |
| POST | `/assets` | Owner | Body: category, name, secret payload (encrypted server-side). |
| GET | `/assets/:id` | Owner | Metadata, no secret. |
| PATCH | `/assets/:id` | Owner | Name/category/secret (re-encrypts with a fresh nonce). |
| DELETE | `/assets/:id` | Owner +StepUp | Blocked (409) if active releases exist. |
| POST | `/assets/:id/reveal` | Owner +StepUp | Returns decrypted secret; audited; `Cache-Control: no-store`. |
| POST | `/assets/:id/files` | Owner | Multipart; size/type allow-list; encrypted at rest. |
| GET | `/assets/:id/files/:fileId` | Owner +StepUp | Streams decrypted download. |
| DELETE | `/assets/:id/files/:fileId` | Owner | |
| GET | `/asset-categories` | Auth | Lookup list. |

**Contacts and grants**

| Method | Path | Access | Notes |
|---|---|---|---|
| GET / POST | `/contacts` | Owner | POST sends a `CONTACT_DESIGNATED` notification. |
| PATCH / DELETE | `/contacts/:id` | Owner | DELETE blocked (409) if open claims exist. |
| GET | `/assets/:id/grants` | Owner | |
| POST | `/assets/:id/grants` | Owner | Body: contactId, trigger, delayDays, accessDays (required for INCAPACITY). |
| PATCH / DELETE | `/grants/:id` | Owner | Blocked if referenced by a release. |

**Claims (claimant side)**

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/claims` | Claimant | Body: contactId, trigger. Creates DRAFT. 409 if an open claim exists. |
| GET | `/claims` | Claimant | My claims. |
| GET | `/claims/:id` | Claimant / Owner (limited view) / Verifier / Admin | |
| POST | `/claims/:id/documents` | Claimant | Multipart; docType; triggers verification job on submit. |
| DELETE | `/claims/:id/documents/:docId` | Claimant | Only in DRAFT/NEEDS_INFO. |
| POST | `/claims/:id/submit` | Claimant | Requires ≥ 1 document. |
| POST | `/claims/:id/withdraw` | Claimant | |
| POST | `/claims/:id/contest` | Owner +StepUp | WAITING_PERIOD → CONTESTED. |
| POST | `/claims/:id/revoke` | Owner +StepUp / Admin | "I'm back" for incapacity; revokes releases. |
| GET | `/claims/:id/evidence` | Claimant / Owner / Verifier / Admin | Latest evidence PDF; audited. |

**Verifier console**

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/verifier/claims` | Verifier | Queue (UNDER_REVIEW first), filters. |
| GET | `/verifier/claims/:id` | Verifier | Documents, automated scores, history. Denied if verifier is claimant or owner. |
| GET | `/verifier/claims/:id/documents/:docId` | Verifier | Decrypted stream; audited. |
| POST | `/verifier/claims/:id/approve` | Verifier +StepUp | Records MANUAL verification; → WAITING_PERIOD. |
| POST | `/verifier/claims/:id/reject` | Verifier +StepUp | Reason required. |
| POST | `/verifier/claims/:id/request-info` | Verifier | → NEEDS_INFO. |

**Releases (beneficiary/guardian access)**

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/releases` | Claimant | Active and past releases for my claims (asset name, window). |
| POST | `/releases/:id/reveal` | Claimant +StepUp | Decrypted view-only payload if release is active; audited as `release.accessed`. |
| GET | `/releases/:id/files/:fileId` | Claimant +StepUp | Decrypted download, if active. |

**Audit and admin**

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/audit` | Auth | My own activity (filters, pagination). |
| GET | `/admin/audit` | Admin | Filter by actor/entity/action/date. |
| GET | `/admin/audit/verify` | Admin | Recomputes the hash chain; reports first broken link. |
| GET | `/admin/users` | Admin | |
| PATCH | `/admin/users/:id/status` | Admin +StepUp | Lock/disable/enable. |
| POST / DELETE | `/admin/users/:id/roles/:role` | Admin +StepUp | Grant/revoke VERIFIER/ADMIN. Cannot remove own ADMIN if last admin. |
| GET / POST / PATCH | `/admin/issuers`, `/admin/issuers/:id` | Admin +StepUp | Trusted-issuer registry. |

**Operational**

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/health/live` | Public | Process up. |
| GET | `/health/ready` | Public | DB + Redis reachable. No version/dependency details. |

OpenAPI 3.1 is generated from the shared Zod schemas (`zod-to-openapi`) and served at `/api/docs` **only in non-production** or behind admin auth.

---

## 9. Security requirements

Every item has an ID. Reference IDs in commits, tests (`sec.*.test.ts`) and the threat model. A phase's DoD lists which IDs it must satisfy.

### 9.1 Authentication (`SEC-AUTH`)

- **01** Passwords hashed with **Argon2id** (≥ 64 MiB memory, t ≥ 3, p = 1; tune for ~250 ms). Unique salt per hash (library default).
- **02** Password policy per NIST SP 800-63B: min length **12**, no composition rules, max ≥ 64, reject weak/common passwords (`zxcvbn` score ≥ 3), reject passwords containing email/name. Allow paste.
- **03** **TOTP MFA is mandatory** for all users before they can create assets; mandatory for VERIFIER/ADMIN always. 10 single-use recovery codes, stored hashed, shown once.
- **04** **Login throttling:** per-IP and per-account rate limits plus progressive lockout (e.g. 5 failures → 15 min). Lockout and failures are audited and notified.
- **05** **No user enumeration:** identical responses and comparable timing for register/login/forgot-password whether or not the account exists (hash a dummy value on unknown email).
- **06** Email verification required before login. One-time tokens: 256-bit random, stored as SHA-256, expire (≤ 30 min for reset, ≤ 24 h for verify), single use, invalidated on new request.
- **07** **Step-up authentication** (TOTP re-entry; valid 5 min) for: secret reveal, file download, password change, MFA changes, grants deletion, claim contest/revoke, verifier approve/reject, admin actions.
- **08** Password reset and change revoke all other sessions and send a security notification.

### 9.2 Sessions and tokens (`SEC-SESS`)

- **01** Access JWT: **asymmetric** signing (EdDSA/ES256 via `jose`), **pinned algorithm**, TTL ≤ 10 min, claims `sub, sid, iat, exp, iss, aud, amr` only; verify `iss`/`aud`/`exp` every request; **no PII or secrets** in the token. Check session not revoked (cache in Redis with short TTL).
- **02** Refresh token: opaque 256-bit random, stored hashed, delivered as cookie with name prefix `__Host-`, `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`. **Rotated on every use**; presenting an already-used token **revokes the entire session** (theft detection).
- **03** CSRF: access token is a Bearer header (not CSRF-prone). Cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`) require a custom header (`X-Requested-With`) **and** an exact `Origin` match.
- **04** Absolute session lifetime (e.g. 14 days) and idle timeout; users can list and revoke sessions.
- **05** The short-lived `mfaToken` is single-purpose, single-use and valid ≤ 5 min.

### 9.3 Authorisation (`SEC-AUTHZ`)

- **01** **Deny by default.** Every route declares its access rule; an unannotated route fails a test that walks the router.
- **02** RBAC (`USER/VERIFIER/ADMIN`) via middleware; **ABAC** (ownership, designation by verified email, claim state, active release window) via pure policy functions in `authz/`.
- **03** **Object-level checks in the service layer** for every ID in a request (IDOR protection). Non-owned → **404**.
- **04** **Separation of duties:** verifier ≠ claimant ≠ owner for the same claim; admin cannot approve claims; the last admin cannot be removed; users cannot grant themselves roles.
- **05** Mass-assignment protection: DTOs are explicit allow-lists; never spread request bodies into DB writes.
- **06** An **authorisation matrix test** (role × endpoint × own/other resource) is generated from the route table and must pass in CI.
- **07** *(Stretch, Phase 9)* PostgreSQL **Row-Level Security** as defence in depth, with `app.current_user_id` set per transaction.

### 9.4 Input and output handling (`SEC-INPUT`)

- **01** Zod validation of body, query, params and headers at the edge; **strict** (unknown keys rejected); explicit max lengths and numeric ranges; normalise email (trim, lowercase).
- **02** **Parameterised queries only** (Prisma). Raw SQL only through tagged templates; ESLint rule forbids `$queryRawUnsafe`.
- **03** No server-side fetching of user-supplied URLs (no SSRF surface). No `eval`, no `child_process` with user input, no dynamic `require`.
- **04** Defend against prototype pollution and HTTP parameter pollution (strict schemas; reject duplicate params where not expected). Avoid user-controlled regexes (ReDoS).
- **05** Output encoding is handled by React; **never** `dangerouslySetInnerHTML`. API returns `X-Content-Type-Options: nosniff` and correct `Content-Type`.
- **06** Pagination is mandatory on list endpoints (bounded `limit`); no unbounded queries.
- **07** Return DTOs, never raw DB rows (no `password_hash`, wrapped keys, secrets, internal IDs not needed).

### 9.5 File handling (`SEC-FILE`)

- **01** Allow-list MIME **and verify magic bytes** (`file-type`); reject mismatches. Allow-list: PDF, PNG, JPEG (claim docs); plus TXT/DOCX where an asset needs it.
- **02** Hard size limits (e.g. 10 MB per file, files per claim/asset capped) enforced by the upload middleware **before** buffering whole bodies.
- **03** Storage key is **random** (never from the filename); original name is sanitised and used only as display metadata; no path traversal; files are never served statically.
- **04** Files are **encrypted at rest** (per-file DEK) and decrypted only in the request handler; downloads set `Content-Disposition: attachment`, `nosniff`, `no-store`.
- **05** AV-scan hook (`Scanner` interface; ClamAV adapter optional) before files become usable.
- **06** OCR/QR processing runs in the **worker**, with timeouts and memory limits, never in the request path.

### 9.6 Cryptography and key management (`SEC-CRYPTO`)

- **01** Only vetted primitives from Node `crypto`/`argon2`/`jose`. **No custom cryptography.**
- **02** AES-256-GCM with a fresh random 96-bit nonce per encryption; AAD binds ciphertext to context (Section 6.1).
- **03** Key hierarchy KEK → VK → DEK; KEK never stored in the DB or repo; loaded from env/secret manager; versioned; rotation procedure documented and tested.
- **04** Constant-time comparison for secrets/tokens; secret-bearing buffers zeroed best-effort after use.
- **05** Tamper, wrong-key, wrong-AAD tests for every encrypt/decrypt path.
- **06** A **DB-dump test** proves no plaintext secret appears in any table or storage file.
- **07** TLS 1.2+ everywhere outside localhost; DB and Redis connections use TLS in production.

### 9.7 Transport, headers and CORS (`SEC-TRANSPORT`)

- **01** `helmet` defaults; **HSTS** (≥ 1 year, includeSubDomains); `X-Powered-By` removed; `Referrer-Policy: no-referrer`; `Permissions-Policy` minimal; `X-Frame-Options: DENY`/`frame-ancestors 'none'`.
- **02** API CSP: `default-src 'none'`. Web app CSP (set by the static host): `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'` (no inline scripts or `unsafe-eval`).
- **03** CORS: **exact-origin allow-list** from config (`WEB_ORIGIN`), credentials only for that origin, no wildcards, preflight cache set.
- **04** `Cache-Control: no-store` on all authenticated/sensitive responses.
- **05** HTTP→HTTPS redirect; trust-proxy configured explicitly (correct client IP for rate limiting and audit).

### 9.8 Rate limiting and abuse (`SEC-RATE`)

- **01** Global limit + stricter per-route limits (Redis-backed): auth endpoints, password reset, claim creation/submission, reveal endpoints, uploads.
- **02** Per-account **and** per-IP limits; `429` with `Retry-After`.
- **03** Request timeouts, body-size limits and max concurrent uploads to blunt resource exhaustion.
- **04** Claim submission capped per claimant per day; repeated rejected claims against the same owner escalate to admin alert.

### 9.9 Secrets and configuration (`SEC-CONFIG`)

- **01** All config via env, validated with Zod at boot; **fail fast** on missing/invalid values; `.env.example` has placeholders only.
- **02** `gitleaks` pre-commit and in CI; `.env*` in `.gitignore`; no secrets in Docker layers or logs.
- **03** Separate secrets per environment; documented rotation for JWT keys, KEK, DB and SMTP credentials.
- **04** Least-privilege DB roles (`app_runtime` has no DDL; INSERT+SELECT only on `audit_log`).

### 9.10 Logging, audit and monitoring (`SEC-LOG`)

- **01** Structured JSON logs (`pino`) with **redaction** of `password`, `token`, `authorization`, `cookie`, `secret`, `ciphertext`, `*_enc`, `otp`; request ID on every log line and returned in errors.
- **02** **Audit log** is append-only (DB trigger + privileges) and **hash-chained**; `GET /admin/audit/verify` plus a daily `verify-audit-chain` job alert on a broken chain.
- **03** Security events are audited and notified to the user: new login/device, password or MFA change, failed-login spikes, claim filed/contested, release created/revoked, secret revealed.
- **04** Errors: generic messages to clients; full detail only in server logs. Uncaught exceptions are logged and the process exits for restart.

### 9.11 Privacy and data protection (`SEC-PRIV`)

- **01** Data minimisation: collect only what the flow needs; asset names are non-sensitive labels (UI warns); sensitive content only in encrypted payloads.
- **02** Retention rules documented (claim documents, evidence, audit). Account deletion removes personal data except what legal/audit retention requires; document the trade-off.
- **03** Consent is explicit: owners knowingly designate contacts; contacts are notified.
- **04** Encrypted backups; backup restore tested once before the demo.
- **05** *Check the DPDP Act 2023 and IT Act provisions against primary sources before claiming compliance in the report.*

### 9.12 Dependencies and supply chain (`SEC-SUPPLY`)

- **01** Lockfile committed; `npm ci` in CI; exact or caret-pinned versions reviewed; Renovate/Dependabot enabled.
- **02** `npm audit` (fail on high/critical) and a licence check in CI; SAST (CodeQL or Semgrep) and `gitleaks` in CI; `trivy` scan for Docker images.
- **03** Docker images: minimal base, **non-root user**, read-only root FS where possible, no dev dependencies in the final image, health checks.

### 9.13 Frontend security (`SEC-WEB`)

- **01** Access token kept **in memory only**; never in `localStorage`/`sessionStorage`/URL. Silent refresh on page load via the httpOnly cookie.
- **02** No `dangerouslySetInnerHTML`; no third-party scripts/CDNs; strict CSP; source maps disabled in production builds.
- **03** Idle timeout (e.g. 15 min) with warning; logout clears in-memory state and query cache.
- **04** Secrets are masked by default, auto-hide after 30 s, "copy" clears the clipboard after 30 s, `gcTime: 0` for secret queries, never persisted by the query client.
- **05** Route guards are UX only. Every sensitive action also requires server-side authorisation.
- **06** Forms use correct `autocomplete`, `type="password"`, and never log form values.

### 9.14 STRIDE threat model (seed for `docs/threat-model.md`; expand in Phase 9)

| Threat | Example | Main mitigations |
|---|---|---|
| **S**poofing | Attacker logs in as owner; fake claimant | Argon2id, MFA, lockout, verified-email match, step-up |
| **T**ampering | Edit claim status or audit rows; alter ciphertext | State machine, DB privileges, append-only + hash chain, AES-GCM auth tags |
| **R**epudiation | Verifier denies approving | Audit log with actor, IP, time; step-up on approval |
| **I**nformation disclosure | DB leak, IDOR, log leaks | Envelope encryption, 404-on-foreign, DTOs, log redaction, no-store |
| **D**enial of service | Login/OCR/upload floods | Rate limits, size/time limits, worker isolation |
| **E**levation of privilege | User grants self VERIFIER; verifier approves own claim | Deny-by-default, SoD rules, admin step-up, matrix tests |
| **Fraudulent claim** (domain) | Forged death certificate | Issuer-signature check, human review, waiting period, owner contest, duplicate-doc detection |

OWASP Top 10 (2021) coverage map: A01 → AUTHZ · A02 → CRYPTO · A03 → INPUT · A04 → domain controls/threat model · A05 → TRANSPORT/CONFIG · A06 → SUPPLY · A07 → AUTH/SESS · A08 → SUPPLY/FILE/LOG-chain · A09 → LOG · A10 → INPUT-03.

---

## 10. Backend architecture

### 10.1 Layers and dependencies

```
HTTP → routes → [middleware chain] → controller → service → repository → Prisma/PostgreSQL
                                            │
                                            ├─ domain/ (pure: state machine, policy engine, scoring)
                                            └─ interfaces → lib/ implementations (crypto, storage, mail, clock, audit)
```

- Dependencies point **inward**: `domain/` imports nothing from Express/Prisma/Node I/O. Services receive interfaces through constructors, wired in `container.ts` (the only place that calls `new`).
- **Interfaces** (each with a contract test suite and a test fake): `KeyWrapper`, `StorageService`, `MailSender`, `DocumentVerifier`, `Scanner`, `Clock`, `AuditLogger`.
- **Transactions:** a service method that changes state runs in **one** `prisma.$transaction` that also records the audit event and enqueues the notification (outbox row). Jobs/emails happen **after** commit via the outbox.
- **Errors:** a small `AppError` hierarchy (`ValidationError`, `AuthError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `RateLimitError`) mapped by one `errorHandler` to `problem+json`. Services throw; controllers never catch to format.
- **Config:** one validated `config` object; modules never read `process.env` directly.

### 10.2 Background jobs (BullMQ repeatable + queue jobs; worker process)

| Job | Cadence | Purpose |
|---|---|---|
| `send-notifications` | every 15 s | Drain `notifications` outbox with retry/backoff; mark SENT/FAILED. |
| `verify-document` | on submit | Run all `DocumentVerifier`s; store results; move claim to UNDER_REVIEW. |
| `waiting-period` | every minute | WAITING_PERIOD claims past `waiting_period_ends_at` and not contested → run policy engine → RELEASED (transactional, idempotent). |
| `expire-releases` | every 5 min | Mark claims EXPIRED when all incapacity releases have expired; notify. |
| `verify-audit-chain` | daily | Recompute chain; alert on mismatch. |
| `cleanup` | daily | Delete expired one-time tokens, revoked/expired sessions. |

All jobs are **idempotent** and safe to run twice (use row locks / status guards).

---

## 11. Phase-wise plan

Backend first (Phases 0–9), React frontend last (Phases 10–12). Each phase ends with the `phase-review` skill. Track status in `docs/PROGRESS.md` (table: phase · status · date · deviations · deferred ideas).

### Phase 0: Foundations and Claude Code setup
**Goal:** a clean, reproducible, secure-by-default workspace.
- npm workspaces monorepo (`apps/api`, `apps/web` placeholder, `packages/shared`); TypeScript strict; ESLint (+security plugin), Prettier, Husky + lint-staged, commitlint, `gitleaks` pre-commit.
- `docker-compose.yml` (Postgres, test Postgres, Redis, Mailpit); `.env.example`; Zod-validated config skeleton.
- GitHub Actions CI: install (`npm ci`), lint, typecheck, test, `npm audit`, `gitleaks`, CodeQL/Semgrep.
- Create `CLAUDE.md`, all nine `.claude/skills/*/SKILL.md` (Section 5), `docs/PROGRESS.md`, `docs/adr/0001-stack.md`, `docs/threat-model.md` (STRIDE seed).
- **DoD:** fresh clone → `docker compose up -d && npm ci && npm run verify` is green; CI green; skills present. **Do not:** write any feature code.

### Phase 1: Database
**Goal:** the 3NF schema, constraints and least-privilege roles exist and are tested.
- Prisma schema from §7; migrations; hand-written SQL for: `same_owner` trigger, audit append-only trigger, partial unique index, CHECKs, `app_migrator`/`app_runtime` roles and grants.
- Idempotent synthetic seed (§7.3).
- DB tests: same-owner trigger rejects cross-owner grants; audit UPDATE/DELETE/TRUNCATE rejected; one open claim per contact/trigger; incapacity grant requires `access_days`; MANUAL verification requires `verified_by`.
- **DoD:** `db:reset && db:seed` works; all constraint tests pass; schema review against §7 shows no 3NF violations. **Satisfies:** `SEC-CONFIG-04`.

### Phase 2: API skeleton and cross-cutting concerns
**Goal:** a hardened empty API with all shared plumbing.
- `app.ts`, `server.ts`, `container.ts`; request ID; `pino` with redaction; `AppError` + `problem+json` handler; Zod `validate` middleware; `helmet`, CORS allow-list, body limits, Redis rate limiter; `Clock`; health endpoints; OpenAPI setup; Supertest harness with test DB.
- **DoD:** security headers present on every response; unknown route → problem+json 404; malformed/oversized body rejected; logs contain request IDs and no secrets. **Satisfies:** `SEC-TRANSPORT-*`, `SEC-LOG-01`, `SEC-LOG-04`, `SEC-INPUT-01`, `SEC-RATE-03`.

### Phase 3: Authentication
**Goal:** complete, hardened authn.
- Register (enumeration-safe), verify-email, login (+ `mfaToken`), TOTP setup/enable/verify, recovery codes, refresh rotation with reuse detection, logout/logout-all, forgot/reset/change password, step-up, lockout, password policy.
- Notification outbox + `MailSender` (Mailpit) + `send-notifications` job; security emails (new login, password change).
- **DoD:** tests prove: lockout works; refresh reuse revokes the session; reset revokes sessions; login timing/response identical for unknown vs known email; tokens never stored in plaintext. **Satisfies:** `SEC-AUTH-*`, `SEC-SESS-*`. **Do not:** build social login or SMS.

### Phase 4: Authorisation, users, audit and admin
**Goal:** one authorisation model and a trustworthy audit trail.
- `authenticate`, `requireRole`, `requireStepUp`; `authz/` policy functions; `/me`, sessions list/revoke; admin users/roles/status; trusted-issuer CRUD.
- `AuditLogger` with hash chain (advisory-locked); `GET /audit`, `/admin/audit`, `/admin/audit/verify`.
- Router-walk test (every route has an access rule) and the **authorisation matrix** test harness.
- **DoD:** chain verification detects a manually tampered row in a test; matrix test green; SoD rules for roles implemented. **Satisfies:** `SEC-AUTHZ-01..06`, `SEC-LOG-02`.

### Phase 5: Cryptography and vault
**Goal:** encrypted assets and files.
- `lib/crypto` (envelope, binary format, AAD), `KeyWrapper` (env-KEK) with contract tests; VK provisioning on MFA enable; assets CRUD; reveal (+StepUp); file upload/download with `StorageService` (local) and encryption; `Scanner` stub.
- **DoD:** round-trip, tamper, wrong-key and wrong-AAD tests; **DB-dump test shows no plaintext**; reveal and download are audited; foreign asset IDs return 404. **Satisfies:** `SEC-CRYPTO-*`, `SEC-FILE-01..05`, `SEC-INPUT-07`.

### Phase 6: Contacts, grants and settings
**Goal:** owners can define who gets what, when.
- Contacts CRUD; `/me/designations` via verified-email match; grants CRUD with validation (incapacity ⇒ `accessDays`); waiting-period setting (+StepUp); `CONTACT_DESIGNATED` notification.
- **DoD:** cross-owner grant attempts rejected at both service and DB levels; deleting a contact/grant blocked when referenced; unverified email never matches a designation.

### Phase 7: Claims and verification
**Goal:** claim intake and document verification up to verifier decision.
- `domain/claim-state-machine.ts` (data-driven, §6.2) with full edge tests; claim CRUD/submit/withdraw; document upload (encrypted, hashed); `DocumentVerifier` strategies (OCR, QR, signature) behind the interface; `verify-document` job; `domain/verification-scoring.ts`; verifier queue/detail/approve/reject/request-info with SoD and step-up; duplicate-document flag.
- **DoD:** every illegal transition rejected; verifier ≠ claimant/owner enforced; sample signed QR from the dev issuer passes, tampered payload fails; OCR runs only in the worker. **Satisfies:** `SEC-FILE-06`, `SEC-RATE-04`, `SEC-AUTHZ-04`.

### Phase 8: Policy engine, releases, jobs and evidence
**Goal:** the full death and incapacity scenarios work end to end.
- `domain/policy-engine.ts` (pure) + property tests; `waiting-period` job; **auto-contest/auto-revoke on owner MFA login**; owner contest endpoint; `releases` creation; beneficiary reveal/download with window checks; `expire-releases`; revoke ("I'm back"); evidence-package PDF (`pdfkit`: claim summary, verification trail, audit excerpt with chain hashes, release record, document hashes); all notification templates.
- **DoD (integration tests):** (a) **death scenario:** submit → verify → approve → wait → release → beneficiary reveals → evidence PDF; (b) **incapacity scenario:** time-boxed release → expiry → access denied; (c) owner login during waiting period → CONTESTED; (d) staged grants release at different times; (e) jobs are idempotent.

### Phase 9: Backend hardening and evaluation
**Goal:** security-tested, measurable, documented backend. **Tag `v0.9-backend`.**
- Security regression suite (IDOR matrix, injection payloads, upload abuse, rate-limit, JWT tampering, algorithm confusion, replayed refresh token); OWASP ZAP baseline against the running API; dependency and image scans clean; coverage thresholds (domain ≥ 95%, services ≥ 80%).
- Finalise `docs/threat-model.md` and OpenAPI; ADRs up to date.
- **Evaluation data for the report:** end-to-end latency (upload → verify → release) and encryption micro-benchmarks, **≥ 30 runs each, report mean ± SD**; document the benchmark environment (CPU, Node version). Compare AES-256-GCM vs ChaCha20-Poly1305 with the same record sizes and the same method.
- *Stretch (only if time remains):* Postgres RLS (`SEC-AUTHZ-07`); Shamir-split VK implementing `KeyWrapper`.
- **DoD:** all `SEC-*` items for the backend have a passing test or a documented, justified exception.

### Phase 10: Frontend foundation
**Goal:** secure app shell.
- Vite + React + TS + Tailwind + shadcn/Radix; React Router; TanStack Query; typed API client using `packages/shared` schemas.
- **API client:** access token in memory; single-flight silent refresh on 401/page load; maps `problem+json` to form/field errors; sends `X-Requested-With` on cookie endpoints.
- Auth context, role-aware layouts and route guards, error boundary, toast/dialog primitives, idle-timeout hook.
- **DoD:** reload keeps the session via refresh cookie; no token in storage (test asserts); CSP-compatible build (no inline scripts). **Satisfies:** `SEC-WEB-01..03`.

### Phase 11: Frontend features
**Goal:** every role's workflows (see Section 12 for routes and UX rules).
- Auth pages incl. MFA setup with recovery codes; security settings (sessions, password, MFA); vault list/create/edit/reveal/files; contacts and grants editor; policy settings; claimant flow (designations, claim wizard, document upload with status, releases viewer); owner alerts + contest; verifier console; admin console (users, roles, issuers, audit + chain verify); evidence download; activity log.
- **DoD:** each feature has loading/empty/error states, accessible forms, and component tests for non-trivial logic. **Satisfies:** `SEC-WEB-04..06`.

### Phase 12: End-to-end, polish and delivery
**Goal:** demo-ready, documented, deployable.
- Playwright e2e for the death and incapacity scenarios across roles; `axe` accessibility checks on key pages.
- Production Dockerfiles (non-root, multi-stage), reverse proxy (Caddy/nginx) with TLS and the CSP/HSTS headers from §9.7; deployment guide; backup + restore drill.
- README, user guide, API docs, demo script and demo seed; final threat model; limitations section (1.6).
- **DoD:** clean-machine setup works from README; e2e green in CI; release tag `v1.0`.

---

## 12. Frontend (React)

### 12.1 Structure

```
apps/web/src/
├── app/          # providers, router, layouts, guards
├── api/          # http client (token in memory, refresh single-flight), query keys
├── features/<feature>/   # auth, vault, contacts, grants, claims, releases, verifier, admin, audit, settings
│   └── {components, hooks (TanStack Query), pages, schemas-use (from packages/shared)}
├── components/ui/        # shared primitives (shadcn/Radix wrappers)
└── lib/          # utilities (format, idle-timer, clipboard-clear)
```

Feature-based folders (Single Responsibility); presentational components separate from data hooks; no feature imports another feature's internals (go through its public `index.ts`).

### 12.2 Routes by role

| Area | Routes |
|---|---|
| Public | `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password` |
| Owner | `/dashboard`, `/vault`, `/vault/new`, `/vault/:id` (details, files, grants), `/contacts`, `/settings/security` (MFA, sessions, password), `/settings/policy` (waiting period), `/activity`, `/alerts` (claims against me, contest) |
| Claimant | `/designations`, `/claims`, `/claims/new`, `/claims/:id`, `/releases`, `/releases/:id` |
| Verifier | `/verifier/queue`, `/verifier/claims/:id` |
| Admin | `/admin/users`, `/admin/issuers`, `/admin/audit` |

### 12.3 UX and safety rules

- Plain-language copy for a sensitive, emotional domain; clear explanation of **who** gets **what** and **when**; a visible "what happens next" timeline on claims (waiting period countdown).
- Destructive and high-impact actions (approve, contest, delete, revoke) use confirmation dialogs and the step-up prompt.
- A banner warns that asset **names are not encrypted** and should not contain secrets.
- Data is fetched with the minimum fields; secret queries use `gcTime: 0` and are never persisted.
- WCAG 2.1 AA target: semantic HTML, labelled controls, focus management in dialogs, keyboard navigation, sufficient contrast, `aria-live` for async status.
- Forms: React Hook Form + shared Zod schemas; server `problem+json` field errors are mapped back to inputs.

---

## 13. Testing strategy

| Level | Tooling | Scope | Target |
|---|---|---|---|
| Unit | Vitest | `domain/*`, `lib/crypto`, `authz/*`, utilities; property tests with `fast-check` for policy engine and state machine | domain/crypto ≥ 95% |
| Contract | Vitest | One suite per interface (`KeyWrapper`, `StorageService`, `MailSender`, `DocumentVerifier`) run against the real implementation **and** the fake | all green |
| Integration | Vitest + Supertest + test Postgres/Redis | Every endpoint: success, validation, 401/403/404, rate limit; DB constraints; jobs | services ≥ 80% |
| Security | `sec.*.test.ts` | One or more tests per `SEC-*` item; authorisation matrix; JWT/refresh abuse; upload abuse | all `SEC-*` covered or excepted |
| Frontend | React Testing Library | Hooks and logic-heavy components | key logic |
| E2E / a11y | Playwright + axe | Death and incapacity scenarios across roles | green in CI |

Rules: deterministic (inject `Clock`, seed factories); no network; no sleeps; synthetic data only; each test independent (transaction rollback or truncate between tests); never mock the database in integration tests.

---

## 14. Conventions

- **Git:** `main` protected; short-lived branches `feat/…`, `fix/…`, `chore/…`; PRs small with description, test evidence and `SEC-*` references; squash merge. Conventional commits enforced by commitlint.
- **Code style:** TypeScript strict, no `any`, explicit return types on exported functions, `readonly` where possible, named exports, no barrel files except feature public APIs, async/await only, no swallowed errors.
- **Naming:** files `kebab-case.ts`; types/classes `PascalCase`; functions/variables `camelCase`; DB `snake_case`; env vars `UPPER_SNAKE_CASE`; boolean names read as questions (`isActive`).
- **Comments and docs:** explain *why*; every module has a short header if its purpose is not obvious; public interfaces documented; ADR for each significant decision.
- **Errors:** throw typed `AppError`s; never return `null` to signal failure where a typed error is clearer; never expose internals.
- **Dates and money:** UTC timestamps; no floating-point money (none is stored in v1).
- **Performance guardrails:** no N+1 queries (use `include`/joins deliberately); every list paginated; indexes for every FK and filtered column.

---

## 15. Definition of Done and appendices

### 15.1 Global Definition of Done (every task)

- [ ] Meets the phase goal and nothing beyond it (YAGNI).
- [ ] Layering respected; no duplicated schemas/logic (SOLID, DRY); simple and readable (KISS).
- [ ] Tests written and passing; `npm run verify` green; coverage targets not lowered.
- [ ] Relevant `SEC-*` items satisfied and referenced; `secure-coding-review` run on the diff.
- [ ] Audit events and notifications added where required.
- [ ] Docs updated (`docs/api.md`/OpenAPI, ADR, threat model, `PROGRESS.md`).
- [ ] No secrets, real data, debug code or commented-out code committed.

### 15.2 Appendix A: environment variables (`.env.example`, placeholders only)

`NODE_ENV` · `PORT` · `WEB_ORIGIN` · `DATABASE_URL` (runtime role) · `MIGRATION_DATABASE_URL` · `REDIS_URL` · `JWT_PRIVATE_KEY_PEM` · `JWT_PUBLIC_KEY_PEM` · `JWT_ISSUER` · `JWT_AUDIENCE` · `ACCESS_TOKEN_TTL_SEC` (≤ 600) · `REFRESH_TOKEN_TTL_DAYS` · `KEK_CURRENT_VERSION` · `KEK_V1` (base64, 32 bytes; dev only: prod uses a secret manager) · `SMTP_HOST` · `SMTP_PORT` · `SMTP_USER` · `SMTP_PASS` · `MAIL_FROM` · `STORAGE_DIR` · `MAX_UPLOAD_MB` · `TRUST_PROXY` · `LOG_LEVEL`.

### 15.3 Appendix B: decisions the team should confirm early (record as ADRs)

1. **Stack:** PERN (Express + React + PostgreSQL) as written here. The Review 1 slides say "MERN"; update them to match.
2. **Auto-contest on owner MFA login** (6.2): keep, or require explicit confirmation?
3. **Waiting period bounds** (3–30 days, default 7) and **incapacity access duration** defaults.
4. **Server-assisted decryption** accepted for v1; Shamir/KMS as a stretch.
5. **Trusted-issuer registry** is simulated; agree how the report words this limitation.
6. **Team split:** suggested ownership: auth/security (Phases 3–4), vault/crypto (5–6), claims/verification (7–8), frontend (10–12); everyone reviews Phase 9.

### 15.4 Appendix C: report/viva alignment

- Research Questions 1–4 map to: Phase 5–6 (secure organisation and beneficiary policies), Phase 7 (document-based verification), Phase 8 (policy-based automation vs timers), Phase 8 (guardian access with automatic revocation).
- Objective 4 (decentralisation) is **not** implemented here; either drop it from the report or reframe it as future work.
- Replace the current encryption-only benchmark slides with the Phase 9 evaluation data (≥ 30 runs, mean ± SD).
