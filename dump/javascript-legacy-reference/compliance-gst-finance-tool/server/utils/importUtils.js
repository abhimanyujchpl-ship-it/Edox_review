const crypto = require('crypto');
const fs = require('fs');

function normalizeFingerprintValue(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim().toUpperCase();
}

function createFingerprint(parts) {
  const payload = parts.map((part) => normalizeFingerprintValue(part)).join('|');
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    fs.unlinkSync(filePath);
  } catch (_) {
    // Best-effort cleanup only.
  }
}

async function withDbTransaction(pool, callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  createFingerprint,
  safeUnlink,
  withDbTransaction,
};
