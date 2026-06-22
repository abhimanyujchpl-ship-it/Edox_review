const fs = require('fs');
const path = require('path');

const DEFAULT_RETENTION_DAYS = 7;

function cleanupOldUploads(options = {}) {
  const retentionDays = Number(options.retentionDays || process.env.GST_UPLOAD_RETENTION_DAYS || DEFAULT_RETENTION_DAYS);
  const retentionMs = Math.max(1, retentionDays) * 24 * 60 * 60 * 1000;
  const uploadDir = options.uploadDir || path.join(__dirname, '..', 'uploads');
  const now = Date.now();

  if (!fs.existsSync(uploadDir)) return { removed: 0, scanned: 0 };

  let removed = 0;
  let scanned = 0;
  for (const entry of fs.readdirSync(uploadDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    scanned += 1;
    const filePath = path.join(uploadDir, entry.name);
    try {
      const stat = fs.statSync(filePath);
      if (now - stat.mtimeMs > retentionMs) {
        fs.unlinkSync(filePath);
        removed += 1;
      }
    } catch (_) {
      // Best effort cleanup.
    }
  }

  return { removed, scanned };
}

module.exports = {
  cleanupOldUploads,
};
