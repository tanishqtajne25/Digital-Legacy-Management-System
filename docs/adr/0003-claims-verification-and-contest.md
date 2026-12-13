# ADR 0003: Claims Verification Encryption & Owner MFA Auto-Contest

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

1. **Claim Evidence Access:** Asset vault items (`asset_secrets`, `asset_files`) are encrypted with DEKs wrapped by the owner's `VK`. Claim evidence (`claim_documents`, e.g., death or medical certificates) is uploaded by a claimant and must be inspected asynchronously by the background `verify-document` worker (`OCR`, `QR`, `SIGNATURE`) and by any independent human `VERIFIER` under Separation of Duties (`SEC-AUTHZ-04`).
2. **Waiting Period Safety (`instructions.md` §6.2):** After verifier approval, claims enter a mandatory waiting period (`3–30` days, snapshotted at approval). If a living owner authenticates during that period—or during an active `INCAPACITY` release—the platform needs an immediate safeguard against fraudulent or premature access.

## Decisions

1. **Wrap Claim Document DEKs Directly with `KEK` (`purpose: 'claim_doc'`):**
   - Each uploaded claim document gets a fresh 32-byte random DEK encrypted with AES-256-GCM (`ownerId: claimId`, `entityId: docId`), with the DEK wrapped by the platform `KEK` via `encryptWithKek` / `decryptWithKek`.
   - This avoids coupling claim processing to a claimant's `VK`, preserves zero-plaintext database/storage at rest (`SEC-CRYPTO-06`, `SEC-FILE-06`), and guarantees only authorized claimants/verifiers (`canActAsClaimVerifier`) can stream evidence.
2. **Auto-Contest & Auto-Revoke on Owner Full-MFA Login:**
   - Completing `POST /api/v1/auth/login/mfa` executes `handleOwnerMfaPresence` inside the login transaction (`AuthService.loginMfa` -> `onFullMfaLogin`).
   - Any `WAITING_PERIOD` claim against that owner transitions immediately to terminal `CONTESTED` (notifying owner, claimant, and all active admins and auditing `claim.auto_contested`).
   - Any active `RELEASED` `INCAPACITY` claim against that owner transitions immediately to `REVOKED`, setting `revoked_at` on its materialized releases and auditing `claim.auto_revoked`.

## Consequences

- **Positive:** Background OCR/QR workers and human verifiers work cleanly without sharing vault keys; a living owner merely signing in with TOTP MFA stops fraudulent death or lingering incapacity access atomically.
- **Trade-off / Refinement Path:** A legitimate proxy using the owner's credentials + TOTP would trigger contestation; future versions could require an explicit owner confirmation prompt if multi-device sharing is ever permitted, though the platform prohibits credential sharing.
