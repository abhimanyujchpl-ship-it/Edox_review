const bcrypt = require('bcryptjs');
const pool = require('./config/database');

async function main() {
  // Create a test user or update password
  const password = 'test123';
  const hashedPassword = await bcrypt.hash(password, 10);
  
  // Update test user password
  await pool.query('UPDATE users SET password = $1 WHERE email = $2', [hashedPassword, 'test@test.com']);
  console.log('Password updated to: test123 for test@test.com');
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
