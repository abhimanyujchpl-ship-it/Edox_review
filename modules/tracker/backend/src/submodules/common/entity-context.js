import { pool } from "../../config/db.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeEntityId(value) {
  return String(value || "").trim();
}

export function readEntityId(req, { fromQuery = true, fromBody = true } = {}) {
  const queryId = fromQuery ? normalizeEntityId(req?.query?.entity_id) : "";
  if (queryId) return queryId;
  const bodyId = fromBody ? normalizeEntityId(req?.body?.entity_id) : "";
  if (bodyId) return bodyId;
  return "";
}

export function ensureEntityId(entityId) {
  const normalized = normalizeEntityId(entityId);
  if (!normalized) {
    const err = new Error("entity_id is required");
    err.status = 400;
    throw err;
  }
  if (!UUID_REGEX.test(normalized)) {
    const err = new Error("entity_id must be a valid UUID");
    err.status = 400;
    throw err;
  }
  return normalized;
}

export function requireEntityId(req, options) {
  const entityId = readEntityId(req, options);
  return ensureEntityId(entityId);
}

function normalizeLicenseIds(input) {
  if (!Array.isArray(input)) return [];
  return input
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0);
}

export async function assertEntityAccess(req, entityId) {
  const normalizedEntityId = ensureEntityId(entityId);
  const accessibleLicenseIds = normalizeLicenseIds(req?.trackerAuth?.accessibleLicenseIds);
  if (!accessibleLicenseIds.length) {
    const err = new Error("No license context available");
    err.status = 403;
    throw err;
  }

  const { rowCount } = await pool.query(
    `SELECT 1
     FROM tracker_entities
     WHERE id = $1
       AND license_id = ANY($2::int[])
     LIMIT 1`,
    [normalizedEntityId, accessibleLicenseIds]
  );

  if (!rowCount) {
    const err = new Error("Entity not accessible for your license");
    err.status = 403;
    throw err;
  }
}

export function createEntityAccessMiddleware(options = { fromQuery: true, fromBody: true }) {
  return async function entityAccessMiddleware(req, _res, next) {
    try {
      const entityId = requireEntityId(req, options);
      await assertEntityAccess(req, entityId);
      next();
    } catch (error) {
      next(error);
    }
  };
}
