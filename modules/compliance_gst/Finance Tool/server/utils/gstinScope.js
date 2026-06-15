const GSTIN_REGEX = /^[0-9A-Z]{15}$/;

const toPositiveInt = (value) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const normalizeGstin = (value) => {
  const normalized = String(value || '').trim().toUpperCase();
  return GSTIN_REGEX.test(normalized) ? normalized : '';
};

const selectedGstinFromRequest = (req) => normalizeGstin(
  req?.body?.gstin ||
  req?.body?.gstinNumber ||
  req?.body?.selectedGstin ||
  req?.body?.selected_gstin ||
  req?.query?.gstin ||
  req?.query?.gstinNumber ||
  req?.query?.selectedGstin ||
  req?.query?.selected_gstin ||
  req?.platformContext?.selectedGstin ||
  req?.headers?.['x-selected-gstin'] ||
  req?.headers?.['x-company-gstin']
);

const requestedGstinIdFromRequest = (req) =>
  toPositiveInt(
    req?.body?.gstinId ||
    req?.body?.gstin_id ||
    req?.body?.selectedGstinId ||
    req?.body?.selected_gstin_id ||
    req?.query?.gstinId ||
    req?.query?.gstin_id ||
    req?.query?.selectedGstinId ||
    req?.query?.selected_gstin_id
  );

const hasRequestedGstinScope = (req, requestedGstinId = null, gstin = null) =>
  Boolean(toPositiveInt(requestedGstinId) || normalizeGstin(gstin) || selectedGstinFromRequest(req));

const loadPrimaryGstinScope = async (db, clientId) => {
  const primary = await db.query(
    `SELECT id, gstin FROM client_gstins WHERE client_id = $1 ORDER BY is_primary DESC, created_at LIMIT 1`,
    [clientId]
  );
  const row = primary.rows[0];
  return row ? { gstinId: Number(row.id), gstin: normalizeGstin(row.gstin), requested: false } : { gstinId: null, gstin: '', requested: false };
};

const resolveGstinScope = async (db, clientId, req = null, options = {}) => {
  const requestedGstinId = options.requestedGstinId ?? requestedGstinIdFromRequest(req);
  const direct = toPositiveInt(requestedGstinId);
  const selectedGstin = normalizeGstin(options.gstin) || selectedGstinFromRequest(req);
  const requested = Boolean(direct || selectedGstin);

  if (selectedGstin) {
    const lookup = await db.query(
      `SELECT id, gstin FROM client_gstins WHERE client_id = $1 AND UPPER(gstin) = $2 LIMIT 1`,
      [clientId, selectedGstin]
    );
    if (lookup.rows[0]) {
      return {
        gstinId: Number(lookup.rows[0].id),
        gstin: normalizeGstin(lookup.rows[0].gstin),
        requested,
      };
    }
  }

  if (direct) {
    const lookup = await db.query(
      `SELECT id, gstin FROM client_gstins WHERE client_id = $1 AND id = $2 LIMIT 1`,
      [clientId, direct]
    );
    if (lookup.rows[0]) {
      return {
        gstinId: Number(lookup.rows[0].id),
        gstin: normalizeGstin(lookup.rows[0].gstin),
        requested,
      };
    }
  }

  if (requested || options.fallbackToPrimary === false) {
    return { gstinId: null, gstin: selectedGstin, requested };
  }

  return loadPrimaryGstinScope(db, clientId);
};

const resolveGstinId = async (db, clientId, gstin, requestedGstinId, req = null, options = {}) => {
  const scope = await resolveGstinScope(db, clientId, req, { ...options, gstin, requestedGstinId });
  return scope.gstinId;
};

const appendGstinIdScope = (query, params, scope, tableAlias = '') => {
  const column = tableAlias ? `${tableAlias}.gstin_id` : 'gstin_id';
  if (scope?.gstinId) {
    params.push(scope.gstinId);
    return `${query} AND ${column} = $${params.length}`;
  }
  if (scope?.requested) {
    return `${query} AND 1 = 0`;
  }
  return query;
};

const appendGstinTextScope = (query, params, scope, tableAlias = '', options = {}) => {
  const idColumn = tableAlias ? `${tableAlias}.gstin_id` : 'gstin_id';
  const textColumnName = options.textColumn || 'gstin';
  const textColumn = tableAlias ? `${tableAlias}.${textColumnName}` : textColumnName;

  if (scope?.gstinId && scope?.gstin) {
    params.push(scope.gstinId);
    const idParam = params.length;
    params.push(scope.gstin);
    const gstinParam = params.length;
    return `${query} AND (${idColumn} = $${idParam} OR UPPER(COALESCE(${textColumn}, '')) = $${gstinParam})`;
  }
  if (scope?.gstinId) {
    params.push(scope.gstinId);
    return `${query} AND ${idColumn} = $${params.length}`;
  }
  if (scope?.gstin) {
    params.push(scope.gstin);
    return `${query} AND UPPER(COALESCE(${textColumn}, '')) = $${params.length}`;
  }
  if (scope?.requested) {
    return `${query} AND 1 = 0`;
  }
  return query;
};

module.exports = {
  GSTIN_REGEX,
  toPositiveInt,
  normalizeGstin,
  selectedGstinFromRequest,
  requestedGstinIdFromRequest,
  hasRequestedGstinScope,
  resolveGstinScope,
  resolveGstinId,
  appendGstinIdScope,
  appendGstinTextScope,
};
