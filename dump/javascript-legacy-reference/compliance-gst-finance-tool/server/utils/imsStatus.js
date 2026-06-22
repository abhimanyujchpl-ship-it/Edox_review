const IMS_ACTION_STATUSES = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  NO_ACTION: 'NO_ACTION',
};

const IMS_STATUS_ALIASES = {
  A: IMS_ACTION_STATUSES.ACCEPTED,
  ACCEPT: IMS_ACTION_STATUSES.ACCEPTED,
  ACCEPTED: IMS_ACTION_STATUSES.ACCEPTED,
  R: IMS_ACTION_STATUSES.REJECTED,
  REJECT: IMS_ACTION_STATUSES.REJECTED,
  REJECTED: IMS_ACTION_STATUSES.REJECTED,
  N: IMS_ACTION_STATUSES.NO_ACTION,
  NOACTION: IMS_ACTION_STATUSES.NO_ACTION,
  NO_ACTION: IMS_ACTION_STATUSES.NO_ACTION,
  P: IMS_ACTION_STATUSES.PENDING,
  PENDING: IMS_ACTION_STATUSES.PENDING,
};

const BOE_DOCUMENT_TYPES = new Set(['IMPG', 'IMPGA', 'IMPGSEZ', 'IMPGSEZA']);

function normalizeImsStatus(value, fallback = IMS_ACTION_STATUSES.PENDING) {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (!normalized) return fallback;
  if (IMS_STATUS_ALIASES[normalized]) return IMS_STATUS_ALIASES[normalized];
  const compact = normalized.replace(/_/g, '');
  if (IMS_STATUS_ALIASES[compact]) return IMS_STATUS_ALIASES[compact];
  return fallback;
}

function deriveEffectiveImsStatus(actionStatus, portalStatus) {
  if (actionStatus) return normalizeImsStatus(actionStatus);
  return normalizeImsStatus(portalStatus);
}

function isBoeDocumentType(documentType) {
  return BOE_DOCUMENT_TYPES.has(String(documentType || '').trim().toUpperCase());
}

module.exports = {
  IMS_ACTION_STATUSES,
  normalizeImsStatus,
  deriveEffectiveImsStatus,
  isBoeDocumentType,
};
