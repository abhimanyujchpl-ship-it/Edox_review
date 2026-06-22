const express = require('express');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

const router = express.Router();
router.use(authMiddleware);

const PREDEFINED_FINANCIAL_YEARS = [];
for (let startYear = 2017; startYear <= 2027; startYear++) {
  const endYear = startYear + 1;
  PREDEFINED_FINANCIAL_YEARS.push({
    year_start: `${startYear}-04-01`,
    year_end: `${endYear}-03-31`,
    name: `${startYear}-${String(endYear).slice(-2)}`,
  });
}

async function ensureFinancialYears(clientId) {
  const existing = await pool.query('SELECT id FROM financial_years WHERE client_id = $1 LIMIT 1', [clientId]);
  if (existing.rows.length > 0) return;

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();
  const currentFYStart = currentMonth >= 4 ? currentYear : currentYear - 1;
  const currentFYName = `${currentFYStart}-${String(currentFYStart + 1).slice(-2)}`;

  const valuesSql = PREDEFINED_FINANCIAL_YEARS.map((_fy, index) => {
    const offset = index * 5;
    return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5})`;
  }).join(', ');

  const params = PREDEFINED_FINANCIAL_YEARS.flatMap((fy) => [
    clientId,
    fy.year_start,
    fy.year_end,
    fy.name,
    fy.name === currentFYName,
  ]);

  await pool.query(
    `
      INSERT INTO financial_years (client_id, year_start, year_end, name, is_active)
      VALUES ${valuesSql}
      ON CONFLICT DO NOTHING
    `,
    params
  );
}

router.get('/context', async (req, res) => {
  try {
    const platformCtx = req.platformContext || null;
    const workspaceId = platformCtx?.workspaceId || null;
    const clientId = platformCtx?.clientId || null;
    const selectedGstin = String(platformCtx?.selectedGstin || '').trim().toUpperCase();

    let workspace = null;
    let client = null;
    let selectedGstinRow = null;
    let financialYears = [];

    if (workspaceId) {
      const workspaceResult = await pool.query(
        `SELECT id, name, description, owner_id FROM workspaces WHERE id = $1 LIMIT 1`,
        [workspaceId]
      );
      workspace = workspaceResult.rows[0] || null;
    }

    if (clientId) {
      const clientResult = await pool.query(
        `SELECT id, workspace_id, name, gstin, trade_name, state, state_code, is_active FROM clients WHERE id = $1 LIMIT 1`,
        [clientId]
      );
      client = clientResult.rows[0] || null;

      if (client) {
        if (selectedGstin) {
          const gstinResult = await pool.query(
            `SELECT id, gstin FROM client_gstins WHERE client_id = $1 AND gstin = $2 LIMIT 1`,
            [client.id, selectedGstin]
          );
          selectedGstinRow = gstinResult.rows[0] || null;
        }
        await ensureFinancialYears(client.id);
        const fyResult = await pool.query(
          `
            SELECT id, client_id, year_start, year_end, name, is_active
            FROM financial_years
            WHERE client_id = $1
            ORDER BY year_start DESC
          `,
          [client.id]
        );
        financialYears = fyResult.rows || [];
      }
    }

    const activeFinancialYear =
      financialYears.find((row) => row.is_active) || financialYears[0] || null;

    return res.json({
      success: true,
      data: {
        trustedGateway: Boolean(req.trustedGateway),
        user: req.user || null,
        workspaceId,
        clientId,
        entityGstinId: selectedGstinRow?.id || null,
        entity_gstin_id: selectedGstinRow?.id || null,
        entityGstin: selectedGstin,
        entity_gstin: selectedGstin,
        selectedGstin: selectedGstin || client?.gstin || '',
        selected_gstin: selectedGstin || client?.gstin || '',
        workspace,
        client: client
          ? {
              ...client,
              gstin: selectedGstin || client.gstin,
              entity_gstin_id: selectedGstinRow?.id || null,
              entity_gstin: selectedGstin,
              selected_gstin: selectedGstin || client.gstin,
            }
          : null,
        financialYears,
        activeFinancialYearId: activeFinancialYear?.id || null,
      },
    });
  } catch (error) {
    console.error('Platform context error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to resolve platform context.',
    });
  }
});

router.get('/entities', async (req, res) => {
  try {
    const platformCtx = req.platformContext || null;
    const workspaceId = platformCtx?.workspaceId || null;

    if (!workspaceId) {
      return res.status(400).json({
        success: false,
        message: 'Workspace context is required.',
      });
    }

    const clientsResult = await pool.query(
      `
        SELECT id, workspace_id, name, gstin, trade_name, state, state_code, is_active, created_at, updated_at
        FROM clients
        WHERE workspace_id = $1
        ORDER BY
          CASE WHEN is_active THEN 0 ELSE 1 END,
          name ASC,
          id ASC
      `,
      [workspaceId]
    );

    return res.json({
      success: true,
      data: {
        workspaceId,
        entities: clientsResult.rows,
      },
    });
  } catch (error) {
    console.error('Platform entities error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch platform entities.',
    });
  }
});

module.exports = router;
