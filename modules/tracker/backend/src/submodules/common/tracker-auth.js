import { createHash } from "node:crypto";
import { pool } from "../../config/db.js";

const ENTITY_MANAGER_ROLES = new Set(["license_owner", "admin", "super_admin"]);

function parsePositiveInt(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeRole(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}

function extractBearerToken(req) {
  const header = String(req?.headers?.authorization || "").trim();
  if (!header) return "";
  const [scheme, token] = header.split(" ", 2);
  if (String(scheme || "").toLowerCase() !== "bearer") return "";
  return String(token || "").trim();
}

async function fetchSessionUser(token) {
  const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
  const { rows } = await pool.query(
    `SELECT
       s.user_id,
       u.username,
       u.email,
       u.role,
       u.is_active
     FROM user_sessions s
     INNER JOIN global_users u
       ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > NOW()
     LIMIT 1`,
    [tokenHash]
  );
  return rows[0] || null;
}

async function fetchAccessibleLicenses(userId) {
  const { rows } = await pool.query(
    `SELECT
       wua.workspace_id::int AS license_id,
       wl.license_name,
       wl.owner_username
     FROM workspace_user_access wua
     INNER JOIN workspace_licenses wl
       ON wl.id = wua.workspace_id
     WHERE wua.user_id = $1
       AND wua.is_active = TRUE
       AND wl.is_active = TRUE
     ORDER BY wua.workspace_id ASC`,
    [userId]
  );
  return rows;
}

function resolveSelectedLicense(licenses, requestedLicenseId) {
  if (!licenses.length) return null;
  if (!requestedLicenseId) return licenses[0];
  return licenses.find((item) => Number(item.license_id) === Number(requestedLicenseId)) || null;
}

export async function resolveTrackerAuthContext(req) {
  const token = extractBearerToken(req);
  if (!token) {
    const err = new Error("Not authenticated");
    err.status = 401;
    throw err;
  }

  const userRow = await fetchSessionUser(token);
  if (!userRow) {
    const err = new Error("Invalid or expired session");
    err.status = 401;
    throw err;
  }
  if (!userRow.is_active) {
    const err = new Error("User account is inactive");
    err.status = 403;
    throw err;
  }

  const accessibleLicenses = await fetchAccessibleLicenses(userRow.user_id);
  if (!accessibleLicenses.length) {
    const err = new Error("No active license access found for this user");
    err.status = 403;
    throw err;
  }

  const requestedLicenseId = parsePositiveInt(req?.headers?.["x-license-id"]);
  const selectedLicense = resolveSelectedLicense(accessibleLicenses, requestedLicenseId);
  if (requestedLicenseId && !selectedLicense) {
    const err = new Error("Requested license is not accessible");
    err.status = 403;
    throw err;
  }

  const normalizedRole = normalizeRole(userRow.role);
  const normalizedUsername = normalizeUsername(userRow.username);
  const isLicenseOwner = normalizeUsername(selectedLicense?.owner_username) === normalizedUsername;
  const canManageEntities = ENTITY_MANAGER_ROLES.has(normalizedRole) || isLicenseOwner;

  return {
    userId: Number(userRow.user_id),
    username: String(userRow.username || ""),
    email: String(userRow.email || ""),
    role: String(userRow.role || ""),
    normalizedRole,
    licenseId: Number(selectedLicense.license_id),
    licenseName: String(selectedLicense.license_name || ""),
    isLicenseOwner,
    canManageEntities,
    accessibleLicenseIds: accessibleLicenses.map((item) => Number(item.license_id)).filter((item) => Number.isInteger(item) && item > 0)
  };
}

export async function requireTrackerAuthContext(req, _res, next) {
  try {
    if (req.trackerAuth) {
      next();
      return;
    }
    req.trackerAuth = await resolveTrackerAuthContext(req);
    next();
  } catch (error) {
    next(error);
  }
}

export function requireEntityManagementPermission(req) {
  const canManage = Boolean(req?.trackerAuth?.canManageEntities);
  if (!canManage) {
    const err = new Error("Only license owner/admin can manage entities");
    err.status = 403;
    throw err;
  }
}
