import crypto from 'crypto';

export const db = {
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
  portalAutomationRuns: []
};

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

export function createEntity(payload) {
  return { id: uid(), createdAt: now(), updatedAt: now(), ...payload };
}

export function pushAudit(actorId, action, entityName, entityId, before, after) {
  db.auditLogs.push(createEntity({ actorId: actorId || 'system', action, entityName, entityId, before, after }));
}
