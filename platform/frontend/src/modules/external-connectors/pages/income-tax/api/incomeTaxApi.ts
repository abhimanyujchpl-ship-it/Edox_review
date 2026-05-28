import api from "../../../../../lib/api";

const BASE_PATH = "/external-connectors/income-tax";
export type IncomeTaxWorkflowType = "deductor" | "tax_payer";

export type IncomeTaxFileItem = {
  fileId: string;
  id?: string;
  category?: string;
  source?: string;
  assessmentYear?: string;
  assessmentYearDisplay?: string;
  assessmentYearLabel?: string;
  assessmentYearValue?: string;
  financialYear?: string;
  documentKind?: string;
  documentType?: string;
  sourceModule?: string;
  downloadStatus?: string;
  filingType?: string;
  latestStatus?: string;
  latestStatusDate?: string;
  acknowledgementNo?: string;
  filingDate?: string;
  itrType?: string;
  filedBy?: string;
  filingSection?: string;
  portalCardIndex?: number | null;
  returnRecordUid?: string | null;
  statusHistory?: Array<{ status?: string; date?: string; order?: number }>;
  viewAs?: string;
  fileName?: string;
  originalFileName?: string;
  storedFileName?: string;
  mimeType?: string;
  fileType?: string;
  fileSize?: number;
  size?: number;
  downloadedAt?: string;
  createdAt?: string;
};

export type IncomeTaxFiledReturnRow = IncomeTaxFileItem & {
  fileId: string;
  assessmentYear?: string;
  assessmentYearDisplay?: string;
  documentType?: string;
  downloadStatus?: string;
};

export type IncomeTaxFiledReturnGroup = {
  assessmentYear: string;
  assessmentYearDisplay?: string | null;
  latestRow: IncomeTaxFiledReturnRow | null;
  otherRows: IncomeTaxFiledReturnRow[];
  rowCount: number;
  hasMore: boolean;
};

export type IncomeTaxFiledReturnsResponse = {
  workflowType?: IncomeTaxWorkflowType;
  groupedRows: IncomeTaxFiledReturnGroup[];
  allRows: IncomeTaxFiledReturnRow[];
  totalGroups: number;
  totalRows: number;
  entity_id?: string;
};

export type IncomeTaxFileFilters = {
  category?: string;
  source?: string;
  documentKind?: string;
  assessmentYear?: string;
  financialYear?: string;
};

export type IncomeTaxJobItem = {
  jobId: string;
  type: string;
  status: string;
  progressStep?: string;
  error?: string;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string;
  result?: Record<string, unknown>;
};

export type IncomeTaxSessionStatus = {
  sessionKey?: string;
  sessionId?: string;
  status: string;
  active?: boolean;
  portalUserIdMasked?: string | null;
  portalSessionTime?: string | null;
  createdAt?: string | null;
  lastActiveAt?: string | null;
  currentJobId?: string | null;
  error?: string | null;
  challengeType?: string | null;
};

export type IncomeTaxEpayTaxOption = {
  actCode?: string;
  title: string;
  descriptionLines: string[];
  selected?: boolean;
  inputId?: string;
  value?: string;
};

export type IncomeTaxEpayTaxOpenResponse = {
  status?: string;
  workflowType?: IncomeTaxWorkflowType;
  entity_id?: string;
  dashboardUrl?: string;
  content?: {
    heading?: string;
    options?: IncomeTaxEpayTaxOption[];
    currentUrl?: string;
  };
  steps?: Array<{ at?: string; step?: string }>;
  tableSync?: {
    persisted?: boolean;
    rowsPersisted?: number;
    capturedAt?: string;
    tabs?: Array<{ tabKey?: string; tabLabel?: string; rowsPersisted?: number }>;
    error?: string;
  };
};

export type IncomeTaxEpayTaxTabKey = "saved_drafts" | "generated_challans" | "payment_history";

