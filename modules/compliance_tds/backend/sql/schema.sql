-- Reference schema (Prisma is the source of truth).
-- This is provided to satisfy the "Database schema (SQL)" requirement.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Enums (as text in plain SQL reference)
-- company_roles: ADMIN / ACCOUNTANT / VIEWER
-- upload_source_type: BOOKS / FORM26AS
-- recon_status: MATCHED / AMOUNT_MISMATCH / SECTION_MISMATCH / PAN_MISMATCH / NOT_REFLECTED / EXTRA_IN_26AS

CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  email text NOT NULL UNIQUE,
  name text,
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE company_memberships (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'VIEWER',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, company_id)
);

CREATE TABLE upload_batches (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_type text NOT NULL,
  filename text NOT NULL,
  status text NOT NULL DEFAULT 'PROCESSING',
  rows_total int NOT NULL DEFAULT 0,
  rows_inserted int NOT NULL DEFAULT 0,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE books_tds (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  upload_batch_id uuid NOT NULL REFERENCES upload_batches(id) ON DELETE CASCADE,
  pan text NOT NULL,
  tan text NOT NULL,
  deductor_name text,
  section text NOT NULL,
  amount_paid numeric(15,2) NOT NULL,
  tds_deducted numeric(15,2) NOT NULL,
  tds_deposited numeric(15,2),
  txn_date date,
  period_key text NOT NULL,
  raw_row jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE form26as_tds (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  upload_batch_id uuid NOT NULL REFERENCES upload_batches(id) ON DELETE CASCADE,
  pan text NOT NULL,
  tan text NOT NULL,
  deductor_name text,
  section text NOT NULL,
  amount_paid numeric(15,2) NOT NULL,
  tds_deducted numeric(15,2) NOT NULL,
  tds_deposited numeric(15,2),
  credit_date date,
  period_key text NOT NULL,
  raw_row jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_by_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'QUEUED',
  tolerance_paise int NOT NULL DEFAULT 1000,
  from_date date,
  to_date date,
  stats jsonb,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);

CREATE TABLE reconciliation_results (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  run_id uuid NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
  books_id uuid REFERENCES books_tds(id) ON DELETE SET NULL,
  form26as_id uuid REFERENCES form26as_tds(id) ON DELETE SET NULL,
  status text NOT NULL,
  amount_diff numeric(15,2),
  reason text,
  resolved boolean NOT NULL DEFAULT false,
  resolved_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  comment text,
  follow_up_required boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text,
  entity_id text,
  meta jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_books_lookup ON books_tds(company_id, tan, pan, section, period_key);
CREATE INDEX idx_form_lookup  ON form26as_tds(company_id, tan, pan, section, period_key);
CREATE INDEX idx_runs_status  ON reconciliation_runs(company_id, status, created_at);
CREATE INDEX idx_results_run  ON reconciliation_results(run_id, status);

