const bcrypt = require('bcryptjs');
const pool = require('../config/database');

const [emailArg, passwordArg] = process.argv.slice(2);

if (!emailArg || !passwordArg) {
  console.error('Usage: node scripts/resetUserPassword.js <email> <newPassword>');
  process.exit(1);
}

const email = emailArg.toLowerCase();
const newPassword = passwordArg;

(async () => {
  try {
    const userRes = await pool.query('SELECT id, email FROM users WHERE email = $1', [email]);
    if (userRes.rows.length === 0) {
      console.error(`User not found for email: ${email}`);
      process.exit(1);
    }
    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(newPassword, salt);
    await pool.query('UPDATE users SET password = $1, updated_at = NOW() WHERE email = $2', [hashed, email]);
    console.log(`Password updated for ${email}`);
    process.exit(0);
  } catch (error) {
    console.error('Failed to reset password:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
})();
