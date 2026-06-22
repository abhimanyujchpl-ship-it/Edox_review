const pool = require('../config/database');
const bcrypt = require('bcryptjs');

async function resetPassword() {
  try {
    const salt = await bcrypt.genSalt(10);
    const hash = await bcrypt.hash('password123', salt);
    await pool.query('UPDATE users SET password = $1 WHERE email = $2', [hash, 'sai@test.com']);
    console.log('Password reset for sai@test.com -> password123');
    process.exit(0);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

resetPassword();
