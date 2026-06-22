import { randomUUID } from "node:crypto";
import { pool } from "../../../config/db.js";
import { validateEntityPayload } from "../validators/entityValidator.js";

function mapEntity(row) {
  return {
    id: row.id,
    license_id: Number(row.license_id),
    entity_name: row.entity_name,
    entity_code: row.entity_code || "",
    financial_year: row.financial_year || "",
    status: row.status || "active",
    created_by: row.created_by ? Number(row.created_by) : null,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export async function listEntities({ status, licenseId } = {}) {
  const normalizedLicenseId = Number(licenseId);
  if (!Number.isInteger(normalizedLicenseId) || normalizedLicenseId <= 0) {
    const err = new Error("license_id context is required");
    err.status = 400;
    throw err;
  }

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
