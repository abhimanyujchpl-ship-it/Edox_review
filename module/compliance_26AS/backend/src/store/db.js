import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORAGE_ROOT = path.resolve(__dirname, '../../storage');
const DB_FILE_PATH = path.join(STORAGE_ROOT, 'db.json');
const DB_FLUSH_INTERVAL_MS = Number(process.env.COMPLIANCE_26AS_DB_FLUSH_MS || 1000);

function createDefaultDb() {
  return {
    clients: [],
    clientYears: [],
    portalConsents: [],
    portalConnections: [],
    portalDownloadJobs: [],
    portalSyncLogs: [],
    uploadedDocuments: [],
    importBatches: [],
    form26asRecords: [],
    booksRecords: [],
    reconciliationRuns: [],
    matchResults: [],
    mismatches: [],
    mismatchActions: [],
    deductorFollowUps: [],
    taxImpactSummaries: [],
    reports: [],
    users: [],
    roles: [],
    permissions: [],
    auditLogs: [],
    notifications: [],
    firmSettings: [],
    clientQueries: [],
    documentTags: [],
    form26ASData: [],
    form26ASTCSData: [],
    form26ASDefaultData: [],
    form26ASImportBatch: [],
    form26ASDocument: [],
    form26ASPart: [],
    form26ASTable: [],
    form26ASRow: [],
    form26ASSourceFiles: [],
    form26ASSyncHistory: [],
    form26ASSyncSessions: [],
    portalCredentialVault: [],
    portalAutomationRuns: [],
    booksDataEntries: [],
    booksUploadDrafts: [],
    reconciliationRuleConfigs: [],
    fieldMappings: [],
    reportArtifacts: []
  };
}

function loadPersistedDb() {
  try {
    if (!fs.existsSync(DB_FILE_PATH)) return null;
    const raw = fs.readFileSync(DB_FILE_PATH, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object') {
      return parsed.data;
    }
    if (parsed && typeof parsed === 'object') return parsed;
  } catch (error) {
    console.error('[26AS DB] Failed to read persisted storage:', error.message);
  }
  return null;
}

function hydrateDbState(targetDb, sourceDb) {
  if (!sourceDb || typeof sourceDb !== 'object') return;
  Object.keys(targetDb).forEach((key) => {
    if (Array.isArray(sourceDb[key])) targetDb[key] = sourceDb[key];
  });
}

export const db = createDefaultDb();
hydrateDbState(db, loadPersistedDb());

let lastPersistedState = JSON.stringify(db);

function writeDbSnapshot(force = false) {
  const serializedState = JSON.stringify(db);
  if (!force && serializedState === lastPersistedState) return false;

  const payload = JSON.stringify({
    version: 1,
    savedAt: new Date().toISOString(),
    data: db
  }, null, 2);

  fs.mkdirSync(STORAGE_ROOT, { recursive: true });
  const tempPath = `${DB_FILE_PATH}.tmp`;
  fs.writeFileSync(tempPath, payload, 'utf8');
  fs.renameSync(tempPath, DB_FILE_PATH);

  lastPersistedState = serializedState;
  return true;
}

export function flushDbToDisk(force = false) {
  try {
    return writeDbSnapshot(force);
  } catch (error) {
    console.error('[26AS DB] Failed to persist storage:', error.message);
    return false;
  }
}

const flushTimer = setInterval(() => {
  flushDbToDisk(false);
}, Math.max(500, DB_FLUSH_INTERVAL_MS));
if (typeof flushTimer.unref === 'function') flushTimer.unref();

process.once('beforeExit', () => {
  flushDbToDisk(true);
});
process.once('SIGINT', () => {
  flushDbToDisk(true);
  process.exit(0);
});
process.once('SIGTERM', () => {
  flushDbToDisk(true);
  process.exit(0);
});

// Ensure persisted file exists and mirrors initial in-memory state at startup.
flushDbToDisk(true);

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

export function createEntity(payload) {
  return { id: uid(), createdAt: now(), updatedAt: now(), ...payload };
}

export function pushAudit(actorId, action, entityName, entityId, before, after, meta = {}) {
  db.auditLogs.push(createEntity({
    actorId: actorId || 'system',
    userId: actorId || 'system',
    action,
    entityName,
    entityType: entityName,
    entityId,
    before,
    after,
    timestamp: now(),
    reconciliationRunId: meta.reconciliationRunId || null,
    clientId: meta.clientId || null,
    clientYearId: meta.clientYearId || null
  }));
}
