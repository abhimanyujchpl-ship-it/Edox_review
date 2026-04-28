const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const passport = require('passport');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { sendOTPEmail, sendWelcomeEmail } = require('../utils/emailService');

const router = express.Router();

// Generate OTP
const generateOTP = () => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};

// Generate JWT Token
const generateToken = (userId) => {
  return jwt.sign({ userId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
};

// Register
router.post('/register', async (req, res) => {
  try {
    const { email, password, name } = req.body;

    // Validation
    if (!email || !password || !name) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email, password, and name.',
      });
    }

    // Check if user exists
    const existingUser = await pool.query(
      'SELECT id FROM users WHERE email = $1',
      [email.toLowerCase()]
    );

    if (existingUser.rows.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'User with this email already exists.',
      });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Create user
    const newUser = await pool.query(
      `INSERT INTO users (email, password, name, is_verified) 
       VALUES ($1, $2, $3, true) 
       RETURNING id, email, name, avatar, is_verified`,
      [email.toLowerCase(), hashedPassword, name]
    );

    const user = newUser.rows[0];

    // Create default workspace for user
    const workspace = await pool.query(
      `INSERT INTO workspaces (name, description, owner_id) 
       VALUES ($1, $2, $3) 
       RETURNING id, name`,
      [`${name}'s Workspace`, 'Default workspace', user.id]
    );

    // Add user as workspace member
    await pool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) 
       VALUES ($1, $2, 'owner')`,
      [workspace.rows[0].id, user.id]
    );

    // Generate token
    const token = generateToken(user.id);

    // Send welcome email (async, don't wait)
    sendWelcomeEmail(email, name);

    res.status(201).json({
      success: true,
      message: 'Registration successful!',
      data: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          avatar: user.avatar,
        },
        token,
        workspace: workspace.rows[0],
      },
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during registration.',
    });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validation
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and password.',
      });
    }

    // Check if user exists
    const userResult = await pool.query(
      'SELECT * FROM users WHERE email = $1',
      [email.toLowerCase()]
    );

    if (userResult.rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    const user = userResult.rows[0];

    // Check if user has password (might be Google-only user)
    if (!user.password) {
      return res.status(401).json({
        success: false,
        message: 'Please login with Google.',
      });
    }

    // Verify password
    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    // Check if user is active
    if (!user.is_active) {
      return res.status(401).json({
        success: false,
        message: 'Account is deactivated. Please contact support.',
      });
    }

    // Generate token
    const token = generateToken(user.id);

    res.json({
      success: true,
      message: 'Login successful!',
      data: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          avatar: user.avatar,
        },
        token,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during login.',
    });
  }
});

// Google OAuth - Initiate
router.get('/google', passport.authenticate('google', {
  scope: ['profile', 'email'],
}));

// Google OAuth - Callback
router.get('/google/callback',
  passport.authenticate('google', { session: false, failureRedirect: '/login' }),
  async (req, res) => {
    try {
      const user = req.user;
      const token = generateToken(user.id);

      // Check if user has a workspace, if not create one
      const workspaceCheck = await pool.query(
        'SELECT w.* FROM workspaces w JOIN workspace_members wm ON w.id = wm.workspace_id WHERE wm.user_id = $1',
        [user.id]
      );

      if (workspaceCheck.rows.length === 0) {
        const workspace = await pool.query(
          `INSERT INTO workspaces (name, description, owner_id) 
           VALUES ($1, $2, $3) 
           RETURNING id`,
          [`${user.name}'s Workspace`, 'Default workspace', user.id]
        );

        await pool.query(
          `INSERT INTO workspace_members (workspace_id, user_id, role) 
           VALUES ($1, $2, 'owner')`,
          [workspace.rows[0].id, user.id]
        );
      }

      // Redirect to frontend with token
      res.redirect(`${process.env.FRONTEND_URL}/auth/callback?token=${token}`);
    } catch (error) {
      console.error('Google callback error:', error);
      res.redirect(`${process.env.FRONTEND_URL}/login?error=auth_failed`);
    }
  }
);

