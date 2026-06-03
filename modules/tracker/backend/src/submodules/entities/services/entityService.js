import { randomUUID } from "node:crypto";
import { pool } from "../../../config/db.js";
import { validateEntityPayload } from "../validators/entityValidator.js";

let companySyncSchemaReady = false;

function mapEntity(row) {
  return {
    id: row.id,
    license_id: Number(row.license_id),
    platform_company_id: row.platform_company_id ? Number(row.platform_company_id) : null,
    entity_name: row.entity_name,
    entity_code: row.entity_code || "",
    financial_year: row.financial_year || "",
    status: row.status || "active",
    created_by: row.created_by ? Number(row.created_by) : null,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

async function ensureCompanyBackedTrackerEntities(licenseId) {
  const normalizedLicenseId = Number(licenseId);
  if (!Number.isInteger(normalizedLicenseId) || normalizedLicenseId <= 0) return;

  if (!companySyncSchemaReady) {
    await pool.query(`
      ALTER TABLE tracker_entities
        ADD COLUMN IF NOT EXISTS platform_company_id INTEGER
    `);

    await pool.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name = 'companies'
        ) AND NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'fk_tracker_entities_platform_company'
        ) THEN
          ALTER TABLE tracker_entities
            ADD CONSTRAINT fk_tracker_entities_platform_company
            FOREIGN KEY (platform_company_id)
            REFERENCES companies(id)
            ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tracker_entities_license_platform_company
      ON tracker_entities (license_id, platform_company_id)
      WHERE platform_company_id IS NOT NULL
    `);
    companySyncSchemaReady = true;
  }

  await pool.query(
    `
    UPDATE tracker_entities te
    SET platform_company_id = c.id,
        entity_code = COALESCE(NULLIF(te.entity_code, ''), c.entity_code),
        status = CASE WHEN c.is_active IS TRUE THEN 'active' ELSE 'inactive' END,
        updated_at = NOW()
    FROM companies c
    WHERE te.license_id = c.workspace_id
      AND te.license_id = $1
      AND te.platform_company_id IS NULL
      AND LOWER(TRIM(te.entity_name)) = LOWER(TRIM(c.display_name))
      AND NOT EXISTS (
        SELECT 1
        FROM tracker_entities existing
        WHERE existing.license_id = te.license_id
          AND existing.platform_company_id = c.id
      )
    `,
    [normalizedLicenseId]
  );

  await pool.query(
    `
    INSERT INTO tracker_entities (
      id,
      license_id,
      platform_company_id,
      entity_name,
      entity_code,
      financial_year,
      status,
      created_by,
      created_at,
      updated_at
    )
    SELECT
      (
        SUBSTR(h.hash_value, 1, 8) || '-' ||
        SUBSTR(h.hash_value, 9, 4) || '-' ||
        '4' || SUBSTR(h.hash_value, 14, 3) || '-' ||
        'a' || SUBSTR(h.hash_value, 18, 3) || '-' ||
        SUBSTR(h.hash_value, 21, 12)
      )::uuid AS id,
      c.workspace_id AS license_id,
      c.id AS platform_company_id,
      c.display_name AS entity_name,
      c.entity_code,
      '',
      CASE WHEN c.is_active IS TRUE THEN 'active' ELSE 'inactive' END,
      NULL,
      NOW(),
      NOW()
    FROM companies c
    CROSS JOIN LATERAL (
      SELECT MD5('tracker-company:' || c.workspace_id::text || ':' || c.id::text) AS hash_value
    ) h
    WHERE c.workspace_id = $1
      AND NOT EXISTS (
        SELECT 1
        FROM tracker_entities te
        WHERE te.license_id = c.workspace_id
          AND te.platform_company_id = c.id
      )
    `,
    [normalizedLicenseId]
  );

  await pool.query(
    `
    UPDATE tracker_entities te
    SET entity_name = c.display_name,
        entity_code = c.entity_code,
        status = CASE WHEN c.is_active IS TRUE THEN 'active' ELSE 'inactive' END,
        updated_at = NOW()
    FROM companies c
    WHERE te.license_id = $1
      AND te.platform_company_id = c.id
      AND c.workspace_id = $1
      AND (
        te.entity_name IS DISTINCT FROM c.display_name
        OR te.entity_code IS DISTINCT FROM c.entity_code
        OR te.status IS DISTINCT FROM CASE WHEN c.is_active IS TRUE THEN 'active' ELSE 'inactive' END
      )
    `,
    [normalizedLicenseId]
  );
}

export async function listEntities({ status, licenseId } = {}) {
  const normalizedLicenseId = Number(licenseId);
  if (!Number.isInteger(normalizedLicenseId) || normalizedLicenseId <= 0) {
    const err = new Error("license_id context is required");
    err.status = 400;
    throw err;
  }

  await ensureCompanyBackedTrackerEntities(normalizedLicenseId);

  const normalizedStatus = String(status || "").trim().toLowerCase();
  if (normalizedStatus && normalizedStatus !== "all") {
    const { rows } = await pool.query(
      `SELECT *
       FROM tracker_entities
       WHERE license_id = $1
         AND lower(trim(coalesce(status, ''))) = $2
       ORDER BY entity_name ASC`,
      [normalizedLicenseId, normalizedStatus]
    );
    return rows.map(mapEntity);
  }

  const { rows } = await pool.query(
    `SELECT *
     FROM tracker_entities
     WHERE license_id = $1
     ORDER BY entity_name ASC`,
    [normalizedLicenseId]
  );
  return rows.map(mapEntity);
}

export async function createEntity(payload, authContext) {
  const normalized = validateEntityPayload(payload, { partial: false });
  const id = randomUUID();
  const licenseId = Number(authContext?.licenseId);
  const createdBy = Number(authContext?.userId);
  if (!Number.isInteger(licenseId) || licenseId <= 0) {
    const err = new Error("license_id context is required");
    err.status = 400;
    throw err;
  }

  const { rows } = await pool.query(
    `INSERT INTO tracker_entities (id, license_id, entity_name, entity_code, financial_year, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      id,
      licenseId,
      normalized.entity_name,
      normalized.entity_code,
      normalized.financial_year,
      normalized.status,
      Number.isInteger(createdBy) && createdBy > 0 ? createdBy : null
    ]
  );
  return mapEntity(rows[0]);
}

