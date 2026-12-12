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
