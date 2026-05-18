const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createFingerprint, safeUnlink } = require('../utils/importUtils');

test('createFingerprint is deterministic for same payload', () => {
  const parts = ['B2B', '29ABCDE1234F1Z5', 'INV-001', '2025-04-01', 1000];
  const first = createFingerprint(parts);
  const second = createFingerprint(parts);
  assert.equal(first, second);
  assert.equal(first.length, 64);
});

test('createFingerprint normalizes casing and whitespace', () => {
  const a = createFingerprint([' inv-001 ', 'abc']);
  const b = createFingerprint(['INV-001', 'ABC']);
  assert.equal(a, b);
});

test('safeUnlink removes existing file and ignores missing file', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gst-import-test-'));
  const filePath = path.join(tempDir, 'temp.txt');
  fs.writeFileSync(filePath, 'ok', 'utf8');
  safeUnlink(filePath);
  assert.equal(fs.existsSync(filePath), false);
  safeUnlink(filePath);
  fs.rmSync(tempDir, { recursive: true, force: true });
});
