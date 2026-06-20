-- Lower / No Deduction unified table migration
CREATE TABLE IF NOT EXISTS lower_no_deduction (
    id SERIAL PRIMARY KEY,
    entity_id INTEGER NOT NULL,
    deductee_id INTEGER NOT NULL,
    pan VARCHAR(16) NOT NULL,
    financial_year VARCHAR(16) NOT NULL,
    certificate_number VARCHAR(128) NOT NULL,
    validation_status VARCHAR(32) NOT NULL DEFAULT 'pending',
    validity_status VARCHAR(32) NOT NULL DEFAULT 'unknown',
    remarks TEXT NOT NULL DEFAULT '',
    created_by VARCHAR(120) NOT NULL DEFAULT 'system',
    updated_by VARCHAR(120) NOT NULL DEFAULT 'system',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_lower_no_deduction_entity_pan_fy_cert
    ON lower_no_deduction (entity_id, pan, financial_year, certificate_number);

CREATE INDEX IF NOT EXISTS ix_lower_no_deduction_entity_pan_fy
    ON lower_no_deduction (entity_id, pan, financial_year);
