const BASE_PATH = "/module/compliance/tds/portal-session-manager";

export const PORTAL_SESSION_MANAGER_ROUTES = {
  base: BASE_PATH,
  traces: `${BASE_PATH}/traces`,
  tracesDashboard: `${BASE_PATH}/traces/dashboard`,
  tracesDeductor: `${BASE_PATH}/traces/deductor`,
  tracesDeductorDownloads: `${BASE_PATH}/traces/deductor/downloads`,
  tracesDeductorCompliance: `${BASE_PATH}/traces/deductor/compliance`,
  tracesDeductorForms: `${BASE_PATH}/traces/deductor/forms`,
  tracesDeductorCommunications: `${BASE_PATH}/traces/deductor/communications`,
  tracesDeductorDefaults: `${BASE_PATH}/traces/deductor/defaults`,
  tracesDeductorStatementsPayments: `${BASE_PATH}/traces/deductor/statements-payments`,
  tracesLegacyDownloads: `${BASE_PATH}/traces/downloads`,
  tracesLegacyCompliance: `${BASE_PATH}/traces/compliance`,
  tracesLegacyForms: `${BASE_PATH}/traces/forms`,
  tracesLegacyCommunications: `${BASE_PATH}/traces/communications`,
  tracesLegacyDefaults: `${BASE_PATH}/traces/defaults`,
  tracesLegacyStatementsPayments: `${BASE_PATH}/traces/statements-payments`,
  incomeTax: `${BASE_PATH}/income-tax`,
  incomeTaxSessionManager: `${BASE_PATH}/income-tax/session-manager`,
  incomeTaxDeductor: `${BASE_PATH}/income-tax/deductor`,
} as const;
