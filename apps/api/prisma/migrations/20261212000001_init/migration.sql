-- Phase 1 initial schema migration (3NF, CHECK constraints, partial indexes, triggers, least-privilege roles).
-- Rollback: DROP SCHEMA public CASCADE; CREATE SCHEMA public; (dev/test only; never run in production).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ===== ENUMS =====
CREATE TYPE user_status AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'LOCKED', 'DISABLED');
CREATE TYPE token_purpose AS ENUM ('EMAIL_VERIFY', 'PASSWORD_RESET');
CREATE TYPE relationship_kind AS ENUM ('SPOUSE', 'CHILD', 'PARENT', 'SIBLING', 'OTHER_RELATIVE', 'FRIEND', 'LEGAL_REP');
CREATE TYPE trigger_event AS ENUM ('DEATH', 'INCAPACITY');
CREATE TYPE claim_status AS ENUM ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFO', 'WAITING_PERIOD', 'CONTESTED', 'RELEASED', 'REJECTED', 'WITHDRAWN', 'EXPIRED', 'REVOKED');
CREATE TYPE document_type AS ENUM ('DEATH_CERTIFICATE', 'MEDICAL_CERTIFICATE', 'COURT_ORDER', 'CLAIMANT_ID_PROOF');
CREATE TYPE verification_method AS ENUM ('OCR', 'QR', 'SIGNATURE', 'MANUAL');
CREATE TYPE verification_result AS ENUM ('PASS', 'FAIL', 'INCONCLUSIVE');
CREATE TYPE notification_status AS ENUM ('PENDING', 'SENT', 'FAILED');
CREATE TYPE notification_template AS ENUM (
  'EMAIL_VERIFY',
  'PASSWORD_RESET',
  'NEW_LOGIN',
  'SECURITY_ALERT',
  'CONTACT_DESIGNATED',
  'CLAIM_SUBMITTED_OWNER',
  'CLAIM_UPDATE_CLAIMANT',
  'WAITING_PERIOD_STARTED_OWNER',
  'CLAIM_CONTESTED',
  'RELEASE_AVAILABLE',
  'RELEASE_REVOKED'
);

