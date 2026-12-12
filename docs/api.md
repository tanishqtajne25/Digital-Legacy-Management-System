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
