import api from "../../../../../lib/api";

const BASE_PATH = "/external-connectors/income-tax";
export type IncomeTaxWorkflowType = "deductor" | "tax_payer";

export type IncomeTaxFileItem = {
  fileId: string;
  id?: string;
  category?: string;
  source?: string;
  assessmentYear?: string;
  financialYear?: string;
  documentKind?: string;
  documentType?: string;
  viewAs?: string;
  fileName?: string;
  originalFileName?: string;
  storedFileName?: string;
  mimeType?: string;
  fileSize?: number;
  size?: number;
  downloadedAt?: string;
  createdAt?: string;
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

export type IncomeTaxEpayTaxRow = {
  id: string;
  tabKey: IncomeTaxEpayTaxTabKey;
  tabLabel?: string;
  rowKey: string;
  crn?: string | null;
  paymentType?: string | null;
  taxYear?: string | null;
  amount?: string | null;
  mode?: string | null;
  status?: string | null;
  createdOn?: string | null;
  validTill?: string | null;
  savedOn?: string | null;
  sourceUrl?: string | null;
  sourceCapturedAt?: string | null;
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
  tabLabel: string;
  tabs: IncomeTaxEpayTaxTabSummary[];
  filterOptions?: {
    taxYears?: string[];
    paymentTypes?: string[];
  };
  entity_id?: string;
  workflowType?: IncomeTaxWorkflowType;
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

export async function logoutIncomeTaxSession(companyId: string, workflowType: IncomeTaxWorkflowType) {
  const response = await api.post<ApiResponse<Record<string, unknown>>>(`${BASE_PATH}/session/logout`, {
    company_id: companyId,
    workflowType,
  });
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

async function fetchFileBlob(fileId: string, companyId: string, workflowType: IncomeTaxWorkflowType, mode: "view" | "download") {
  const response = await api.get<Blob>(`${BASE_PATH}/files/${fileId}`, {
    params: { company_id: companyId, workflowType, mode },
    responseType: "blob",
  });
  const fileName = extractFileName(response.headers["content-disposition"], `income-tax-${fileId}`);
  const mimeType = String(response.headers["content-type"] || "application/octet-stream");
  const blob = new Blob([response.data], { type: mimeType });
  return { fileName, mimeType, blob };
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
    taxYear?: string;
    typeOfPayment?: string;
    status?: string;
    savedOnFrom?: string;
    savedOnTo?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  const response = await api.get<ApiResponse<IncomeTaxEpayTaxRowsResponse>>(`${BASE_PATH}/epay-tax/rows`, {
    params: {
      company_id: companyId,
      workflowType,
      ...filters,
    },
  });
  return unwrap(response.data);
}
