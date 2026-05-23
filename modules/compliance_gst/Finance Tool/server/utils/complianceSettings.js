const pool = require('../config/database');

const DEFAULT_COMPLIANCE_SETTINGS = {
  timezone: 'Asia/Kolkata',
  filingFrequency: 'monthly',
  statutory: {
    gstr1DueDay: 11,
    gstr3bDueDay: 20,
    gstr2bExpectedDay: 14,
    quarterlyGstr1DueDay: 13,
    quarterlyGstr3bDueDay: 22,
  },
  internal: {
    gstr1TargetDay: 9,
    gstr3bTargetDay: 18,
    gstr2bTargetDay: 14,
    quarterlyGstr1TargetDay: 11,
    quarterlyGstr3bTargetDay: 20,
  },
  graceDays: 0,
  imsApprovalWorkflow: {
    enabled: false,
    allowSelfApproval: false,
    autoApplyNoAction: true,
  },
  complianceOverrideWorkflow: {
    enabled: true,
    requireApproval: true,
    allowSelfApproval: false,
  },
  complianceControl: {
    enforceReturnPeriodSelection: true,
    strictPeriodLock: false,
    dueAlertDays: 5,
  },
  dataQuality: {
    strictGstinValidation: true,
    duplicateInvoiceGuard: true,
    anomalyAlerts: true,
    auditTrailRequired: true,
  },
};

function toBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'y', 'on'].includes(normalized)) return true;
    if (['false', '0', 'no', 'n', 'off'].includes(normalized)) return false;
  }
  if (typeof value === 'number') return value !== 0;
  return fallback;
}

function toPositiveInteger(value, fallback) {
  const parsed = Number(value);
  if (Number.isInteger(parsed) && parsed > 0) return parsed;
  return fallback;
}

function safeObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeFilingFrequency(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return normalized === 'quarterly' ? 'quarterly' : 'monthly';
}

