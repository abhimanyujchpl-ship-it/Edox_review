const express = require('express');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

const router = express.Router();

// Apply auth middleware to all routes
router.use(authMiddleware);

// Validate GSTIN format
const validateGSTIN = (gstin) => {
  const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
  return gstinRegex.test(gstin);
};

// Ensure gstin_id columns exist for GSTIN-level linkage (lazy - only runs once)
let gstinLinkColumnsEnsured = false;
const ensureGstinLinkColumns = async () => {
  if (gstinLinkColumnsEnsured) return;
  gstinLinkColumnsEnsured = true;
  await pool.query(`
    DO $$ 
    BEGIN 
      IF to_regclass('public.gstr1_data') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr1_data' AND column_name = 'gstin_id') THEN
          ALTER TABLE gstr1_data ADD COLUMN gstin_id INTEGER REFERENCES client_gstins(id);
        END IF;
      END IF;
      IF to_regclass('public.gstr2b_data') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr2b_data' AND column_name = 'gstin_id') THEN
          ALTER TABLE gstr2b_data ADD COLUMN gstin_id INTEGER REFERENCES client_gstins(id);
        END IF;
      END IF;
      IF to_regclass('public.books_sales') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_sales' AND column_name = 'gstin_id') THEN
          ALTER TABLE books_sales ADD COLUMN gstin_id INTEGER REFERENCES client_gstins(id);
        END IF;
      END IF;
      IF to_regclass('public.books_purchases') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'books_purchases' AND column_name = 'gstin_id') THEN
          ALTER TABLE books_purchases ADD COLUMN gstin_id INTEGER REFERENCES client_gstins(id);
        END IF;
      END IF;
    END $$;
  `);
};
// Run lazily - don't block startup
setTimeout(() => ensureGstinLinkColumns().catch(e => console.error('ensureGstinLinkColumns:', e.message)), 9000);

