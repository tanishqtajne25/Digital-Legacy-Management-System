# ADR 0001: Technology Stack and Monorepo Architecture

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

The Secure Digital Legacy Management Platform requires strict type safety, relational integrity (3NF with cross-table triggers, partial unique indexes, and append-only audit constraints), server-side envelope encryption, background job scheduling, and a shared validation contract between the backend API and the React frontend.

## Decision

1. **Architecture:** Modular monolith organised as an npm workspaces monorepo (`apps/api`, `apps/web`, `packages/shared`) with TypeScript (`strict: true`, ESM).
2. **Backend:** Node.js + Express 5 + PostgreSQL 16 (via Prisma + raw-SQL migrations for triggers, partial indexes, CHECK constraints, and least-privilege roles) + Redis/BullMQ.
3. **Shared contracts:** Zod schemas, DTO types, and stable error codes live once in `packages/shared`.
4. **Frontend:** React + Vite + TypeScript + Tailwind CSS + TanStack Query + React Hook Form.
5. **Testing & Quality:** Vitest (unit + integration), ESLint (`typescript-eslint` + `eslint-plugin-security`), Prettier, Husky + lint-staged, commitlint, and gitleaks.

## Consequences

- Single source of truth for validation and error codes reduces drift between API and frontend.
- PostgreSQL enforces domain invariants at the database layer (`app_migrator` vs `app_runtime`, triggers, partial unique indexes) in addition to service-layer checks.
- Report/Review 1 slides referencing MERN must be updated to reflect the PERN stack.