function normalizeComplianceSettings(raw) {
  const root = safeObject(raw);
  const statutoryRaw = safeObject(root.statutory);
  const internalRaw = safeObject(root.internal);
  const imsApprovalRaw = safeObject(root.imsApprovalWorkflow);
  const overrideRaw = safeObject(root.complianceOverrideWorkflow);
  const controlRaw = safeObject(root.complianceControl);
  const qualityRaw = safeObject(root.dataQuality);

  return {
    timezone: typeof root.timezone === 'string' && root.timezone.trim()
      ? root.timezone.trim()
      : DEFAULT_COMPLIANCE_SETTINGS.timezone,
    filingFrequency: normalizeFilingFrequency(root.filingFrequency),
    statutory: {
      gstr1DueDay: toPositiveInteger(statutoryRaw.gstr1DueDay, DEFAULT_COMPLIANCE_SETTINGS.statutory.gstr1DueDay),
      gstr3bDueDay: toPositiveInteger(statutoryRaw.gstr3bDueDay, DEFAULT_COMPLIANCE_SETTINGS.statutory.gstr3bDueDay),
      gstr2bExpectedDay: toPositiveInteger(statutoryRaw.gstr2bExpectedDay, DEFAULT_COMPLIANCE_SETTINGS.statutory.gstr2bExpectedDay),
      quarterlyGstr1DueDay: toPositiveInteger(
        statutoryRaw.quarterlyGstr1DueDay,
        DEFAULT_COMPLIANCE_SETTINGS.statutory.quarterlyGstr1DueDay
      ),
      quarterlyGstr3bDueDay: toPositiveInteger(
        statutoryRaw.quarterlyGstr3bDueDay,
        DEFAULT_COMPLIANCE_SETTINGS.statutory.quarterlyGstr3bDueDay
      ),
    },
    internal: {
      gstr1TargetDay: toPositiveInteger(internalRaw.gstr1TargetDay, DEFAULT_COMPLIANCE_SETTINGS.internal.gstr1TargetDay),
      gstr3bTargetDay: toPositiveInteger(internalRaw.gstr3bTargetDay, DEFAULT_COMPLIANCE_SETTINGS.internal.gstr3bTargetDay),
      gstr2bTargetDay: toPositiveInteger(internalRaw.gstr2bTargetDay, DEFAULT_COMPLIANCE_SETTINGS.internal.gstr2bTargetDay),
      quarterlyGstr1TargetDay: toPositiveInteger(
        internalRaw.quarterlyGstr1TargetDay,
        DEFAULT_COMPLIANCE_SETTINGS.internal.quarterlyGstr1TargetDay
      ),
      quarterlyGstr3bTargetDay: toPositiveInteger(
        internalRaw.quarterlyGstr3bTargetDay,
        DEFAULT_COMPLIANCE_SETTINGS.internal.quarterlyGstr3bTargetDay
      ),
    },
    graceDays: Math.max(0, Number.parseInt(String(root.graceDays ?? DEFAULT_COMPLIANCE_SETTINGS.graceDays), 10) || 0),
    imsApprovalWorkflow: {
      enabled: toBoolean(imsApprovalRaw.enabled, DEFAULT_COMPLIANCE_SETTINGS.imsApprovalWorkflow.enabled),
      allowSelfApproval: toBoolean(
        imsApprovalRaw.allowSelfApproval,
        DEFAULT_COMPLIANCE_SETTINGS.imsApprovalWorkflow.allowSelfApproval
      ),
      autoApplyNoAction: toBoolean(
        imsApprovalRaw.autoApplyNoAction,
        DEFAULT_COMPLIANCE_SETTINGS.imsApprovalWorkflow.autoApplyNoAction
      ),
    },
    complianceOverrideWorkflow: {
      enabled: toBoolean(overrideRaw.enabled, DEFAULT_COMPLIANCE_SETTINGS.complianceOverrideWorkflow.enabled),
      requireApproval: toBoolean(
        overrideRaw.requireApproval,
        DEFAULT_COMPLIANCE_SETTINGS.complianceOverrideWorkflow.requireApproval
      ),
      allowSelfApproval: toBoolean(
        overrideRaw.allowSelfApproval,
        DEFAULT_COMPLIANCE_SETTINGS.complianceOverrideWorkflow.allowSelfApproval
      ),
    },
    complianceControl: {
      enforceReturnPeriodSelection: toBoolean(
        controlRaw.enforceReturnPeriodSelection,
        DEFAULT_COMPLIANCE_SETTINGS.complianceControl.enforceReturnPeriodSelection
      ),
      strictPeriodLock: toBoolean(controlRaw.strictPeriodLock, DEFAULT_COMPLIANCE_SETTINGS.complianceControl.strictPeriodLock),
      dueAlertDays: toPositiveInteger(controlRaw.dueAlertDays, DEFAULT_COMPLIANCE_SETTINGS.complianceControl.dueAlertDays),
    },
    dataQuality: {
      strictGstinValidation: toBoolean(
        qualityRaw.strictGstinValidation,
        DEFAULT_COMPLIANCE_SETTINGS.dataQuality.strictGstinValidation
      ),
      duplicateInvoiceGuard: toBoolean(
        qualityRaw.duplicateInvoiceGuard,
        DEFAULT_COMPLIANCE_SETTINGS.dataQuality.duplicateInvoiceGuard
      ),
      anomalyAlerts: toBoolean(qualityRaw.anomalyAlerts, DEFAULT_COMPLIANCE_SETTINGS.dataQuality.anomalyAlerts),
      auditTrailRequired: toBoolean(
        qualityRaw.auditTrailRequired,
        DEFAULT_COMPLIANCE_SETTINGS.dataQuality.auditTrailRequired
      ),
    },
  };
}

async function getComplianceSettings(clientId) {
  const parsedClientId = Number(clientId);
  if (!Number.isInteger(parsedClientId) || parsedClientId <= 0) {
    return normalizeComplianceSettings({});
  }

  try {
    const result = await pool.query(
      `SELECT settings
       FROM compliance_settings
       WHERE client_id = $1
       LIMIT 1`,
      [parsedClientId]
    );
    if (!result.rows.length) return normalizeComplianceSettings({});
    return normalizeComplianceSettings(result.rows[0].settings || {});
  } catch (error) {
    console.error('Get compliance settings helper error:', error);
    return normalizeComplianceSettings({});
  }
}

module.exports = {
  DEFAULT_COMPLIANCE_SETTINGS,
  normalizeComplianceSettings,
  getComplianceSettings,
};
