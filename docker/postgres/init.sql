-- Bootstrap roles and databases for local development and integration testing.
-- Synthetic dev-only credentials; production uses secret-managed roles.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_migrator') THEN
    CREATE ROLE app_migrator WITH LOGIN CREATEDB CREATEROLE PASSWORD 'dev_migrator_password';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD 'dev_runtime_password';
  END IF;
END
$$;

SELECT 'CREATE DATABASE legacy_dev OWNER app_migrator'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'legacy_dev')\gexec

SELECT 'CREATE DATABASE legacy_test OWNER app_migrator'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'legacy_test')\gexec

\connect legacy_dev
CREATE EXTENSION IF NOT EXISTS pgcrypto;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO app_migrator;
GRANT USAGE ON SCHEMA public TO app_runtime;

\connect legacy_test
CREATE EXTENSION IF NOT EXISTS pgcrypto;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO app_migrator;
GRANT USAGE ON SCHEMA public TO app_runtime;