export type IncomeTaxEpayApplicableAct = {
  applicableActKey: string;
  applicableActLabel: string;
  portalOrder?: number | null;
  fetchedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export type IncomeTaxEpayTaxRow = {
  id: string;
  tabKey: IncomeTaxEpayTaxTabKey;
  tabLabel?: string;
  tabType?: string;
  rowKey: string;
  rowUid?: string | null;
  rowHash?: string | null;
  applicableActKey?: string | null;
  applicableActLabel?: string | null;
  assessmentYear?: string | null;
  typeOfPayment?: string | null;
  paymentType?: string | null;
  taxYear?: string | null;
  savedOn?: string | null;
  crn?: string | null;
  cin?: string | null;
  bankReferenceNumber?: string | null;
  paymentDateTime?: string | null;
  amount?: string | null;
  mode?: string | null;
  status?: string | null;
  createdOn?: string | null;
  validTill?: string | null;
  fileId?: string | null;
  originalFileName?: string | null;
  storedFileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  storageKey?: string | null;
  downloadStatus?: string | null;
  downloadedAt?: string | null;
  hasStoredFile?: boolean;
  sourceUrl?: string | null;
  sourceCapturedAt?: string | null;
  portalRowIndex?: number | null;
  portalPageNumber?: number | null;
  lastSeenAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  portalRow?: Record<string, unknown> | null;
};

export type IncomeTaxEpayTaxTabSummary = {
  tabKey: IncomeTaxEpayTaxTabKey;
  tabLabel: string;
  rowCount: number;
  lastSyncedAt?: string | null;
};

export type IncomeTaxEpayTaxRowsResponse = {
  items: IncomeTaxEpayTaxRow[];
  total: number;
  page: number;
  pageSize: number;
  tabKey: IncomeTaxEpayTaxTabKey;
  tabType?: string;
  tabLabel: string;
  tabs: IncomeTaxEpayTaxTabSummary[];
  filterOptions?: {
    taxYears?: string[];
    paymentTypes?: string[];
  };
  applicableActKey?: string | null;
  applicableActLabel?: string | null;
  entity_id?: string;
  workflowType?: IncomeTaxWorkflowType;
};

export type IncomeTaxEpaySyncResponse = {
  status?: string;
  syncStatus?: "success" | "partial" | "failed" | string;
  acts?: IncomeTaxEpayApplicableAct[];
  results?: Array<Record<string, unknown>>;
  tableSync?: {
    persisted?: boolean;
    rowsPersisted?: number;
    actsPersisted?: number;
    syncStatus?: string;
    tabs?: Array<Record<string, unknown>>;
    error?: string;
  };
  workflowType?: IncomeTaxWorkflowType;
  entity_id?: string;
};

export type IncomeTaxEpayPaymentHistoryDownloadResponse = {
  status?: string;
  workflowType?: IncomeTaxWorkflowType;
  entity_id?: string;
  applicableActKey?: string;
  applicableActLabel?: string;
  file?: IncomeTaxFileItem | Record<string, unknown>;
  row?: IncomeTaxEpayTaxRow | Record<string, unknown>;
};

export type IncomeTaxForm26AsOption = {
  value: string;
  label: string;
};

export type IncomeTaxForm26AsPrepareResponse = {
  workflowType?: IncomeTaxWorkflowType;
  status?: string;
  assessmentYears: IncomeTaxForm26AsOption[];
  viewTypes: IncomeTaxForm26AsOption[];
  source?: "portal" | "cache" | string;
  cached?: boolean;
};

export type IncomeTaxForm26AsDownloadResponse = {
  workflowType?: IncomeTaxWorkflowType;
  status?: string;
  assessmentYearValue?: string;
  assessmentYearLabel?: string;
  viewType?: string;
  file?: IncomeTaxFileItem | Record<string, unknown>;
};

export type IncomeTaxLogoutWorkflowResult = {
  workflowType?: IncomeTaxWorkflowType;
  status?: string;
  loggedOut?: boolean;
  message?: string;
  code?: string;
  error?: string;
  session?: Record<string, unknown>;
};

export type IncomeTaxLogoutResponse = {
  message?: string;
  workflowType?: IncomeTaxWorkflowType;
  workflowTypes?: IncomeTaxWorkflowType[];
  status?: string;
  loggedOut?: boolean;
  session?: Record<string, unknown>;
  results?: IncomeTaxLogoutWorkflowResult[];
};

export type IncomeTaxApiEnvelope<T> = {
  success: boolean;
  data: T;
  error?: string;
  code?: string;
};

type ApiResponse<T> = {
  data?: T;
  success?: boolean;
  error?: string;
  code?: string;
};

function unwrap<T>(response: ApiResponse<T>): T {
  if (response?.success === false) {
    throw new Error(response?.error || "Income Tax request failed");
  }
  return (response?.data ?? ({} as T));
}

function extractFileName(contentDisposition: string | undefined, fallback = `income-tax-${Date.now()}`) {
  const raw = String(contentDisposition || "");
  const utf8Match = raw.match(/filename\*\s*=\s*utf-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ""));
  }
  const quotedMatch = raw.match(/filename\s*=\s*"([^"]+)"/i);
  if (quotedMatch?.[1]) return quotedMatch[1].trim();
  const plainMatch = raw.match(/filename\s*=\s*([^;]+)/i);
  if (plainMatch?.[1]) return plainMatch[1].trim().replace(/^"|"$/g, "");
  return fallback;
}

