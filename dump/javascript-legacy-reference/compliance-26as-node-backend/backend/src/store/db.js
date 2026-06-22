import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../../../');
const LOCAL_ENV_PATH = path.resolve(__dirname, '../../.env');
const PLATFORM_ENV_PATH = path.join(REPO_ROOT, 'platform', 'backend', '.env');
const DB_FLUSH_INTERVAL_MS = Number(process.env.COMPLIANCE_26AS_DB_FLUSH_MS || 1000);
const DB_POOL_SIZE = Number(process.env.COMPLIANCE_26AS_DB_POOL_SIZE || 3);
const DB_STATE_TABLE = normalizeTableName(process.env.COMPLIANCE_26AS_STATE_TABLE || 'compliance_26as_state');
const DB_STATE_ROW_ID = 1;

let pool = null;
let flushTimer = null;
let flushInFlight = null;
let isStoreInitialized = false;
let isShuttingDown = false;

function normalizeTableName(name) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error(`Invalid COMPLIANCE_26AS_STATE_TABLE value: "${name}"`);
  }
  return name;
}

function quotedTableName() {
  return `"${DB_STATE_TABLE}"`;
}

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
    reconciliationImpactSummaries: [],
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
    customerProfiles: [],
    profileUploadConfigs: [],
    tdsReceivablesFinalRows: [],
    tdsReceivablesSectionMaps: [],
    reconHubSavedSnapshots: [],
    taxBridgeMappings: [],
    taxBridgeSplitAllocations: [],
    reportArtifacts: []
  };
}

function hydrateDbState(targetDb, sourceDb) {
  if (!sourceDb || typeof sourceDb !== 'object') return;
  Object.keys(targetDb).forEach((key) => {
    if (Array.isArray(sourceDb[key])) targetDb[key] = sourceDb[key];
  });
}

function applyEnvFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split(/\r?\n/);
    lines.forEach((lineRaw) => {
      const line = lineRaw.trim();
      if (!line || line.startsWith('#')) return;

      const firstEq = line.indexOf('=');
      if (firstEq < 1) return;

      const key = line.slice(0, firstEq).trim();
      if (!key || process.env[key]) return;

      let value = line.slice(firstEq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    });
  } catch (error) {
    console.warn(`[26AS DB] Failed to read env file ${filePath}:`, error.message);
  }
}

function resolveConnectionString() {
  const direct = process.env.COMPLIANCE_26AS_DATABASE_URL || process.env.DATABASE_URL;
  if (direct) return direct;

  [LOCAL_ENV_PATH, PLATFORM_ENV_PATH].forEach(applyEnvFile);
  const fromEnvFiles = process.env.COMPLIANCE_26AS_DATABASE_URL || process.env.DATABASE_URL;
  if (fromEnvFiles) return fromEnvFiles;

  throw new Error(
    'Missing database URL. Set COMPLIANCE_26AS_DATABASE_URL or DATABASE_URL in module/compliance_26AS/backend/.env or platform/backend/.env.'
  );
}

async function ensureStateTableExists() {
  const table = quotedTableName();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ${table} (
      id SMALLINT PRIMARY KEY,
      version INTEGER NOT NULL DEFAULT 1,
      saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      data JSONB NOT NULL
    )
  `);
}

async function loadPersistedDb() {
  try {
    const table = quotedTableName();
    const result = await pool.query(`SELECT data FROM ${table} WHERE id = $1 LIMIT 1`, [DB_STATE_ROW_ID]);
    if (!result.rows.length) return null;
    const rawData = result.rows[0].data;
    if (!rawData) return null;
    if (typeof rawData === 'string') return JSON.parse(rawData);
    if (typeof rawData === 'object') return rawData;
  } catch (error) {
    console.error('[26AS DB] Failed to read persisted storage:', error.message);
    throw error;
  }
  return null;
}

export const db = createDefaultDb();
let lastPersistedState = JSON.stringify(db);

async function writeDbSnapshot(force = false) {
  if (!pool) return false;

  const serializedState = JSON.stringify(db);
  if (!force && serializedState === lastPersistedState) return false;

  const table = quotedTableName();
  await pool.query(
    `
      INSERT INTO ${table} (id, version, saved_at, data)
      VALUES ($1, $2, $3, $4::jsonb)
      ON CONFLICT (id)
      DO UPDATE
      SET version = EXCLUDED.version,
          saved_at = EXCLUDED.saved_at,
          data = EXCLUDED.data
    `,
    [DB_STATE_ROW_ID, 1, new Date().toISOString(), JSON.stringify(db)]
  );

  lastPersistedState = serializedState;
  return true;
}

export async function flushDbToDatabase(force = false) {
  if (!pool) return false;
  if (flushInFlight) {
    const currentFlush = flushInFlight;
    if (!force) return currentFlush;
    await currentFlush;
    return flushDbToDatabase(true);
  }

  flushInFlight = (async () => {
    try {
      return await writeDbSnapshot(force);
    } catch (error) {
      console.error('[26AS DB] Failed to persist storage:', error.message);
      return false;
    } finally {
      flushInFlight = null;
    }
  })();

  return flushInFlight;
}

function startFlushTimer() {
  if (flushTimer) clearInterval(flushTimer);
  flushTimer = setInterval(() => {
    void flushDbToDatabase(false);
  }, Math.max(500, DB_FLUSH_INTERVAL_MS));
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

async function shutdownStore(reason) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  try {
    await flushDbToDatabase(true);
  } finally {
    if (flushTimer) {
      clearInterval(flushTimer);
      flushTimer = null;
    }
    if (pool) {
      const activePool = pool;
      pool = null;
      await activePool.end();
    }
    if (reason === 'SIGINT' || reason === 'SIGTERM') process.exit(0);
  }
}

function registerProcessHooks() {
  process.once('beforeExit', () => {
    if (!isShuttingDown) void flushDbToDatabase(true);
  });
  process.once('SIGINT', () => {
    void shutdownStore('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdownStore('SIGTERM');
  });
}

export async function initializeDbStore() {
  if (isStoreInitialized) return;

  const connectionString = resolveConnectionString();
  pool = new Pool({
    connectionString,
    max: Number.isFinite(DB_POOL_SIZE) && DB_POOL_SIZE > 0 ? DB_POOL_SIZE : 3
  });

  pool.on('error', (error) => {
    console.error('[26AS DB] Unexpected PostgreSQL client error:', error.message);
  });

  try {
    await ensureStateTableExists();
    hydrateDbState(db, await loadPersistedDb());
    lastPersistedState = JSON.stringify(db);
    await writeDbSnapshot(true);
    startFlushTimer();
    registerProcessHooks();
    isStoreInitialized = true;
    console.log(`[26AS DB] Using Supabase/Postgres persistence (${DB_STATE_TABLE})`);
  } catch (error) {
    if (pool) {
      const activePool = pool;
      pool = null;
      await activePool.end();
    }
    throw error;
  }
}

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
