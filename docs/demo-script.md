# Viva & Demo Presentation Script

Duration: ~8–10 minutes live walkthrough across Owner, Beneficiary, Guardian, Verifier, and Admin roles.

---

## Preparation (Before Presenting)

1. Ensure services are up: `docker compose up -d`
2. Run migrations & synthetic seed: `npm run db:migrate && npm run db:seed` (note the printed dev passwords or register fresh synthetic demo accounts during the demo).
3. Start API (`npm run dev`), Worker (`npm run worker --workspace=@legacy/api`), and Web (`npm run dev:web`).
4. Open Mailpit (`http://localhost:8025`) in a side tab to show real outbox notifications without external SMTP.

---

## Part 1: Owner Setup & Encrypted Vault (`~2 min`)

1. Sign in as **Owner** (`owner@legacy.example`, complete TOTP MFA).
2. Point out **Dashboard** (`/dashboard`): category donut chart, designated contacts, and waiting-period policy (`7 Days`).
3. Visit `/vault/new`: highlight the privacy warning banner ("Asset names are unencrypted navigation labels — keep secrets inside encrypted payload only"). Create a sample **HDFC Demat Reference** with structured fields.
4. Open the created asset (`/vault/:id`): show secrets are masked by default; click **Reveal Secret (MFA)** -> complete TOTP `StepUpDialog` -> note 30s auto-hide countdown (`SEC-WEB-04`).
5. Inspect `/contacts` and attach both a **DEATH** grant (Beneficiary) and a **30-day INCAPACITY** grant (Guardian) cleanly.

---

## Part 2: Death Claim -> Verification -> Waiting Period -> Release (`~4 min`)

1. Sign in (in an Incognito window) as **Beneficiary** (`beneficiary@legacy.example`).
2. Visit `/designations` -> emphasize **zero-leak privacy** (Beneficiary sees who designated them, NOT asset names or balances).
3. Click **Start Claim**, select **DEATH**, upload a signed-QR synthetic certificate PNG, and click **Submit for Review**.
4. Explain that BullMQ `verify-document` worker decrypts the KEK-wrapped document in memory and runs OCR + QR + Ed25519 signature verification against `trusted_issuers` — results are **advisory only**.
5. Sign in as **Verifier** (`verifier@legacy.example`) at `/verifier/queue` -> open the dossier (`/verifier/claims/:id`), inspect verification badges, click **Approve Claim (+StepUp)** -> claim enters `WAITING_PERIOD`.
6. Show Mailpit email alerting the Owner (`CLAIM_WAITING_PERIOD`). Advance/complete the waiting period to show **Released Assets** (`/releases/:id`), decrypt the released payload under Beneficiary `+StepUp`, and download the **Legal Evidence Package PDF**.

---

## Part 3: Incapacity Auto-Contest & Tamper-Evident Audit (`~2 min`)

1. Sign in as **Guardian** and submit an **INCAPACITY** claim approved into `WAITING_PERIOD`.
2. Sign back in as the living **Owner** with full TOTP MFA -> open **Security Alerts** (`/alerts`) -> demonstrate the claim automatically froze to **`CONTESTED`** (`handleOwnerMfaPresence`) and alerted Admins.
3. Sign in as **Admin** (`admin@legacy.example`) at `/admin/audit` -> click **Verify Hash Chain** to show `Hash Chain Intact` across all immutable `audit_log` records.

---

## Key Architecture & Honest Limitations Summary (For Viva Q&A)

- Refer to `docs/architecture.md`, `docs/evaluation.md` (benchmark latency + coverage stats), `docs/threat-model.md`, and `README.md` Section "Honest Limitations".