export async function getYears(companyId: string, workflowType: IncomeTaxWorkflowType = "deductor") {
  const response = await api.get<ApiResponse<{ years: string[] }>>(`${BASE_PATH}/years`, {
    params: { company_id: companyId, workflowType },
  });
  return unwrap(response.data);
}

export async function runLoginTest(payload: Record<string, unknown>) {
  return loginIncomeTaxSession(payload);
}

export async function loginIncomeTaxSession(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/session/login`, payload);
  return unwrap(response.data);
}

export async function getIncomeTaxSessionStatus(companyId: string, workflowType: IncomeTaxWorkflowType) {
  const response = await api.get<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/session/status`, {
    params: { company_id: companyId, workflowType },
  });
  return unwrap(response.data);
}

export async function refreshIncomeTaxSession(companyId: string, workflowType: IncomeTaxWorkflowType) {
  const response = await api.post<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/session/refresh`, {
    company_id: companyId,
    workflowType,
  });
  return unwrap(response.data);
}

export async function logoutIncomeTaxSession(payload: {
  company_id: string;
  workflowType?: IncomeTaxWorkflowType;
  workflowTypes?: IncomeTaxWorkflowType[];
}) {
  const response = await api.post<ApiResponse<IncomeTaxLogoutResponse>>(`${BASE_PATH}/session/logout`, payload);
  return unwrap(response.data);
}

export async function getSessionStatus(companyId: string, workflowType: IncomeTaxWorkflowType) {
  return getIncomeTaxSessionStatus(companyId, workflowType);
}

export async function startItrDownload(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/itr/download`, payload);
  return unwrap(response.data);
}

export async function startItrBulkDownload(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/itr/bulk-download`, payload);
  return unwrap(response.data);
}

export async function start26AsExport(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/26as/export-pdf`, payload);
  return unwrap(response.data);
}

export async function prepare26As(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<IncomeTaxForm26AsPrepareResponse>>(`${BASE_PATH}/26as/prepare`, payload);
  return unwrap(response.data);
}

export async function download26As(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<IncomeTaxForm26AsDownloadResponse>>(`${BASE_PATH}/26as/download`, payload);
  return unwrap(response.data);
}

export async function get26AsExportStatus(jobId: string, companyId: string, workflowType: IncomeTaxWorkflowType) {
  const response = await api.get<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/26as/export-status/${jobId}`, {
    params: { company_id: companyId, workflowType },
  });
  return unwrap(response.data);
}

export async function startAisExport(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/ais/export`, payload);
  return unwrap(response.data);
}

export async function listFiles(companyId: string, workflowType: IncomeTaxWorkflowType, filters: IncomeTaxFileFilters = {}) {
  const response = await api.get<ApiResponse<{ items: IncomeTaxFileItem[]; total: number }>>(`${BASE_PATH}/files`, {
    params: { company_id: companyId, workflowType, ...filters },
  });
  return unwrap(response.data);
}

export async function listFiledReturns(
  companyId: string,
  workflowType: IncomeTaxWorkflowType,
  filters: {
    assessmentYear?: string;
    documentKind?: string;
  } = {},
) {
  const response = await api.get<ApiResponse<IncomeTaxFiledReturnsResponse>>(`${BASE_PATH}/filed-returns`, {
    params: {
      company_id: companyId,
      workflowType,
      ...filters,
    },
  });
  return unwrap(response.data);
}

