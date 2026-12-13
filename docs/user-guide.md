# User Guide

Role-by-role guide to operating the Digital Legacy Management Platform.

## 1. Registration, Email Verification & Mandatory MFA (All Users)

1. Open `/register`, enter your name, verified email, optional phone, and a strong passphrase (minimum 12 characters; password manager paste is enabled).
2. Open the verification link sent to your email (`/verify-email?token=...`).
3. Sign in at `/login` -> you are automatically guided to `/mfa-setup` to scan the TOTP QR code with an authenticator app and provision your personal Vault Key (`VK`).
4. **Save the 10 single-use recovery codes** shown once before entering `/dashboard`.

---

## 2. Vault Owner Workflows

- **Create Digital Assets (`/vault/new`):** Pick a category, enter a **non-sensitive label** (asset names are navigation labels, not encrypted), and add structured encrypted fields or a secure note.
- **Inspect Secrets & Attachments (`/vault/:id`):**
  - Click **Reveal Secret (MFA)** -> complete TOTP step-up (`StepUpDialog`) -> decrypted data renders for **30 seconds** before masking automatically. Copying clears the clipboard after **30 seconds**.
  - Upload encrypted file attachments (magic-byte verified and stored per-file with a unique DEK).
- **Contacts & Release Rules (`/contacts` & `/vault/:id`):**
  - Add beneficiaries/guardians using their verified email addresses under `/contacts`.
  - Inside any asset detail page (`/vault/:id`), create `DEATH` (permanent or delayed) or `INCAPACITY` (mandatory `accessDays` duration) release grants.
- **Waiting Period Policy (`/settings/policy`):** Configure your mandatory contest window (3–30 days; default 7 days) under TOTP step-up.
- **Security Alerts & Contest (`/alerts`):** Any claim approved against your vault sends an email alert and appears in `/alerts`. Signing in with full TOTP MFA **automatically contests** pending waiting-period claims and revokes active incapacity releases; you may also contest or revoke manually at `/alerts`.

---

## 3. Beneficiary / Guardian (Claimant) Workflows

1. Open **Designations** (`/designations`) to see vault owners who matched your verified email address (no asset names or secrets are disclosed beforehand).
2. Click **Start Claim** (`/claims/new`), choose the trigger (`DEATH` or `INCAPACITY`), and create a `DRAFT` claim.
3. Upload official PDF/PNG/JPEG supporting documents (`/claims/:id`) and click **Submit for Review**.
4. Track progress on the **Claim Lifecycle Timeline**: automated OCR/QR/signature verification -> Verifier review (`UNDER_REVIEW` or `NEEDS_INFO`) -> Mandatory Owner Waiting Period -> `RELEASED`.
5. Once `RELEASED`, open **Released Assets** (`/releases` and `/releases/:id`) to decrypt unlocked assets and attachments under TOTP step-up, and download the signed **Evidence Package PDF** from `/claims/:id`.

---

## 4. Independent Verifier Workflows (`VERIFIER` Role)

- Open **Verifier Queue** (`/verifier/queue`) to review `UNDER_REVIEW` dossiers (conflict-of-interest checks block reviewing claims where you are owner, claimant, or admin).
- Inspect the advisory signal summary (`STRONG_PASS`, `NEEDS_REVIEW`, `FLAGGED`), duplicate-document flags, and decrypted document downloads (`/verifier/claims/:id`).
- Decide under TOTP step-up: **Approve** (starts owner waiting period), **Reject** (requires a verification note; repeated rejections alert admins), or **Request More Info** (`NEEDS_INFO`).

---

## 5. Administrator Workflows (`ADMIN` Role)

- **User & Role Management (`/admin/users`):** Search users, enable/lock/disable accounts, or grant/revoke `VERIFIER` and `ADMIN` roles under step-up MFA (cannot remove own last admin role or lock self).
- **Trusted Issuer Registry (`/admin/issuers`):** Register Ed25519 or ECDSA P-256 SPKI public keys used by signature verification on submitted documents.
- **System Audit & Hash-Chain Verification (`/admin/audit`):** Inspect global append-only audit logs and click **Verify Hash Chain** to confirm every `prev_hash -> hash` link from genesis.