export async function updateEntity(id, payload, authContext) {
  const normalized = validateEntityPayload(payload, { partial: true });
  const licenseId = Number(authContext?.licenseId);
  if (!Number.isInteger(licenseId) || licenseId <= 0) {
    const err = new Error("license_id context is required");
    err.status = 400;
    throw err;
  }

  const existing = await pool.query(
    `SELECT *
     FROM tracker_entities
     WHERE id = $1
       AND license_id = $2
     LIMIT 1`,
    [id, licenseId]
  );
  if (!existing.rows[0]) {
    const err = new Error("Entity not found");
    err.status = 404;
    throw err;
  }

  const current = existing.rows[0];
  const next = {
    entity_name: Object.prototype.hasOwnProperty.call(normalized, "entity_name") ? normalized.entity_name : current.entity_name,
    entity_code: Object.prototype.hasOwnProperty.call(normalized, "entity_code") ? normalized.entity_code : current.entity_code,
    financial_year: Object.prototype.hasOwnProperty.call(normalized, "financial_year") ? normalized.financial_year : current.financial_year,
    status: Object.prototype.hasOwnProperty.call(normalized, "status") ? normalized.status : current.status
  };

  const { rows } = await pool.query(
    `UPDATE tracker_entities
     SET entity_name = $2,
         entity_code = $3,
         financial_year = $4,
         status = $5,
         updated_at = NOW()
     WHERE id = $1
       AND license_id = $6
     RETURNING *`,
    [id, next.entity_name, next.entity_code, next.financial_year, next.status, licenseId]
  );

  return mapEntity(rows[0]);
}

export async function deactivateEntity(id, authContext) {
  const licenseId = Number(authContext?.licenseId);
  if (!Number.isInteger(licenseId) || licenseId <= 0) {
    const err = new Error("license_id context is required");
    err.status = 400;
    throw err;
  }

  const { rows } = await pool.query(
    `UPDATE tracker_entities
     SET status = 'inactive',
         updated_at = NOW()
     WHERE id = $1
       AND license_id = $2
     RETURNING *`,
    [id, licenseId]
  );

  if (!rows[0]) {
    const err = new Error("Entity not found");
    err.status = 404;
    throw err;
  }

  return mapEntity(rows[0]);
}