-- ===== IDENTITY & ACCESS =====
CREATE TABLE roles (
  id   smallint PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE users (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email               text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash       text NOT NULL,
  full_name           text NOT NULL,
  phone               text,
  status              user_status NOT NULL DEFAULT 'PENDING_VERIFICATION',
  email_verified_at   timestamptz,
  failed_login_count  smallint NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until        timestamptz,
  waiting_period_days smallint NOT NULL DEFAULT 7 CHECK (waiting_period_days BETWEEN 3 AND 30),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id smallint NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX idx_user_roles_role ON user_roles(role_id);

CREATE TABLE user_mfa (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc bytea NOT NULL,
  enabled_at timestamptz
);

CREATE TABLE mfa_recovery_codes (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at   timestamptz
);
CREATE INDEX idx_mfa_recovery_user ON mfa_recovery_codes(user_id);

CREATE TABLE sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent text,
  ip         inet,
  mfa_at     timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE refresh_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  issued_at  timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
CREATE INDEX idx_refresh_session ON refresh_tokens(session_id);

CREATE TABLE one_time_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    token_purpose NOT NULL,
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_ott_user ON one_time_tokens(user_id, purpose);

CREATE TABLE user_keys (
  user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  wrapped_vault_key bytea NOT NULL,
  kek_version       smallint NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- ===== VAULT =====
CREATE TABLE asset_categories (
  id   smallint PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL
);

CREATE TABLE assets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id smallint NOT NULL REFERENCES asset_categories(id) ON DELETE RESTRICT,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);
CREATE INDEX idx_assets_owner ON assets(owner_id);
CREATE INDEX idx_assets_category ON assets(category_id);

CREATE TABLE asset_secrets (
  asset_id       uuid PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  ciphertext     bytea NOT NULL,
  wrapped_dek    bytea NOT NULL,
  crypto_version smallint NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE asset_files (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id          uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  original_name     text NOT NULL,
  mime_type         text NOT NULL,
  size_bytes        bigint NOT NULL CHECK (size_bytes > 0),
  storage_key       text NOT NULL UNIQUE,
  ciphertext_sha256 bytea NOT NULL,
  wrapped_dek       bytea NOT NULL,
  crypto_version    smallint NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_asset_files_asset ON asset_files(asset_id);

-- ===== CONTACTS & GRANTS =====
CREATE TABLE contacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  full_name    text NOT NULL,
  email        text NOT NULL CHECK (email = lower(email)),
  relationship relationship_kind NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, email)
);
CREATE INDEX idx_contacts_email ON contacts(email);

CREATE TABLE asset_grants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id    uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  contact_id  uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  trigger     trigger_event NOT NULL,
  delay_days  smallint NOT NULL DEFAULT 0 CHECK (delay_days >= 0),
  access_days smallint CHECK (access_days > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, contact_id, trigger),
  CHECK (trigger = 'DEATH' OR access_days IS NOT NULL)
);
CREATE INDEX idx_grants_contact ON asset_grants(contact_id, trigger);

CREATE OR REPLACE FUNCTION fn_asset_grants_same_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_asset_owner   uuid;
  v_contact_owner uuid;
BEGIN
  SELECT owner_id INTO v_asset_owner FROM assets WHERE id = NEW.asset_id;
  SELECT owner_id INTO v_contact_owner FROM contacts WHERE id = NEW.contact_id;

  IF v_asset_owner IS NULL OR v_contact_owner IS NULL OR v_asset_owner <> v_contact_owner THEN
    RAISE EXCEPTION 'asset_grants cross-owner violation: asset_id (%) and contact_id (%) must belong to the same owner',
      NEW.asset_id, NEW.contact_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_asset_grants_same_owner
  BEFORE INSERT OR UPDATE ON asset_grants
  FOR EACH ROW
  EXECUTE FUNCTION fn_asset_grants_same_owner();

-- ===== CLAIMS & VERIFICATION =====
CREATE TABLE claims (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id             uuid NOT NULL REFERENCES contacts(id) ON DELETE RESTRICT,
  trigger                trigger_event NOT NULL,
  status                 claim_status NOT NULL DEFAULT 'DRAFT',
  submitted_at           timestamptz,
  decided_by             uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at             timestamptz,
  decision_note          text,
  waiting_period_ends_at timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_claims_contact ON claims(contact_id);
CREATE INDEX idx_claims_status ON claims(status, waiting_period_ends_at);
CREATE INDEX idx_claims_decided_by ON claims(decided_by);
CREATE UNIQUE INDEX uq_claims_one_open ON claims(contact_id, trigger)
  WHERE status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'NEEDS_INFO', 'WAITING_PERIOD', 'RELEASED');

CREATE TABLE claim_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id       uuid NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  doc_type       document_type NOT NULL,
  original_name  text NOT NULL,
  mime_type      text NOT NULL,
  size_bytes     bigint NOT NULL CHECK (size_bytes > 0),
  storage_key    text NOT NULL UNIQUE,
  content_sha256 bytea NOT NULL,
  wrapped_dek    bytea NOT NULL,
  crypto_version smallint NOT NULL,
  uploaded_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_claim_docs_claim ON claim_documents(claim_id);
CREATE INDEX idx_claim_docs_hash ON claim_documents(content_sha256);

CREATE TABLE trusted_issuers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL UNIQUE,
  key_alg        text NOT NULL CHECK (key_alg IN ('ED25519', 'ECDSA_P256')),
  public_key_pem text NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE document_verifications (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_document_id uuid NOT NULL REFERENCES claim_documents(id) ON DELETE CASCADE,
  method            verification_method NOT NULL,
  result            verification_result NOT NULL,
  confidence        numeric(4, 3) CHECK (confidence BETWEEN 0 AND 1),
  issuer_id         uuid REFERENCES trusted_issuers(id) ON DELETE SET NULL,
  details           jsonb NOT NULL DEFAULT '{}',
  verified_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((method = 'MANUAL') = (verified_by IS NOT NULL))
);
CREATE INDEX idx_doc_verif_doc ON document_verifications(claim_document_id);
CREATE INDEX idx_doc_verif_issuer ON document_verifications(issuer_id);
CREATE INDEX idx_doc_verif_verified_by ON document_verifications(verified_by);

-- ===== RELEASES & EVIDENCE =====
CREATE TABLE releases (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id       uuid NOT NULL REFERENCES claims(id) ON DELETE RESTRICT,
  asset_grant_id uuid NOT NULL REFERENCES asset_grants(id) ON DELETE RESTRICT,
  available_from timestamptz NOT NULL,
  expires_at     timestamptz,
  revoked_at     timestamptz,
  revoked_reason text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (claim_id, asset_grant_id)
);
CREATE INDEX idx_releases_active ON releases(claim_id, available_from, expires_at);
CREATE INDEX idx_releases_grant ON releases(asset_grant_id);

CREATE TABLE evidence_packages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id     uuid NOT NULL REFERENCES claims(id) ON DELETE RESTRICT,
  storage_key  text NOT NULL UNIQUE,
  sha256       bytea NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_evidence_claim ON evidence_packages(claim_id, generated_at DESC);

-- ===== NOTIFICATIONS (transactional outbox) =====
CREATE TABLE notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_email text NOT NULL,
  template        notification_template NOT NULL,
  payload         jsonb NOT NULL DEFAULT '{}',
  status          notification_status NOT NULL DEFAULT 'PENDING',
  attempts        smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz
);
CREATE INDEX idx_notifications_pending ON notifications(status, created_at) WHERE status = 'PENDING';

-- ===== AUDIT (append-only, hash-chained) =====
CREATE TABLE audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid,
  action        text NOT NULL,
  entity_type   text,
  entity_id     uuid,
  ip            inet,
  user_agent    text,
  metadata      jsonb NOT NULL DEFAULT '{}',
  prev_hash     bytea NOT NULL,
  hash          bytea NOT NULL
);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);
CREATE INDEX idx_audit_actor ON audit_log(actor_user_id, occurred_at);

CREATE OR REPLACE FUNCTION fn_audit_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (% is forbidden)', TG_OP
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_audit_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
  FOR EACH STATEMENT
  EXECUTE FUNCTION fn_audit_append_only();

-- ===== LEAST-PRIVILEGE ROLES (SEC-CONFIG-04) =====
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM app_runtime;
GRANT USAGE ON SCHEMA public TO app_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_log FROM app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;

DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE _prisma_migrations FROM app_runtime;
  END IF;
END
$$;