async function fetchFileBlob(fileId: string, companyId: string, workflowType: IncomeTaxWorkflowType, mode: "view" | "download") {
  const response = await api.get<Blob>(buildIncomeTaxFileUrl(fileId, companyId, workflowType, mode), {
    responseType: "blob",
  });
  const fileName = extractFileName(response.headers["content-disposition"], `income-tax-${fileId}`);
  const mimeType = String(response.headers["content-type"] || "application/octet-stream");
  const blob = new Blob([response.data], { type: mimeType });
  return { fileName, mimeType, blob };
}

export function buildIncomeTaxFileUrl(
  fileId: string,
  companyId: string,
  workflowType: IncomeTaxWorkflowType,
  mode: "view" | "download" = "download",
) {
  const params = new URLSearchParams({
    company_id: String(companyId || "").trim(),
    workflowType: String(workflowType || "").trim(),
    mode,
  });
  return `${BASE_PATH}/files/${encodeURIComponent(String(fileId || "").trim())}?${params.toString()}`;
}

export function buildIncomeTaxFileBrowserUrl(
  fileId: string,
  companyId: string,
  workflowType: IncomeTaxWorkflowType,
  mode: "view" | "download" = "download",
) {
  const apiBase = String(import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/+$/, "");
  return `${apiBase}${buildIncomeTaxFileUrl(fileId, companyId, workflowType, mode)}`;
}

export async function viewFile(fileId: string, companyId: string, workflowType: IncomeTaxWorkflowType) {
  return fetchFileBlob(fileId, companyId, workflowType, "view");
}

export async function downloadFile(fileId: string, companyId: string, workflowType: IncomeTaxWorkflowType) {
  return fetchFileBlob(fileId, companyId, workflowType, "download");
}

export async function deleteFile(fileId: string, companyId: string, workflowType: IncomeTaxWorkflowType) {
  const response = await api.delete<ApiResponse<{ deleted: boolean; fileId: string }>>(`${BASE_PATH}/files/${fileId}`, {
    params: { company_id: companyId, workflowType },
  });
  return unwrap(response.data);
}

export async function listJobs(companyId: string, workflowType: IncomeTaxWorkflowType) {
  const response = await api.get<ApiResponse<{ items: IncomeTaxJobItem[]; total: number }>>(`${BASE_PATH}/jobs`, {
    params: { company_id: companyId, workflowType },
  });
  return unwrap(response.data);
}

export async function getJob(jobId: string, companyId: string, workflowType: IncomeTaxWorkflowType) {
  const response = await api.get<ApiResponse<{ job: IncomeTaxJobItem }>>(`${BASE_PATH}/jobs/${jobId}`, {
    params: { company_id: companyId, workflowType },
  });
  return unwrap(response.data);
}

export async function refreshCaptcha(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/captcha/refresh`, payload);
  return unwrap(response.data);
}

export async function openEpayTaxDashboard(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<IncomeTaxEpayTaxOpenResponse>>(`${BASE_PATH}/epay-tax/open`, payload);
  return unwrap(response.data);
}

export async function continueEpayTaxSelection(payload: Record<string, unknown>) {
  const response = await api.post<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/epay-tax/continue`, payload);
  return unwrap(response.data);
}

