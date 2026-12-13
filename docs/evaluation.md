# Phase 9 Evaluation & Hardening Report

Measurements captured on **2026-12-13** using [benchmark.ts](file:///C:/Users/HP/Desktop/Btech%20Project/apps/api/scripts/benchmark.ts) (`npx tsx apps/api/scripts/benchmark.ts`) and Vitest v8 coverage (`npx vitest run --coverage`) against local PostgreSQL 16 (`localhost:5433`), Redis 7 (`localhost:6379`), and `LocalStorageService`.

---

## 1. Benchmark Environment

- **OS:** Windows_NT 10.0.26300 (x64)
- **Node.js:** `v24.16.0`
- **CPU:** 13th Gen Intel(R) Core(TM) i5-13420H (12 logical cores)
- **RAM:** 15.64 GiB

---

## 2. Encryption Micro-Benchmarks (`n = 35`, `warmup = 5`)

Same methodology for both algorithms: random 256-bit key, fresh random 96-bit IV/nonce per iteration, 128-bit authentication tag, identical AAD (`asset_secret|owner-bench|entity-bench`), timed with `perf_hooks.performance.now()`.

| Payload Size         | Cipher Suite        | Encrypt (`mean ± SD`) | Encrypt (`min–max`) | Decrypt (`mean ± SD`) | Decrypt (`min–max`) |
| -------------------- | ------------------- | --------------------- | ------------------- | --------------------- | ------------------- |
| `256 B`              | `AES-256-GCM`       | `0.007 ± 0.005 ms`    | `0.004–0.024 ms`    | `0.005 ± 0.003 ms`    | `0.004–0.017 ms`    |
| `256 B`              | `ChaCha20-Poly1305` | `0.006 ± 0.002 ms`    | `0.004–0.014 ms`    | `0.007 ± 0.006 ms`    | `0.004–0.039 ms`    |
| `4,096 B` (`4 KB`)   | `AES-256-GCM`       | `0.010 ± 0.010 ms`    | `0.005–0.058 ms`    | `0.009 ± 0.008 ms`    | `0.005–0.040 ms`    |
| `4,096 B` (`4 KB`)   | `ChaCha20-Poly1305` | `0.010 ± 0.005 ms`    | `0.006–0.029 ms`    | `0.012 ± 0.016 ms`    | `0.006–0.078 ms`    |
| `65,536 B` (`64 KB`) | `AES-256-GCM`       | `0.065 ± 0.014 ms`    | `0.051–0.104 ms`    | `0.061 ± 0.010 ms`    | `0.050–0.083 ms`    |
| `65,536 B` (`64 KB`) | `ChaCha20-Poly1305` | `0.099 ± 0.079 ms`    | `0.055–0.549 ms`    | `0.087 ± 0.018 ms`    | `0.067–0.133 ms`    |

**Observation:** Both authenticated ciphers execute in sub-millisecond latency. On this AES-NI-capable x86-64 CPU, `AES-256-GCM` shows lower average encrypt/decrypt latency and tighter variance at `64 KB` (`0.065 / 0.061 ms` vs `0.099 / 0.087 ms`), validating its choice in `apps/api/src/lib/crypto/`.

---

## 3. End-to-End Claim Pipeline Latency (`n = 30`)

Measures full database + encrypted disk lifecycle: create `DRAFT` claim + upload signed-QR PNG + submit (`uploadAndSubmit`) -> `processVerifyDocumentJob` (decrypt + Ed25519 QR/signature checks + OCR hook) -> `verifierSvc.approveClaim` -> `processWaitingPeriodReleases` (policy engine + `releases` + `pdfkit` EvidencePackage generation) -> `releasesSvc.revealRelease` (unwrap owner VK + decrypt secret).

| Pipeline Stage               | Latency (`mean ± SD`, `n = 30`) | Range (`min–max`)       |
| ---------------------------- | ------------------------------- | ----------------------- |
| `uploadAndSubmit`            | `42.632 ± 11.419 ms`            | `28.900–76.867 ms`      |
| `verifyDocumentJob`          | `21.265 ± 6.631 ms`             | `14.629–45.472 ms`      |
| `verifierApprove`            | `17.724 ± 7.382 ms`             | `12.001–52.694 ms`      |
| `waitingPeriodReleaseAndPdf` | `24.541 ± 9.532 ms`             | `16.350–69.440 ms`      |
| `beneficiaryReveal`          | `12.052 ± 4.256 ms`             | `7.210–25.282 ms`       |
| **Total End-to-End**         | **`119.450 ± 32.850 ms`**       | **`81.730–233.680 ms`** |

---

## 4. Test Coverage & Supply-Chain Scan Summary

- **Test Suite Pass Rate:** `26` test files passed (`17` unit, `9` integration/DB), **`94` tests passed**, `0` failures.
- **V8 Code Coverage (`npx vitest run --coverage`):**
  - **Domain (`apps/api/src/domain/*`):** **`100.00%`** statements / lines / functions across `claim-state-machine.ts`, `policy-engine.ts`, and `verification-scoring.ts` (target `>= 95%`).
  - **Services (`apps/api/src/modules/**/*.service.ts`):** **`81.26%`** aggregate lines / statements (`698/859`) (target `>= 80%`).
  - **Overall `apps/api/src`:** **`88.12%`** lines, **`88.03%`** statements, **`93.90%`** functions.
- **Dependency Audit (`npm audit --omit=dev`):**
  - Upgraded `sharp` to `^0.35.6`, clearing all runtime dependency advisories (`0` runtime high/critical vulnerabilities).
  - Remaining `4 high` transitive advisories belong strictly to the dev-only `prisma@6.19.3` CLI (`@prisma/config` -> `deepmerge-ts`/`effect`), documented in `docs/threat-model.md`.
- **Static / Container Tools Locally:** ESLint (+ `eslint-plugin-security`), strict TypeScript, Prettier, and commitlint are active and clean; `gitleaks` and OWASP ZAP/Trivy container scans run in GitHub CI / Phase 12 production Docker delivery (`trivy`/`gitleaks` CLI binaries not installed locally on Windows).
