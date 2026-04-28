const express = require('express');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');

const router = express.Router();

// Apply auth middleware to all routes
router.use(authMiddleware);

// Get all workspaces for current user
router.get('/', async (req, res) => {
  try {
    const workspaces = await pool.query(
      `SELECT w.id, w.name, w.description, w.created_at, wm.role,
              (SELECT COUNT(*) FROM clients WHERE workspace_id = w.id) as client_count
       FROM workspaces w 
       JOIN workspace_members wm ON w.id = wm.workspace_id 
       WHERE wm.user_id = $1
       ORDER BY w.created_at DESC`,
      [req.user.id]
    );

    res.json({
      success: true,
      data: { workspaces: workspaces.rows },
    });
  } catch (error) {
    console.error('Get workspaces error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Create workspace
router.post('/', async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({
        success: false,
        message: 'Workspace name is required.',
      });
    }

    // Create workspace
    const workspace = await pool.query(
      `INSERT INTO workspaces (name, description, owner_id) 
       VALUES ($1, $2, $3) 
       RETURNING id, name, description, created_at`,
      [name, description, req.user.id]
    );

    // Add creator as owner
    await pool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) 
       VALUES ($1, $2, 'owner')`,
      [workspace.rows[0].id, req.user.id]
    );

    res.status(201).json({
      success: true,
      message: 'Workspace created successfully.',
      data: { workspace: { ...workspace.rows[0], role: 'owner' } },
    });
  } catch (error) {
    console.error('Create workspace error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Get workspace by ID
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Check if user has access to workspace
    const workspace = await pool.query(
      `SELECT w.id, w.name, w.description, w.created_at, wm.role
       FROM workspaces w 
       JOIN workspace_members wm ON w.id = wm.workspace_id 
       WHERE w.id = $1 AND wm.user_id = $2`,
      [id, req.user.id]
    );

    if (workspace.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Workspace not found.',
      });
    }

    // Get workspace members
    const members = await pool.query(
      `SELECT u.id, u.name, u.email, u.avatar, wm.role
       FROM users u 
       JOIN workspace_members wm ON u.id = wm.user_id 
       WHERE wm.workspace_id = $1`,
      [id]
    );

    res.json({
      success: true,
      data: {
        workspace: workspace.rows[0],
        members: members.rows,
      },
    });
  } catch (error) {
    console.error('Get workspace error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Update workspace
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    // Check if user is owner
    const access = await pool.query(
      `SELECT role FROM workspace_members 
       WHERE workspace_id = $1 AND user_id = $2`,
      [id, req.user.id]
    );

    if (access.rows.length === 0 || access.rows[0].role !== 'owner') {
      return res.status(403).json({
        success: false,
        message: 'Only workspace owner can update.',
      });
    }

    const updated = await pool.query(
      `UPDATE workspaces 
       SET name = COALESCE($1, name), description = COALESCE($2, description), updated_at = NOW() 
       WHERE id = $3 
       RETURNING id, name, description`,
      [name, description, id]
    );

    res.json({
      success: true,
      message: 'Workspace updated successfully.',
      data: { workspace: updated.rows[0] },
    });
  } catch (error) {
    console.error('Update workspace error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Delete workspace
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Check if user is owner
    const access = await pool.query(
      `SELECT role FROM workspace_members 
       WHERE workspace_id = $1 AND user_id = $2`,
      [id, req.user.id]
    );

    if (access.rows.length === 0 || access.rows[0].role !== 'owner') {
      return res.status(403).json({
        success: false,
        message: 'Only workspace owner can delete.',
      });
    }

    await pool.query('DELETE FROM workspaces WHERE id = $1', [id]);

    res.json({
      success: true,
      message: 'Workspace deleted successfully.',
    });
  } catch (error) {
    console.error('Delete workspace error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// ============================================
// TEAM MANAGEMENT
// ============================================

// Get team members for a workspace
router.get('/:id/members', async (req, res) => {
  try {
    const { id } = req.params;

    // Check access
    const access = await pool.query(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [id, req.user.id]
    );
    if (access.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const members = await pool.query(
      `SELECT wm.id, u.id as user_id, u.name, u.email, u.avatar, wm.role, wm.created_at
       FROM workspace_members wm
       JOIN users u ON wm.user_id = u.id
       WHERE wm.workspace_id = $1
       ORDER BY 
         CASE wm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'editor' THEN 2 ELSE 3 END,
         wm.created_at`,
      [id]
    );

    res.json({ success: true, data: { members: members.rows } });
  } catch (error) {
    console.error('Get team members error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Invite / add team member by email
router.post('/:id/members', async (req, res) => {
  try {
    const { id } = req.params;
    const { email, role } = req.body;

    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required.' });
    }
    const validRoles = ['viewer', 'editor', 'admin'];
    const memberRole = validRoles.includes(role) ? role : 'viewer';

    // Check requester is owner or admin
    const access = await pool.query(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [id, req.user.id]
    );
    if (access.rows.length === 0 || !['owner', 'admin'].includes(access.rows[0].role)) {
      return res.status(403).json({ success: false, message: 'Only owner or admin can add members.' });
    }

    // Find user by email
    const user = await pool.query(`SELECT id, name, email FROM users WHERE email = $1`, [email.toLowerCase()]);
    if (user.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'No user found with this email. They need to register first.' });
    }

    const userId = user.rows[0].id;

    // Check if already a member
    const existing = await pool.query(
      `SELECT id FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [id, userId]
    );
    if (existing.rows.length > 0) {
      return res.status(400).json({ success: false, message: 'User is already a member of this workspace.' });
    }

    await pool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`,
      [id, userId, memberRole]
    );

    res.status(201).json({
      success: true,
      message: `${user.rows[0].name || email} added as ${memberRole}.`,
      data: { member: { user_id: userId, name: user.rows[0].name, email: user.rows[0].email, role: memberRole } },
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(400).json({ success: false, message: 'User is already a member.' });
    }
    console.error('Add team member error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Update member role
router.put('/:id/members/:memberId', async (req, res) => {
  try {
    const { id, memberId } = req.params;
    const { role } = req.body;

    const validRoles = ['viewer', 'editor', 'admin'];
    if (!validRoles.includes(role)) {
      return res.status(400).json({ success: false, message: 'Invalid role. Must be viewer, editor, or admin.' });
    }

    // Check requester is owner or admin
    const access = await pool.query(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [id, req.user.id]
    );
    if (access.rows.length === 0 || !['owner', 'admin'].includes(access.rows[0].role)) {
      return res.status(403).json({ success: false, message: 'Only owner or admin can update roles.' });
    }

    // Can't change owner role
    const target = await pool.query(
      `SELECT role FROM workspace_members WHERE id = $1 AND workspace_id = $2`,
      [memberId, id]
    );
    if (target.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Member not found.' });
    }
    if (target.rows[0].role === 'owner') {
      return res.status(400).json({ success: false, message: 'Cannot change owner role.' });
    }

    await pool.query(
      `UPDATE workspace_members SET role = $1 WHERE id = $2 AND workspace_id = $3`,
      [role, memberId, id]
    );

    res.json({ success: true, message: 'Member role updated.' });
  } catch (error) {
    console.error('Update member role error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Remove team member
router.delete('/:id/members/:memberId', async (req, res) => {
  try {
    const { id, memberId } = req.params;

    // Check requester is owner or admin
    const access = await pool.query(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [id, req.user.id]
    );
    if (access.rows.length === 0 || !['owner', 'admin'].includes(access.rows[0].role)) {
      return res.status(403).json({ success: false, message: 'Only owner or admin can remove members.' });
    }

    // Can't remove owner
    const target = await pool.query(
      `SELECT role FROM workspace_members WHERE id = $1 AND workspace_id = $2`,
      [memberId, id]
    );
    if (target.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Member not found.' });
    }
    if (target.rows[0].role === 'owner') {
      return res.status(400).json({ success: false, message: 'Cannot remove workspace owner.' });
    }

    await pool.query(`DELETE FROM workspace_members WHERE id = $1 AND workspace_id = $2`, [memberId, id]);

    res.json({ success: true, message: 'Member removed from workspace.' });
  } catch (error) {
    console.error('Remove team member error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;
