# API Documentation

Base URL: `/api/v1`

- **OpenAPI 3.1 spec (non-production only):** `GET /api/docs` or `GET /api/docs/openapi.json`
- **Errors:** RFC 9457 `application/problem+json` (`type`, `title`, `status`, `detail`, `code`, `requestId`, optional `errors`).
- **Content-Type:** `application/json` required on `POST`, `PUT`, `PATCH` JSON endpoints (415 otherwise); request body capped at 100 KB (413 otherwise).

## Operational Endpoints (Phase 2)

| Method | Path                   | Access | Notes                                                                                                                           |
| ------ | ---------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/health/live`  | Public | Returns `200 { data: { status: "ok" } }` when process is running.                                                               |
| `GET`  | `/api/v1/health/ready` | Public | Checks PostgreSQL and Redis connectivity; returns `200` or `503` `application/problem+json` without version/dependency details. |

## Authentication & MFA Endpoints (Phase 3)

| Method | Path                            | Access                 | Notes                                                                                                 |
| ------ | ------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------- |
| `POST` | `/api/v1/auth/register`         | Public                 | Enumeration-safe `202`; sends `EMAIL_VERIFY` outbox email.                                            |
| `POST` | `/api/v1/auth/verify-email`     | Public                 | Consumes 24h one-time token; activates account.                                                       |
| `POST` | `/api/v1/auth/login`            | Public                 | Enumeration-safe; returns `{ mfaRequired: true, mfaToken }` or pre-MFA token if MFA not yet enrolled. |
| `POST` | `/api/v1/auth/login/mfa`        | Public (`mfaToken`)    | Single-use TOTP or recovery code -> access JWT + `__Host-refresh` httpOnly cookie.                    |
| `POST` | `/api/v1/auth/refresh`          | Cookie + CSRF          | Requires `X-Requested-With` + exact `Origin`; rotates token and revokes session on reuse.             |
| `POST` | `/api/v1/auth/logout`           | Auth + CSRF            | Revokes current session.                                                                              |
| `POST` | `/api/v1/auth/logout-all`       | Auth                   | Revokes all active sessions.                                                                          |
| `POST` | `/api/v1/auth/forgot-password`  | Public                 | Enumeration-safe `202`; sends 30m `PASSWORD_RESET` email if active.                                   |
| `POST` | `/api/v1/auth/reset-password`   | Public                 | Consumes reset token; updates Argon2id hash; revokes all sessions.                                    |
| `POST` | `/api/v1/auth/change-password`  | Auth + StepUp          | Verifies current password; revokes other sessions.                                                    |
| `POST` | `/api/v1/auth/step-up`          | Auth                   | Re-verifies TOTP (or password pre-MFA); refreshes `sessions.mfa_at`.                                  |
| `POST` | `/api/v1/me/mfa/setup`          | Auth (pre-MFA allowed) | Returns `otpauthUri` and `qrDataUrl`; stores encrypted TOTP secret.                                   |
| `POST` | `/api/v1/me/mfa/enable`         | Auth (pre-MFA allowed) | Confirms TOTP, provisions wrapped VK in `user_keys`, returns 10 recovery codes once.                  |
| `POST` | `/api/v1/me/mfa/recovery-codes` | Auth + StepUp          | Regenerates 10 recovery codes.                                                                        |
| `POST` | `/api/v1/me/mfa/disable`        | Auth + StepUp          | Disallowed (`403`) for `VERIFIER` and `ADMIN`.                                                        |

## Profile, Sessions, Audit & Admin Endpoints (Phase 4)

| Method               | Path                                          | Access         | Notes                                                                   |
| -------------------- | --------------------------------------------- | -------------- | ----------------------------------------------------------------------- |
| `GET`                | `/api/v1/me`                                  | Auth           | Current user profile (explicit DTO, no secrets).                        |
| `PATCH`              | `/api/v1/me`                                  | Auth (+StepUp) | Updates `fullName`, `phone`, or `waitingPeriodDays` (requires step-up). |
| `GET`                | `/api/v1/me/sessions`                         | Auth           | Cursor-paginated active sessions for caller.                            |
| `DELETE`             | `/api/v1/me/sessions/:id`                     | Auth           | Revokes owned session; returns `404` for foreign/missing session.       |
| `GET`                | `/api/v1/audit`                               | Auth           | Caller's own audit trail (filters + cursor pagination).                 |
| `GET`                | `/api/v1/admin/audit`                         | Admin          | All audit logs with actor/entity/action/date filters.                   |
| `GET`                | `/api/v1/admin/audit/verify`                  | Admin          | Recomputes SHA-256 hash chain; reports first broken link.               |
| `GET`                | `/api/v1/admin/users`                         | Admin          | Paginated user directory.                                               |
| `PATCH`              | `/api/v1/admin/users/:id/status`              | Admin + StepUp | Lock/disable/enable user; cannot modify self; revokes sessions.         |
| `POST / DELETE`      | `/api/v1/admin/users/:id/roles/:role`         | Admin + StepUp | Grant/revoke `VERIFIER`/`ADMIN`; blocks removing own last `ADMIN`.      |
| `GET / POST / PATCH` | `/api/v1/admin/issuers`, `/admin/issuers/:id` | Admin + StepUp | Trusted-issuer registry with SPKI PEM validation.                       |

## Vault & Encrypted Files (Phase 5)

| Method   | Path                               | Access         | Notes                                                                           |
| -------- | ---------------------------------- | -------------- | ------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/asset-categories`         | Auth           | Lookup list of asset categories.                                                |
| `GET`    | `/api/v1/assets`                   | Owner          | Cursor-paginated asset metadata (never secrets).                                |
| `POST`   | `/api/v1/assets`                   | Owner          | Creates asset with server-side envelope-encrypted secret.                       |
| `GET`    | `/api/v1/assets/:id`               | Owner          | Asset metadata + file metadata (`404` if non-owned).                            |
| `PATCH`  | `/api/v1/assets/:id`               | Owner          | Updates metadata and/or re-encrypts secret with fresh DEK/nonce.                |
| `DELETE` | `/api/v1/assets/:id`               | Owner + StepUp | Blocked (`409`) if active releases exist; removes encrypted blobs.              |
| `POST`   | `/api/v1/assets/:id/reveal`        | Owner + StepUp | Decrypts secret (`Cache-Control: no-store`); audited `asset.secret.revealed`.   |
| `POST`   | `/api/v1/assets/:id/files`         | Owner          | Multipart upload; size cap, magic-byte check, malware scan, encrypted at rest.  |
| `GET`    | `/api/v1/assets/:id/files/:fileId` | Owner + StepUp | Decrypts and streams attachment (`attachment`, `nosniff`, `no-store`); audited. |
| `DELETE` | `/api/v1/assets/:id/files/:fileId` | Owner          | Deletes attachment metadata and encrypted blob.                                 |

