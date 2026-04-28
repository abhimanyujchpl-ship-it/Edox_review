const express = require('express');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

const router = express.Router();
router.use(authMiddleware);

// Generate financial years from 2017-18 to 2027-28
const PREDEFINED_FINANCIAL_YEARS = [];
for (let startYear = 2017; startYear <= 2027; startYear++) {
  const endYear = startYear + 1;
  PREDEFINED_FINANCIAL_YEARS.push({
    year_start: `${startYear}-04-01`,
    year_end: `${endYear}-03-31`,
    name: `${startYear}-${String(endYear).slice(-2)}`,
  });
}

// Initialize financial years for a client (auto-create all predefined years)
router.post('/initialize/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { activeYears = [] } = req.body; // Array of year names to activate, e.g., ['2024-25', '2025-26']

    // Verify access
    const access = await pool.query(
      `SELECT c.id FROM clients c
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE c.id = $1 AND wm.user_id = $2`,
      [clientId, req.user.id]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Check existing years for this client
    const existing = await pool.query(
      'SELECT name FROM financial_years WHERE client_id = $1',
      [clientId]
    );
    const existingNames = new Set(existing.rows.map(r => r.name));

    // Insert missing years
    const inserted = [];
    for (const fy of PREDEFINED_FINANCIAL_YEARS) {
      if (!existingNames.has(fy.name)) {
        const isActive = activeYears.includes(fy.name);
        const result = await pool.query(
          `INSERT INTO financial_years (client_id, year_start, year_end, name, is_active)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [clientId, fy.year_start, fy.year_end, fy.name, isActive]
        );
        inserted.push(result.rows[0]);
      }
    }

    res.json({
      success: true,
      message: `Initialized ${inserted.length} financial years`,
      data: { inserted },
    });
  } catch (error) {
    console.error('Initialize financial years error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get financial years for a client (auto-initialize if none exist)
router.get('/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;

    // Verify access
    const access = await pool.query(
      `SELECT c.id FROM clients c
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE c.id = $1 AND wm.user_id = $2`,
      [clientId, req.user.id]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    // Check if client has any financial years
    let years = await pool.query(
      `SELECT * FROM financial_years WHERE client_id = $1 ORDER BY year_start DESC`,
      [clientId]
    );

    // Auto-initialize if no years exist (batch insert for performance)
    if (years.rows.length === 0) {
      // Determine current FY to activate by default
      const now = new Date();
      const currentMonth = now.getMonth() + 1;
      const currentYear = now.getFullYear();
      const currentFYStart = currentMonth >= 4 ? currentYear : currentYear - 1;
      const currentFYName = `${currentFYStart}-${String(currentFYStart + 1).slice(-2)}`;

      // Batch insert all years in a single query for performance
      const values = PREDEFINED_FINANCIAL_YEARS.map((fy, i) => {
        const isActive = fy.name === currentFYName;
        const offset = i * 5;
        return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5})`;
      }).join(', ');
      
      const params = PREDEFINED_FINANCIAL_YEARS.flatMap(fy => [
        clientId, fy.year_start, fy.year_end, fy.name, fy.name === currentFYName
      ]);
      
      await pool.query(
        `INSERT INTO financial_years (client_id, year_start, year_end, name, is_active)
         VALUES ${values}
         ON CONFLICT DO NOTHING`,
        params
      );

      // Re-fetch after initialization
      years = await pool.query(
        `SELECT * FROM financial_years WHERE client_id = $1 ORDER BY year_start DESC`,
        [clientId]
      );
    }

    res.json({ success: true, data: { financialYears: years.rows } });
  } catch (error) {
    console.error('Get financial years error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Create financial year (kept for backward compatibility, but typically not needed)
router.post('/', async (req, res) => {
  try {
    const { client_id, year_start, year_end, name } = req.body;

    if (!client_id || !year_start || !year_end || !name) {
      return res.status(400).json({
        success: false,
        message: 'All fields are required.',
      });
    }

    // Verify access
    const access = await pool.query(
      `SELECT c.id FROM clients c
       JOIN workspace_members wm ON c.workspace_id = wm.workspace_id
       WHERE c.id = $1 AND wm.user_id = $2`,
      [client_id, req.user.id]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const newYear = await pool.query(
      `INSERT INTO financial_years (client_id, year_start, year_end, name)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [client_id, year_start, year_end, name]
    );

    res.status(201).json({
      success: true,
      message: 'Financial year created.',
      data: { financialYear: newYear.rows[0] },
    });
  } catch (error) {
    console.error('Create financial year error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Toggle financial year active status
router.patch('/:id/toggle-active', async (req, res) => {
  try {
    const { id } = req.params;
    
    const updated = await pool.query(
      `UPDATE financial_years 
       SET is_active = NOT is_active
       WHERE id = $1 RETURNING *`,
      [id]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Not found.' });
    }

    res.json({
      success: true,
      message: `Financial year ${updated.rows[0].is_active ? 'activated' : 'deactivated'}.`,
      data: { financialYear: updated.rows[0] },
    });
  } catch (error) {
    console.error('Toggle financial year error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Update financial year (name and is_active only)
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name, is_active } = req.body;

    const updated = await pool.query(
      `UPDATE financial_years 
       SET name = COALESCE($1, name), is_active = COALESCE($2, is_active)
       WHERE id = $3 RETURNING *`,
      [name, is_active, id]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Not found.' });
    }

    res.json({
      success: true,
      message: 'Financial year updated.',
      data: { financialYear: updated.rows[0] },
    });
  } catch (error) {
    console.error('Update financial year error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete financial year (admin only - generally not recommended)
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM financial_years WHERE id = $1', [id]);
    res.json({ success: true, message: 'Financial year deleted.' });
  } catch (error) {
    console.error('Delete financial year error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;