// Get all clients for a workspace
router.get('/workspace/:workspaceId', async (req, res) => {
  try {
    const { workspaceId } = req.params;

    // Check workspace access
    const access = await pool.query(
      `SELECT role FROM workspace_members 
       WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, req.user.id]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Access denied.',
      });
    }

    const clients = await pool.query(
      `SELECT c.*, 
              COALESCE(g.gstin_count, 0)::int as gstin_count,
              COALESCE(g.state_codes, '[]') as state_codes,
              COALESCE(g.gstins_list, '[]') as gstins_list
       FROM clients c
       LEFT JOIN (
         SELECT client_id, 
                COUNT(*) as gstin_count,
                json_agg(DISTINCT substring(gstin, 1, 2)) as state_codes,
                json_agg(json_build_object(
                  'id', id,
                  'gstin', gstin,
                  'trade_name', trade_name,
                  'state', state,
                  'state_code', state_code,
                  'is_primary', is_primary,
                  'gstn_username', gstn_username
                ) ORDER BY is_primary DESC, created_at) as gstins_list
         FROM client_gstins 
         GROUP BY client_id
       ) g ON c.id = g.client_id
       WHERE c.workspace_id = $1 
       ORDER BY c.name`,
      [workspaceId]
    );

    res.json({
      success: true,
      data: { clients: clients.rows },
    });
  } catch (error) {
    console.error('Get clients error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Create client
router.post('/', async (req, res) => {
  try {
    const {
      workspace_id,
      name,
      gstin,
      trade_name,
      legal_name,
      address,
      state,
      state_code,
      pin_code,
      email,
      phone,
      registration_type,
    } = req.body;

    if (!workspace_id || !name) {
      return res.status(400).json({
        success: false,
        message: 'Workspace ID and client name are required.',
      });
    }

    // Validate GSTIN if provided
    if (gstin && !validateGSTIN(gstin)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid GSTIN format.',
      });
    }

    // Check workspace access
    const access = await pool.query(
      `SELECT role FROM workspace_members 
       WHERE workspace_id = $1 AND user_id = $2`,
      [workspace_id, req.user.id]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Access denied.',
      });
    }

    const client = await pool.query(
      `INSERT INTO clients (
        workspace_id, name, gstin, trade_name, legal_name, 
        address, state, state_code, pin_code, email, phone, registration_type
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) 
      RETURNING *`,
      [
        workspace_id, name, gstin, trade_name, legal_name,
        address, state, state_code, pin_code, email, phone, registration_type,
      ]
    );

    // If GSTIN provided, create primary GSTIN entry for this client
    if (gstin) {
      const normalizedGstin = gstin.toUpperCase();
      await pool.query(
        `INSERT INTO client_gstins (
          client_id, gstin, trade_name, state, state_code, is_primary,
          legal_name, address_line1, pincode, registration_type, gstin_status
        ) VALUES ($1,$2,$3,$4,$5,true,$6,$7,$8,$9,$10)
        ON CONFLICT (client_id, gstin)
        DO UPDATE SET
          trade_name = EXCLUDED.trade_name,
          state = EXCLUDED.state,
          state_code = EXCLUDED.state_code,
          is_primary = true,
          legal_name = EXCLUDED.legal_name,
          address_line1 = EXCLUDED.address_line1,
          pincode = EXCLUDED.pincode,
          registration_type = EXCLUDED.registration_type,
          gstin_status = EXCLUDED.gstin_status,
          updated_at = CURRENT_TIMESTAMP`,
        [
          client.rows[0].id,
          normalizedGstin,
          trade_name || null,
          state || null,
          state_code || null,
          legal_name || null,
          address || null,
          pin_code || null,
          registration_type || 'Regular',
          'Active',
        ]
      );
    }

    res.status(201).json({
      success: true,
      message: 'Client created successfully.',
      data: { client: client.rows[0] },
    });
  } catch (error) {
    console.error('Create client error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Get client by ID
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const client = await pool.query(
      `SELECT c.* FROM clients c
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE c.id = $1 AND wm.user_id = $2`,
      [id, req.user.id]
    );

    if (client.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Client not found.',
      });
    }

    res.json({
      success: true,
      data: { client: client.rows[0] },
    });
  } catch (error) {
    console.error('Get client error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Update client
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const {
      name, gstin, trade_name, legal_name, address,
      state, state_code, pin_code, email, phone, registration_type,
    } = req.body;

    // Validate GSTIN if provided
    if (gstin && !validateGSTIN(gstin)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid GSTIN format.',
      });
    }

    // Check access
    const access = await pool.query(
      `SELECT c.id FROM clients c
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE c.id = $1 AND wm.user_id = $2`,
      [id, req.user.id]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Access denied.',
      });
    }

    const updated = await pool.query(
      `UPDATE clients SET 
        name = COALESCE($1, name),
        gstin = COALESCE($2, gstin),
        trade_name = COALESCE($3, trade_name),
        legal_name = COALESCE($4, legal_name),
        address = COALESCE($5, address),
        state = COALESCE($6, state),
        state_code = COALESCE($7, state_code),
        pin_code = COALESCE($8, pin_code),
        email = COALESCE($9, email),
        phone = COALESCE($10, phone),
        registration_type = COALESCE($11, registration_type),
        updated_at = NOW()
       WHERE id = $12
       RETURNING *`,
      [name, gstin, trade_name, legal_name, address, state, state_code, pin_code, email, phone, registration_type, id]
    );

    // Sync GSTIN to client_gstins as primary if provided
    if (gstin) {
      const normalizedGstin = gstin.toUpperCase();
      await pool.query(`UPDATE client_gstins SET is_primary = false WHERE client_id = $1`, [id]);
      const existingGstin = await pool.query(
        `SELECT id FROM client_gstins WHERE client_id = $1 AND gstin = $2`,
        [id, normalizedGstin]
      );
      if (existingGstin.rows.length > 0) {
        await pool.query(
          `UPDATE client_gstins SET 
            trade_name = COALESCE($1, trade_name),
            state = COALESCE($2, state),
            state_code = COALESCE($3, state_code),
            is_primary = true,
            legal_name = COALESCE($4, legal_name),
            address_line1 = COALESCE($5, address_line1),
            pincode = COALESCE($6, pincode),
            registration_type = COALESCE($7, registration_type),
            gstin_status = COALESCE($8, gstin_status),
            updated_at = CURRENT_TIMESTAMP
           WHERE id = $9`,
          [
            trade_name || null,
            state || null,
            state_code || null,
            legal_name || null,
            address || null,
            pin_code || null,
            registration_type || null,
            'Active',
            existingGstin.rows[0].id,
          ]
        );
      } else {
        await pool.query(
          `INSERT INTO client_gstins (
            client_id, gstin, trade_name, state, state_code, is_primary,
            legal_name, address_line1, pincode, registration_type, gstin_status
          ) VALUES ($1,$2,$3,$4,$5,true,$6,$7,$8,$9,$10)`,
          [
            id,
            normalizedGstin,
            trade_name || null,
            state || null,
            state_code || null,
            legal_name || null,
            address || null,
            pin_code || null,
            registration_type || 'Regular',
            'Active',
          ]
        );
      }
    }

    res.json({
      success: true,
      message: 'Client updated successfully.',
      data: { client: updated.rows[0] },
    });
  } catch (error) {
    console.error('Update client error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Delete client
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Check access
    const access = await pool.query(
      `SELECT c.id FROM clients c
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE c.id = $1 AND wm.user_id = $2 AND wm.role = 'owner'`,
      [id, req.user.id]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only workspace owner can delete clients.',
      });
    }

    await pool.query('DELETE FROM clients WHERE id = $1', [id]);

    res.json({
      success: true,
      message: 'Client deleted successfully.',
    });
  } catch (error) {
    console.error('Delete client error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// ============================================
// CLIENT GSTIN MANAGEMENT
// ============================================

// Get all GSTINs for a client
router.get('/:clientId/gstins', async (req, res) => {
  try {
    const { clientId } = req.params;
    const access = await pool.query(
      `SELECT c.id FROM clients c
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE c.id = $1 AND wm.user_id = $2`,
      [clientId, req.user.id]
    );
    if (access.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    const gstins = await pool.query(
      `WITH primary_gstin AS (
         SELECT id FROM client_gstins 
         WHERE client_id = $1 
         ORDER BY is_primary DESC, created_at 
         LIMIT 1
       )
       SELECT cg.*,
              COALESCE(g1.cnt, 0)::int as gstr1_count,
              COALESCE(g2.cnt, 0)::int as gstr2b_count,
              COALESCE(bs.cnt, 0)::int as sales_count,
              COALESCE(bp.cnt, 0)::int as purchases_count
       FROM client_gstins cg
       LEFT JOIN (
         SELECT COALESCE(gstin_id, (SELECT id FROM primary_gstin)) as gstin_id, COUNT(*) as cnt
         FROM gstr1_data
         WHERE client_id = $1
         GROUP BY COALESCE(gstin_id, (SELECT id FROM primary_gstin))
       ) g1 ON g1.gstin_id = cg.id
       LEFT JOIN (
         SELECT COALESCE(gstin_id, (SELECT id FROM primary_gstin)) as gstin_id, COUNT(*) as cnt
         FROM gstr2b_data
         WHERE client_id = $1
         GROUP BY COALESCE(gstin_id, (SELECT id FROM primary_gstin))
       ) g2 ON g2.gstin_id = cg.id
       LEFT JOIN (
         SELECT COALESCE(gstin_id, (SELECT id FROM primary_gstin)) as gstin_id, COUNT(*) as cnt
         FROM books_sales
         WHERE client_id = $1
         GROUP BY COALESCE(gstin_id, (SELECT id FROM primary_gstin))
       ) bs ON bs.gstin_id = cg.id
       LEFT JOIN (
         SELECT COALESCE(gstin_id, (SELECT id FROM primary_gstin)) as gstin_id, COUNT(*) as cnt
         FROM books_purchases
         WHERE client_id = $1
         GROUP BY COALESCE(gstin_id, (SELECT id FROM primary_gstin))
       ) bp ON bp.gstin_id = cg.id
       WHERE cg.client_id = $1
       ORDER BY cg.is_primary DESC, cg.created_at`,
      [clientId]
    );
    res.json({ success: true, data: { gstins: gstins.rows } });
  } catch (error) {
    console.error('Get client GSTINs error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Add GSTIN to a client
router.post('/:clientId/gstins', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { gstin, trade_name, state, state_code, is_primary, gstn_username } = req.body;

    if (!gstin) {
      return res.status(400).json({ success: false, message: 'GSTIN is required.' });
    }
    if (gstin && !validateGSTIN(gstin)) {
      return res.status(400).json({ success: false, message: 'Invalid GSTIN format.' });
    }

    const access = await pool.query(
      `SELECT c.id FROM clients c
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE c.id = $1 AND wm.user_id = $2`,
      [clientId, req.user.id]
    );
    if (access.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const { legal_name, address_line1, address_line2, city, district, pincode,
            registration_type, registration_date, gstin_status, last_filing_date } = req.body;

    // If marking as primary, unset others
    if (is_primary) {
      await pool.query(`UPDATE client_gstins SET is_primary = false WHERE client_id = $1`, [clientId]);
    }

    const result = await pool.query(
      `INSERT INTO client_gstins (
        client_id, gstin, trade_name, state, state_code, is_primary,
        legal_name, address_line1, address_line2, city, district, pincode,
        registration_type, registration_date, gstin_status, last_filing_date, gstn_username
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
      [clientId, gstin.toUpperCase(), trade_name, state, state_code, is_primary || false,
       legal_name || null, address_line1 || null, address_line2 || null, city || null,
       district || null, pincode || null, registration_type || 'Regular',
       registration_date || null, gstin_status || 'Active', last_filing_date || null,
       gstn_username || null]
    );

    // Update client's primary GSTIN if this is primary
    if (is_primary) {
      await pool.query(`UPDATE clients SET gstin = $1, trade_name = $2, state = $3, state_code = $4 WHERE id = $5`,
        [gstin.toUpperCase(), trade_name, state, state_code, clientId]);
    }

    res.status(201).json({ success: true, data: { gstin: result.rows[0] } });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(400).json({ success: false, message: 'This GSTIN already exists for this client.' });
    }
    console.error('Add GSTIN error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Update GSTIN
router.put('/gstins/:gstinId', async (req, res) => {
  try {
    const { gstinId } = req.params;
    const { gstin, trade_name, state, state_code, is_primary, gstn_username,
            legal_name, address_line1, address_line2, city, district, pincode,
            registration_type, registration_date, gstin_status, last_filing_date } = req.body;

    const existing = await pool.query(
      `SELECT cg.*, c.workspace_id FROM client_gstins cg
       JOIN clients c ON cg.client_id = c.id
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE cg.id = $1 AND wm.user_id = $2`,
      [gstinId, req.user.id]
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'GSTIN not found.' });
    }

    if (is_primary) {
      await pool.query(`UPDATE client_gstins SET is_primary = false WHERE client_id = $1`, [existing.rows[0].client_id]);
    }

    const result = await pool.query(
      `UPDATE client_gstins SET 
        gstin = $1, trade_name = $2, state = $3, state_code = $4, is_primary = $5,
        legal_name = $6, address_line1 = $7, address_line2 = $8, city = $9,
        district = $10, pincode = $11, registration_type = $12,
        registration_date = $13, gstin_status = $14, last_filing_date = $15,
        gstn_username = $16,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $17 RETURNING *`,
      [gstin?.toUpperCase() || existing.rows[0].gstin, trade_name, state, state_code, is_primary || false,
       legal_name, address_line1, address_line2, city, district, pincode,
       registration_type || 'Regular', registration_date || null,
       gstin_status || 'Active', last_filing_date || null, gstn_username || null, gstinId]
    );

    if (is_primary) {
      await pool.query(`UPDATE clients SET gstin = $1, trade_name = $2, state = $3, state_code = $4 WHERE id = $5`,
        [result.rows[0].gstin, trade_name, state, state_code, existing.rows[0].client_id]);
    }

    res.json({ success: true, data: { gstin: result.rows[0] } });
  } catch (error) {
    console.error('Update GSTIN error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete GSTIN
router.delete('/gstins/:gstinId', async (req, res) => {
  try {
    const { gstinId } = req.params;
    const existing = await pool.query(
      `SELECT cg.* FROM client_gstins cg
       JOIN clients c ON cg.client_id = c.id
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE cg.id = $1 AND wm.user_id = $2`,
      [gstinId, req.user.id]
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'GSTIN not found.' });
    }
    if (existing.rows[0].is_primary) {
      return res.status(400).json({ success: false, message: 'Cannot delete primary GSTIN. Set another GSTIN as primary first.' });
    }
    await pool.query('DELETE FROM client_gstins WHERE id = $1', [gstinId]);
    res.json({ success: true, message: 'GSTIN deleted.' });
  } catch (error) {
    console.error('Delete GSTIN error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;