## Contacts & Release Grants (Phase 6)

| Method   | Path                        | Access         | Notes                                                                      |
| -------- | --------------------------- | -------------- | -------------------------------------------------------------------------- |
| `GET`    | `/api/v1/contacts`          | Owner          | Cursor-paginated contacts list.                                            |
| `POST`   | `/api/v1/contacts`          | Owner          | Creates contact and enqueues `CONTACT_DESIGNATED` outbox notification.     |
| `PATCH`  | `/api/v1/contacts/:id`      | Owner          | Updates owned contact (`404` if foreign).                                  |
| `DELETE` | `/api/v1/contacts/:id`      | Owner          | Blocked (`409`) if claims reference this contact.                          |
| `GET`    | `/api/v1/me/designations`   | Auth           | Owners who designated caller's verified email (never asset secrets/names). |
| `GET`    | `/api/v1/assets/:id/grants` | Owner          | Lists release grants for an owned asset.                                   |
| `POST`   | `/api/v1/assets/:id/grants` | Owner          | Same-owner grant creation (`INCAPACITY` requires `accessDays`).            |
| `PATCH`  | `/api/v1/grants/:id`        | Owner          | Updates grant; blocked (`409`) if referenced by a release.                 |
| `DELETE` | `/api/v1/grants/:id`        | Owner + StepUp | Deletes grant; blocked (`409`) if referenced by a release.                 |

## Claims & Verification (Phase 7)