// Request Password Reset OTP
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email.',
      });
    }

    // Check if user exists
    const userResult = await pool.query(
      'SELECT id, name FROM users WHERE email = $1',
      [email.toLowerCase()]
    );

    if (userResult.rows.length === 0) {
      // Don't reveal if email exists or not
      return res.json({
        success: true,
        message: 'If this email exists, you will receive an OTP shortly.',
      });
    }

    const user = userResult.rows[0];

    // Generate OTP
    const otp = generateOTP();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Delete any existing OTPs for this user
    await pool.query(
      'DELETE FROM otp_codes WHERE user_id = $1 AND purpose = $2',
      [user.id, 'password_reset']
    );

    // Save OTP
    await pool.query(
      `INSERT INTO otp_codes (user_id, email, otp, purpose, expires_at) 
       VALUES ($1, $2, $3, $4, $5)`,
      [user.id, email.toLowerCase(), otp, 'password_reset', expiresAt]
    );

    // Send OTP email
    await sendOTPEmail(email, otp, user.name);

    res.json({
      success: true,
      message: 'If this email exists, you will receive an OTP shortly.',
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Verify OTP
router.post('/verify-otp', async (req, res) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and OTP.',
      });
    }

    // Find valid OTP
    const otpResult = await pool.query(
      `SELECT * FROM otp_codes 
       WHERE email = $1 AND otp = $2 AND purpose = 'password_reset' 
       AND is_used = false AND expires_at > NOW()`,
      [email.toLowerCase(), otp]
    );

    if (otpResult.rows.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired OTP.',
      });
    }

    // Generate a temporary token for password reset
    const resetToken = jwt.sign(
      { userId: otpResult.rows[0].user_id, purpose: 'reset' },
      process.env.JWT_SECRET,
      { expiresIn: '15m' }
    );

    res.json({
      success: true,
      message: 'OTP verified successfully.',
      data: { resetToken },
    });
  } catch (error) {
    console.error('Verify OTP error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Reset Password
router.post('/reset-password', async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body;

    if (!resetToken || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Please provide reset token and new password.',
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters.',
      });
    }

    // Verify reset token
    let decoded;
    try {
      decoded = jwt.verify(resetToken, process.env.JWT_SECRET);
    } catch (err) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired reset token.',
      });
    }

    if (decoded.purpose !== 'reset') {
      return res.status(400).json({
        success: false,
        message: 'Invalid reset token.',
      });
    }

    // Hash new password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    // Update password
    await pool.query(
      'UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2',
      [hashedPassword, decoded.userId]
    );

    // Mark OTP as used
    await pool.query(
      `UPDATE otp_codes SET is_used = true 
       WHERE user_id = $1 AND purpose = 'password_reset'`,
      [decoded.userId]
    );

    res.json({
      success: true,
      message: 'Password reset successful! Please login with your new password.',
    });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Get current user
router.get('/me', authMiddleware, async (req, res) => {
  try {
    // Get user's workspaces
    const workspaces = await pool.query(
      `SELECT w.id, w.name, w.description, wm.role 
       FROM workspaces w 
       JOIN workspace_members wm ON w.id = wm.workspace_id 
       WHERE wm.user_id = $1`,
      [req.user.id]
    );

    res.json({
      success: true,
      data: {
        user: req.user,
        workspaces: workspaces.rows,
      },
    });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Update profile
router.put('/profile', authMiddleware, async (req, res) => {
  try {
    const { name, phone } = req.body;

    const updated = await pool.query(
      `UPDATE users SET name = COALESCE($1, name), phone = COALESCE($2, phone), updated_at = NOW() 
       WHERE id = $3 
       RETURNING id, email, name, phone, avatar`,
      [name, phone, req.user.id]
    );

    res.json({
      success: true,
      message: 'Profile updated successfully.',
      data: { user: updated.rows[0] },
    });
  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error.',
    });
  }
});

// Logout (optional - mainly for token blacklisting)
router.post('/logout', authMiddleware, async (req, res) => {
  res.json({
    success: true,
    message: 'Logged out successfully.',
  });
});

module.exports = router;
