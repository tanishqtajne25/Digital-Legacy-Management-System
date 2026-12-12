# ADR 0002: Envelope Encryption Hierarchy and Local Encrypted Storage

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

Digital assets and attachments require confidentiality at rest so a database-only compromise exposes only ciphertext and wrapped keys (`SEC-CRYPTO-03`, `SEC-CRYPTO-06`), while supporting future key rotation and pluggable storage backends (`StorageService`, `KeyWrapper`).

## Decision

1. **Key Hierarchy (`KEK -> VK -> DEK`):**
   - `KEK` is versioned (`KEK_CURRENT_VERSION`, `KEK_V1`) from environment/secret manager, never persisted in PostgreSQL.
   - Each user gets a 32-byte random `VK` upon MFA activation (`user_keys.wrapped_vault_key`).
   - Each `asset_secrets` and `asset_files` row receives a fresh 32-byte random `DEK` wrapped by the owner's `VK`.
   - Every AES-256-GCM encryption uses a fresh 96-bit nonce (`[version:1][nonce:12][ciphertext:n][tag:16]`) and AAD (`purpose|ownerId|entityId`) preventing ciphertext/DEK transplantation across rows or owners.
2. **KEK Rotation Procedure:**
   - Add the new `KEK_Vn` to environment/secret manager, increment `KEK_CURRENT_VERSION`, and run `KeyWrapper.rewrap(...)` over `user_keys` rows (updating `wrapped_vault_key` and `kek_version`) without re-encrypting DEKs or asset payloads.
3. **Storage & Upload Validation:**
   - File blobs are written to `LocalStorageService` behind `StorageService` using random UUID keys (`<uuid>.bin`), verified by magic bytes (`file-type`) and `Scanner` before encryption, and never served statically.

## Consequences

- Database dumps and raw disk blobs reveal zero plaintext secrets or attachments.
- Combined server + KEK compromise exposes vault keys (v1 server-assisted model, documented in `instructions.md` §1.6 & §6.1).
