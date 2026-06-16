const pool = require('../config/database');

function readHeader(req, key) {
  const value = req.headers[key];
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return String(value || '').trim();
}

function parsePositiveInt(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const direct = Number(raw);
  if (Number.isInteger(direct) && direct > 0) return direct;
  const match = raw.match(/(\d+)/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function sanitizeDisplayName(value, fallback) {
  const txt = String(value || '').trim();
  return txt || fallback;
}

function normalizeGstin(value) {
  const txt = String(value || '').trim().toUpperCase();
  if (!txt) return null;
  if (!/^[0-9A-Z]{15}$/.test(txt)) return null;
  return txt;
}

function normalizeWorkspaceRole(value) {
  const role = String(value || '').trim().toLowerCase();
  if (role === 'owner') return 'owner';
  if (role === 'admin' || role === 'super_admin') return 'admin';
  if (role === 'editor' || role === 'accountant' || role === 'finance' || role === 'manager') return 'editor';
  return 'viewer';
}

function toEmailLocalToken(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'user';
}

function isTrustedGatewayRequest(req) {
  const expected = String(
    process.env.TRUSTED_GATEWAY_TOKEN ||
      process.env.COMPLIANCE_GST_GATEWAY_TOKEN ||
      'change-me-gst-gateway-token'
  ).trim();
  if (!expected) return false;
  const provided = readHeader(req, 'x-platform-gateway-token');
  return Boolean(provided) && provided === expected;
}

async function syncSequence(db, tableName, columnName) {
  await db.query(
    `
      SELECT setval(
        pg_get_serial_sequence($1, $2),
        GREATEST(COALESCE((SELECT MAX(${columnName}) FROM ${tableName}), 1), 1),
        true
      )
    `,
    [tableName, columnName]
  );
}

function supportsWorkspaceOnlyContext(req) {
  const paths = [req.path, req.originalUrl, req.baseUrl, `${req.baseUrl || ''}${req.path || ''}`]
    .map((value) =>
      String(value || '')
        .toLowerCase()
        .replace(/\/+$/, '')
    )
    .filter(Boolean);
  return paths.some((path) => path.endsWith('/platform/entities'));
}

async function ensureGatewayTenantContext(req) {
  const workspaceId = parsePositiveInt(readHeader(req, 'x-workspace-id'));
  const clientId = parsePositiveInt(readHeader(req, 'x-company-id'));
  const allowWorkspaceOnly = supportsWorkspaceOnlyContext(req);
  if (!workspaceId || (!clientId && !allowWorkspaceOnly)) {
    return {
      ok: false,
      status: 400,
      message: allowWorkspaceOnly
        ? 'Missing or invalid x-workspace-id header.'
        : 'Missing or invalid x-workspace-id / x-company-id headers.',
    };
  }

  const workspaceName = sanitizeDisplayName(readHeader(req, 'x-workspace-name'), `Workspace ${workspaceId}`);
  const clientName = clientId
    ? sanitizeDisplayName(readHeader(req, 'x-company-name'), `Entity ${clientId}`)
    : null;
  const companyGstin = normalizeGstin(readHeader(req, 'x-selected-gstin') || readHeader(req, 'x-company-gstin'));

  const headerEmail = normalizeEmail(readHeader(req, 'x-user-email'));
  const fallbackToken = toEmailLocalToken(readHeader(req, 'x-user-id') || readHeader(req, 'x-user-name'));
  const email = headerEmail && headerEmail.includes('@') ? headerEmail : `gateway-${fallbackToken}@edox.local`;
  const userName = sanitizeDisplayName(readHeader(req, 'x-user-name') || readHeader(req, 'x-user-id'), 'Platform User');
  const memberRole = normalizeWorkspaceRole(readHeader(req, 'x-company-role') || readHeader(req, 'x-user-role'));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const userResult = await client.query(
      `
        INSERT INTO users (email, name, is_active, is_verified, updated_at)
        VALUES ($1, $2, true, true, CURRENT_TIMESTAMP)
        ON CONFLICT (email)
        DO UPDATE SET
          name = COALESCE(NULLIF(EXCLUDED.name, ''), users.name),
          is_active = true,
          updated_at = CURRENT_TIMESTAMP
        RETURNING id, email, name, is_active
      `,
      [email, userName]
    );
    const user = userResult.rows[0];

    await client.query(
      `
        INSERT INTO workspaces (id, name, description, owner_id, updated_at)
        VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
        ON CONFLICT (id)
        DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          owner_id = EXCLUDED.owner_id,
          updated_at = CURRENT_TIMESTAMP
      `,
      [workspaceId, workspaceName, 'Synced from Edox platform license context', user.id]
    );

    await client.query(
      `
        INSERT INTO workspace_members (workspace_id, user_id, role)
        VALUES ($1, $2, $3)
        ON CONFLICT (workspace_id, user_id)
        DO UPDATE SET role = EXCLUDED.role
      `,
      [workspaceId, user.id, memberRole]
    );

    if (clientId) {
      await client.query(
        `
          INSERT INTO clients (id, workspace_id, name, gstin, is_active, updated_at)
          VALUES ($1, $2, $3, $4, true, CURRENT_TIMESTAMP)
          ON CONFLICT (id)
          DO UPDATE SET
            workspace_id = EXCLUDED.workspace_id,
            name = EXCLUDED.name,
            gstin = COALESCE(NULLIF(EXCLUDED.gstin, ''), clients.gstin),
            is_active = true,
            updated_at = CURRENT_TIMESTAMP
        `,
        [clientId, workspaceId, clientName, companyGstin]
      );

      if (companyGstin) {
        const gstinTableResult = await client.query(`SELECT to_regclass('public.client_gstins') AS table_name`);
        if (gstinTableResult.rows[0]?.table_name) {
          await client.query(
            `
              INSERT INTO client_gstins (client_id, gstin, trade_name, is_primary, is_active, updated_at)
              VALUES ($1, $2, $3, true, true, CURRENT_TIMESTAMP)
              ON CONFLICT (client_id, gstin)
              DO UPDATE SET
                trade_name = COALESCE(NULLIF(EXCLUDED.trade_name, ''), client_gstins.trade_name),
                is_primary = true,
                is_active = true,
                updated_at = CURRENT_TIMESTAMP
            `,
            [clientId, companyGstin, clientName]
          );
          await client.query(
            `UPDATE client_gstins
             SET is_primary = (gstin = $2)
             WHERE client_id = $1`,
            [clientId, companyGstin]
          );
        }
      }
    }

    await syncSequence(client, 'workspaces', 'id');
    if (clientId) {
      await syncSequence(client, 'clients', 'id');
    }

    await client.query('COMMIT');

    return {
      ok: true,
      user,
      platformContext: {
        workspaceId,
        workspaceName,
        clientId,
        clientName,
        selectedGstin: companyGstin,
        role: memberRole,
      },
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  isTrustedGatewayRequest,
  ensureGatewayTenantContext,
};