export async function listEpayTaxRows(
  companyId: string,
  workflowType: IncomeTaxWorkflowType,
  filters: {
    tabKey?: IncomeTaxEpayTaxTabKey | string;
    tabType?: IncomeTaxEpayTaxTabKey | string;
    applicableActKey?: string;
    taxYear?: string;
    typeOfPayment?: string;
    status?: string;
    savedOnFrom?: string;
    savedOnTo?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  const response = await api.get<ApiResponse<IncomeTaxEpayTaxRowsResponse>>(`${BASE_PATH}/epay/rows`, {
    params: {
      company_id: companyId,
      workflowType,
      applicableActKey: filters.applicableActKey || undefined,
      tabType: filters.tabType || filters.tabKey || undefined,
      ...filters,
    },
  });
  return unwrap(response.data);
}

export async function listEpayApplicableActs(companyId: string, workflowType: IncomeTaxWorkflowType) {
  const response = await api.get<ApiResponse<{ acts: IncomeTaxEpayApplicableAct[] }>>(`${BASE_PATH}/epay/acts`, {
    params: {
      company_id: companyId,
      workflowType,
    },
  });
  return unwrap(response.data);
}

export async function syncEpayTaxRows(payload: {
  company_id: string;
  workflowType: IncomeTaxWorkflowType;
  applicableActKey?: string;
  applicableActLabel?: string;
  tabs?: string[];
}) {
  const response = await api.post<ApiResponse<IncomeTaxEpaySyncResponse>>(`${BASE_PATH}/epay/sync`, payload);
  return unwrap(response.data);
}

export async function downloadEpayPaymentHistoryRow(payload: {
  company_id: string;
  workflowType: IncomeTaxWorkflowType;
  rowId: string;
  applicableActKey?: string;
  applicableActLabel?: string;
}) {
  const response = await api.post<ApiResponse<IncomeTaxEpayPaymentHistoryDownloadResponse>>(
    `${BASE_PATH}/epay/payment-history/download`,
    payload,
  );
  return unwrap(response.data);
}

export function buildIncomeTaxEpayFileUrl(
  fileId: string,
  companyId: string,
  workflowType: IncomeTaxWorkflowType,
  mode: "view" | "download" = "download",
) {
  const params = new URLSearchParams({
    company_id: String(companyId || "").trim(),
    workflowType: String(workflowType || "").trim(),
    mode,
  });
  return `${BASE_PATH}/epay/files/${encodeURIComponent(String(fileId || "").trim())}?${params.toString()}`;
}

async function fetchEpayFileBlob(fileId: string, companyId: string, workflowType: IncomeTaxWorkflowType, mode: "view" | "download") {
  const response = await api.get<Blob>(buildIncomeTaxEpayFileUrl(fileId, companyId, workflowType, mode), {
    responseType: "blob",
  });
  const fileName = extractFileName(response.headers["content-disposition"], `income-tax-epay-${fileId}`);
  const mimeType = String(response.headers["content-type"] || "application/octet-stream");
  const blob = new Blob([response.data], { type: mimeType });
  return { fileName, mimeType, blob };
}

export async function viewEpayFile(fileId: string, companyId: string, workflowType: IncomeTaxWorkflowType) {
  return fetchEpayFileBlob(fileId, companyId, workflowType, "view");
}

export async function downloadEpayFile(fileId: string, companyId: string, workflowType: IncomeTaxWorkflowType) {
  return fetchEpayFileBlob(fileId, companyId, workflowType, "download");
}

export async function deleteEpayFile(fileId: string, companyId: string, workflowType: IncomeTaxWorkflowType) {
  const response = await api.delete<ApiResponse<{ deleted: boolean; fileId: string }>>(`${BASE_PATH}/epay/files/${fileId}`, {
    params: { company_id: companyId, workflowType },
  });
  return unwrap(response.data);
}

export type IncomeTaxFiledFormsActKey = "income_tax_act_2025" | "income_tax_act_1961" | "other_acts";

export type IncomeTaxFiledFormRow = {
  id: string;
  applicableFormActKey: IncomeTaxFiledFormsActKey | string;
  applicableFormActLabel: string;
  formType: string;
  formName: string;
  statementDescription: string;
  filingsTillDate: string;
  recentlyFiledAssessmentYears: string[];
  hasViewAll: boolean;
  portalCardIndex?: number | null;
  portalPageNumber?: number | null;
  rowUid?: string | null;
  lastSyncedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export type IncomeTaxFiledFormDetailRow = {
  id: string;
  filedFormId: string;
  applicableFormActKey: IncomeTaxFiledFormsActKey | string;
  formType?: string | null;
  formName?: string | null;
  assessmentYear?: string | null;
  assessmentYearDisplay?: string | null;
  filingType?: string | null;
  latestStatus?: string | null;
  latestStatusDate?: string | null;
  acknowledgementNo?: string | null;
  filingDate?: string | null;
  filedBy?: string | null;
  documentType?: "form" | "receipt" | "attachments" | string;
  availableDocuments?: Array<"form" | "receipt" | "attachments" | string>;
  statusHistory?: Array<Record<string, unknown>>;
  fileId?: string | null;
  originalFileName?: string | null;
  storedFileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  storageKey?: string | null;
  downloadedAt?: string | null;
  downloadStatus?: string | null;
  portalCardIndex?: number | null;
  rowUid?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export type IncomeTaxFiledFormsListResponse = {
  items: IncomeTaxFiledFormRow[];
  total: number;
  applicableFormActKey: IncomeTaxFiledFormsActKey | string;
  applicableFormActLabel: string;
  entity_id?: string;
  workflowType?: IncomeTaxWorkflowType;
};

export type IncomeTaxFiledFormsSyncResponse = {
  status?: string;
  syncStatus?: "success" | "partial" | "failed" | string;
  applicableFormActKey?: IncomeTaxFiledFormsActKey | string;
  applicableFormActLabel?: string;
  rows?: IncomeTaxFiledFormRow[];
  tableSync?: {
    persisted?: boolean;
    rowsPersisted?: number;
    capturedAt?: string;
    applicableFormActKey?: string;
    applicableFormActLabel?: string;
  };
  entity_id?: string;
  workflowType?: IncomeTaxWorkflowType;
};

export type IncomeTaxFiledFormsDetailsResponse = {
  filedForm?: IncomeTaxFiledFormRow | Record<string, unknown>;
  details: IncomeTaxFiledFormDetailRow[];
  entity_id?: string;
  workflowType?: IncomeTaxWorkflowType;
  status?: string;
};

export type IncomeTaxFiledFormsDetailDownloadResponse = {
  status?: string;
  documentType?: "form" | "receipt" | "attachments" | string;
  file?: IncomeTaxFileItem | Record<string, unknown>;
  detail?: IncomeTaxFiledFormDetailRow | Record<string, unknown>;
  entity_id?: string;
  workflowType?: IncomeTaxWorkflowType;
};

export async function listFiledFormsRows(
  companyId: string,
  workflowType: IncomeTaxWorkflowType,
  applicableFormActKey: string,
) {
  const response = await api.get<ApiResponse<IncomeTaxFiledFormsListResponse>>(`${BASE_PATH}/filed-forms/list`, {
    params: {
      company_id: companyId,
      workflowType,
      applicableFormActKey,
    },
  });
  return unwrap(response.data);
}

export async function syncFiledFormsRows(payload: {
  company_id: string;
  workflowType: IncomeTaxWorkflowType;
  applicableFormActKey: string;
  applicableFormActLabel?: string;
}) {
  const response = await api.post<ApiResponse<IncomeTaxFiledFormsSyncResponse>>(`${BASE_PATH}/filed-forms/sync`, payload);
  return unwrap(response.data);
}

export async function viewAllFiledFormRows(payload: {
  company_id: string;
  workflowType: IncomeTaxWorkflowType;
  filedFormId: string;
}) {
  const response = await api.post<ApiResponse<IncomeTaxFiledFormsDetailsResponse>>(`${BASE_PATH}/filed-forms/view-all`, payload);
  return unwrap(response.data);
}

export async function listFiledFormDetails(
  companyId: string,
  workflowType: IncomeTaxWorkflowType,
  filedFormId: string,
) {
  const response = await api.get<ApiResponse<IncomeTaxFiledFormsDetailsResponse>>(`${BASE_PATH}/filed-forms/${encodeURIComponent(filedFormId)}/details`, {
    params: {
      company_id: companyId,
      workflowType,
    },
  });
  return unwrap(response.data);
}

export async function downloadFiledFormDetailRow(payload: {
  company_id: string;
  workflowType: IncomeTaxWorkflowType;
  detailRowId: string;
  documentType?: "form" | "receipt" | "attachments" | string;
}) {
  const response = await api.post<ApiResponse<IncomeTaxFiledFormsDetailDownloadResponse>>(
    `${BASE_PATH}/filed-forms/details/download`,
    payload,
  );
  return unwrap(response.data);
}
