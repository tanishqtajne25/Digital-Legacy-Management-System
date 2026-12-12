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