| Method   | Path                                           | Access            | Notes                                                                                         |
| -------- | ---------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/claims`                               | Claimant          | Creates `DRAFT` claim for caller's verified-email designation (`409` on duplicate open).      |
| `GET`    | `/api/v1/claims`                               | Claimant          | Cursor-paginated claims filed by caller.                                                      |
| `GET`    | `/api/v1/claims/:id`                           | Auth (Scoped)     | Claim details; claimant/verifier see docs & advisory signals; owner sees status without docs. |
| `POST`   | `/api/v1/claims/:id/documents`                 | Claimant          | Multipart PDF/PNG/JPEG upload (`DRAFT`/`NEEDS_INFO`); malware scan, encrypted via KEK.        |
| `DELETE` | `/api/v1/claims/:id/documents/:docId`          | Claimant          | Deletes claim document while claim is in `DRAFT` or `NEEDS_INFO`.                             |
| `POST`   | `/api/v1/claims/:id/submit`                    | Claimant          | Transitions to `SUBMITTED`, enqueues `verify-document` worker job, notifies owner.            |
| `POST`   | `/api/v1/claims/:id/withdraw`                  | Claimant          | Transitions open claim to `WITHDRAWN`.                                                        |
| `GET`    | `/api/v1/verifier/claims`                      | Verifier (SoD)    | Queue prioritizing `UNDER_REVIEW`; excludes claims where caller is owner/claimant/admin.      |
| `GET`    | `/api/v1/verifier/claims/:id`                  | Verifier (SoD)    | Full verification dossier with OCR/QR/signature signals & duplicate-document flags.           |
| `GET`    | `/api/v1/verifier/claims/:id/documents/:docId` | Verifier (SoD)    | Decrypts and streams evidence document (`attachment`, `nosniff`, `no-store`); audited.        |
| `POST`   | `/api/v1/verifier/claims/:id/approve`          | Verifier + StepUp | Approves into `WAITING_PERIOD`, snapshots `waitingPeriodDays`, notifies owner & claimant.     |
| `POST`   | `/api/v1/verifier/claims/:id/reject`           | Verifier + StepUp | Rejects with required note; triggers escalation alert after >= 3 rejections.                  |
| `POST`   | `/api/v1/verifier/claims/:id/request-info`     | Verifier          | Moves `UNDER_REVIEW` -> `NEEDS_INFO` and notifies claimant.                                   |

## Claims & Verification (Phase 7)

| Method   | Path                                           | Access            | Notes                                                                                         |
| -------- | ---------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/claims`                               | Claimant          | Creates `DRAFT` claim for caller's verified-email designation (`409` on duplicate open).      |
| `GET`    | `/api/v1/claims`                               | Claimant          | Cursor-paginated claims filed by caller.                                                      |
| `GET`    | `/api/v1/claims/:id`                           | Auth (Scoped)     | Claim details; claimant/verifier see docs & advisory signals; owner sees status without docs. |
| `POST`   | `/api/v1/claims/:id/documents`                 | Claimant          | Multipart PDF/PNG/JPEG upload (`DRAFT`/`NEEDS_INFO`); malware scan, encrypted via KEK.        |
| `DELETE` | `/api/v1/claims/:id/documents/:docId`          | Claimant          | Deletes claim document while claim is in `DRAFT` or `NEEDS_INFO`.                             |
| `POST`   | `/api/v1/claims/:id/submit`                    | Claimant          | Transitions to `SUBMITTED`, enqueues `verify-document` worker job, notifies owner.            |
| `POST`   | `/api/v1/claims/:id/withdraw`                  | Claimant          | Transitions open claim to `WITHDRAWN`.                                                        |
| `GET`    | `/api/v1/verifier/claims`                      | Verifier (SoD)    | Queue prioritizing `UNDER_REVIEW`; excludes claims where caller is owner/claimant/admin.      |
| `GET`    | `/api/v1/verifier/claims/:id`                  | Verifier (SoD)    | Full verification dossier with OCR/QR/signature signals & duplicate-document flags.           |
| `GET`    | `/api/v1/verifier/claims/:id/documents/:docId` | Verifier (SoD)    | Decrypts and streams evidence document (`attachment`, `nosniff`, `no-store`); audited.        |
| `POST`   | `/api/v1/verifier/claims/:id/approve`          | Verifier + StepUp | Approves into `WAITING_PERIOD`, snapshots `waitingPeriodDays`, notifies owner & claimant.     |
| `POST`   | `/api/v1/verifier/claims/:id/reject`           | Verifier + StepUp | Rejects with required note; triggers escalation alert after >= 3 rejections.                  |
| `POST`   | `/api/v1/verifier/claims/:id/request-info`     | Verifier          | Moves `UNDER_REVIEW` -> `NEEDS_INFO` and notifies claimant.                                   |
