const pool = require('../config/database');

const CLIENT_ID_KEYS = ['clientId', 'client_id'];

function toPositiveInt(value) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

function findClientIdInObject(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of CLIENT_ID_KEYS) {
    const parsed = toPositiveInt(obj[key]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function resolveClientId(req) {
  return (
    findClientIdInObject(req.params) ??
    findClientIdInObject(req.body) ??
    findClientIdInObject(req.query)
  );
}

async function userHasClientAccess(clientId, userId) {
  const access = await pool.query(
    `SELECT c.id
       FROM clients c
       JOIN workspace_members wm ON wm.workspace_id = c.workspace_id
      WHERE c.id = $1
        AND wm.user_id = $2
      LIMIT 1`,
    [clientId, userId]
  );
  return access.rows.length > 0;
}

async function gatewayHasClientAccess(clientId, platformContext) {
  const workspaceId = toPositiveInt(platformContext?.workspaceId);
  const companyId = toPositiveInt(platformContext?.companyId);
  if (!workspaceId && !companyId) return false;

  const params = [clientId];
  let query = `SELECT id FROM clients WHERE id = $1`;
  if (workspaceId) {
    params.push(workspaceId);
    query += ` AND workspace_id = $${params.length}`;
  }
  if (companyId) {
    params.push(companyId);
    query += ` AND id = $${params.length}`;
  }
  query += ' LIMIT 1';
  const access = await pool.query(query, params);
  return access.rows.length > 0;
}

function enforceClientAccess() {
  return async (req, res, next) => {
    try {
      const clientId = resolveClientId(req);
      if (!clientId) return next();

      if (req.trustedGateway) {
        const allowed = await gatewayHasClientAccess(clientId, req.platformContext || null);
        if (!allowed) {
          return res.status(403).json({ success: false, message: 'Access denied for client scope.' });
        }
        return next();
      }

      const userId = toPositiveInt(req.user?.id);
      if (!userId) {
        return res.status(401).json({ success: false, message: 'User context is missing.' });
      }

      const allowed = await userHasClientAccess(clientId, userId);
      if (!allowed) {
        return res.status(403).json({ success: false, message: 'Access denied for client scope.' });
      }
      return next();
    } catch (error) {
      console.error('Client access middleware error:', error);
      return res.status(500).json({ success: false, message: 'Failed to validate client scope.' });
    }
  };
}

module.exports = {
  enforceClientAccess,
  resolveClientId,
  userHasClientAccess,
  gatewayHasClientAccess,
};
