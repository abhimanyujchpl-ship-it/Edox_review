import api from "../../../lib/api";
import { AUTH_TOKEN_KEY, SELECTED_LICENSE_KEY } from "../../../lib/authStorage";

function getSelectedEntityId() {
  const raw = window.localStorage.getItem("selected_company_id")
    || window.localStorage.getItem("tracker_selected_entity_id");
  return raw && raw.trim() ? raw.trim() : "";
}

function withTracesUserContext(payload: Record<string, unknown> = {}) {
  const entity_id = getSelectedEntityId();
  return { ...payload, entity_id, entityId: entity_id, userId: entity_id };
}

export type TracesSessionType = "deductor" | "taxpayer";
export const TRACES_DEDUCTOR_SESSION_TYPE: TracesSessionType = "deductor";
export const TRACES_TAXPAYER_SESSION_TYPE: TracesSessionType = "taxpayer";

function extractDownloadFileName(disposition: string | undefined, fallback: string) {
  const header = disposition || "";
  const match = header.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  const value = (match?.[1] || "").trim();
  return value ? decodeURIComponent(value) : fallback;
}

function triggerBrowserDownload(blob: Blob, fileName: string) {
  const objectUrl = window.URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(objectUrl);
}

export async function fetchTracesSessionStatus(entityId?: string, sessionType: TracesSessionType = "deductor") {
  const entity_id = (entityId || "").trim() || getSelectedEntityId();
  if (!entity_id) {
    return { entityId: "", tanNumber: null, sessionStatus: "INACTIVE", lastLoginAt: null, hasValidSession: false } as const;
  }
  const response = await api.get(`/external-connectors/traces/status/${entity_id}`, { params: { sessionType } });
  return response.data;
}

export async function triggerTracesLogin(options?: string | { tanNumber?: string; panNumber?: string; sessionType?: TracesSessionType }) {
  const payload = typeof options === "string"
    ? (options.trim() ? { tanNumber: options.trim().toUpperCase(), sessionType: "deductor" as TracesSessionType } : { sessionType: "deductor" as TracesSessionType })
    : {
        sessionType: options?.sessionType || "deductor",
        ...(options?.tanNumber?.trim() ? { tanNumber: options.tanNumber.trim().toUpperCase() } : {}),
        ...(options?.panNumber?.trim() ? { panNumber: options.panNumber.trim().toUpperCase() } : {}),
      };
  const response = await api.post("/external-connectors/traces/open-login", withTracesUserContext(payload));
  return response.data;
}

export async function refreshTracesCaptcha(sessionType: TracesSessionType = "deductor") {
  const response = await api.post("/external-connectors/traces/captcha/refresh", withTracesUserContext({ sessionType }));
  return response.data;
}

export async function submitTracesLogin(payload: { tanNumber?: string; panNumber?: string; sessionType?: TracesSessionType; password: string; captchaValue: string }) {
  const response = await api.post("/external-connectors/traces/submit-login", withTracesUserContext(payload));
  return response.data;
}

export type TaxpayerOtpMode = "mobile" | "email";

export async function sendTaxpayerLoginOtp(payload: { otpMode: TaxpayerOtpMode }) {
  const response = await api.post("/external-connectors/traces/taxpayer/otp/send", withTracesUserContext({
    sessionType: TRACES_TAXPAYER_SESSION_TYPE,
    otpMode: payload.otpMode,
  }));
  return response.data;
}

export async function submitTaxpayerLoginOtp(payload: { otp: string }) {
  const response = await api.post("/external-connectors/traces/taxpayer/otp/submit", withTracesUserContext({
    sessionType: TRACES_TAXPAYER_SESSION_TYPE,
    otp: payload.otp,
  }));
  return response.data;
}

export async function resendTaxpayerLoginOtp(payload: { otpMode: TaxpayerOtpMode }) {
  const response = await api.post("/external-connectors/traces/taxpayer/otp/resend", withTracesUserContext({
    sessionType: TRACES_TAXPAYER_SESSION_TYPE,
    otpMode: payload.otpMode,
  }));
  return response.data;
}

export async function requestTaxpayerTaxCredit(payload: { assessmentYear: string; assessmentYearLabel?: string; viewType: string }) {
  const entity_id = getSelectedEntityId();
  const token = window.localStorage.getItem(AUTH_TOKEN_KEY) || "";
  const selectedLicenseId = window.localStorage.getItem(SELECTED_LICENSE_KEY) || "";
  const baseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined) || "/api";
  const requestUrl = `${baseUrl.replace(/\/$/, "")}/external-connectors/traces/taxpayer/tax-credit/view-download`;

  const response = await fetch(requestUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(selectedLicenseId ? { "x-license-id": selectedLicenseId } : {}),
    },
    body: JSON.stringify(withTracesUserContext({
      sessionType: "taxpayer",
      assessmentYear: payload.assessmentYear,
      assessmentYearLabel: payload.assessmentYearLabel,
      viewType: payload.viewType,
    })),
  });

  const contentType = response.headers.get("content-type") || "";
  if (!response.ok) {
    let message = "Failed to fetch/download Form 26AS.";
    if (contentType.includes("application/json")) {
      const errorJson = await response.json().catch(() => null);
      message = errorJson?.detail || errorJson?.error || errorJson?.message || message;
    }
    throw new Error(message);
  }

  if (contentType.includes("application/json")) {
    const json = await response.json();
    if (payload.viewType !== "HTML" && json?.historyId) {
      await downloadTaxpayerTaxCreditHistoryFile(String(json.historyId));
      return { ...json, downloaded: true };
    }
    return json;
  }

  const blob = await response.blob();
  const fallbackExt = payload.viewType === "PDF" ? "pdf" : payload.viewType === "Excel" ? "xls" : payload.viewType === "Text" ? "txt" : "html";
  const fallbackName = `form-26as-${payload.assessmentYear}.${fallbackExt}`;
  const fileName = extractDownloadFileName(response.headers.get("content-disposition") || "", fallbackName);
  triggerBrowserDownload(blob, fileName);
  return {
    success: true,
    fileName,
    downloaded: true,
    historyId: response.headers.get("x-tax-credit-history-id") || undefined,
    assessmentYear: response.headers.get("x-tax-credit-assessment-year") || payload.assessmentYearLabel || payload.assessmentYear,
    viewType: response.headers.get("x-tax-credit-view-type") || payload.viewType,
  };
}

export async function confirmTaxpayerForm26asRequest(payload: { assessmentYear: string; assessmentYearLabel?: string; viewType: string }) {
  const response = await api.post("/external-connectors/traces/taxpayer/form26as/confirm-request", withTracesUserContext({
    sessionType: "taxpayer",
    assessmentYear: payload.assessmentYear,
    assessmentYearLabel: payload.assessmentYearLabel,
    viewType: payload.viewType,
  }));
  return response.data;
}

export async function cancelTaxpayerForm26asRequest(payload: { assessmentYear: string; assessmentYearLabel?: string; viewType: string }) {
  const response = await api.post("/external-connectors/traces/taxpayer/form26as/cancel-request", withTracesUserContext({
    sessionType: "taxpayer",
    assessmentYear: payload.assessmentYear,
    assessmentYearLabel: payload.assessmentYearLabel,
    viewType: payload.viewType,
  }));
  return response.data;
}

export async function fetchTaxpayerTaxCreditHistory() {
  const entity_id = getSelectedEntityId();
  const response = await api.get("/external-connectors/traces/taxpayer/tax-credit/history", { params: { entity_id } });
  return response.data;
}

export async function downloadTaxpayerTaxCreditHistoryFile(documentId: string) {
  const entity_id = getSelectedEntityId();
  const response = await api.get(`/external-connectors/traces/taxpayer/tax-credit/history/download/${documentId}`, {
    params: { entity_id },
    responseType: "blob",
  });
  const contentTypeHeader = response.headers["content-type"];
  const contentType = typeof contentTypeHeader === "string" ? contentTypeHeader : "application/octet-stream";
  const blob = new Blob([response.data], { type: contentType });
  const disposition = response.headers["content-disposition"];
  const fileName = extractDownloadFileName(typeof disposition === "string" ? disposition : undefined, `tax-credit-${documentId}.zip`);
  triggerBrowserDownload(blob, fileName);
  return { success: true, fileName };
}

export async function deleteTaxpayerTaxCreditHistoryDocument(documentId: string) {
  const entity_id = getSelectedEntityId();
  const response = await api.delete(`/external-connectors/traces/taxpayer/tax-credit/history/${documentId}`, { params: { entity_id } });
  return response.data;
}

export async function fetchTraceDownloads(payload: Record<string, unknown>) {
  const response = await api.post("/external-connectors/traces/downloads/fetch", withTracesUserContext(payload));
  return response.data;
}

function withTaxpayerSession(payload: Record<string, unknown> = {}) {
  return { ...payload, sessionType: TRACES_TAXPAYER_SESSION_TYPE };
}

export async function fetchTaxpayerTraceDownloads(payload: Record<string, unknown>) {
  return fetchTraceDownloads(withTaxpayerSession(payload));
}

export async function downloadTraceFile(id: number, requestNumber?: string | null, sessionType: TracesSessionType = "deductor", row?: Record<string, unknown>) {
  const entity_id = getSelectedEntityId();
  const token = window.localStorage.getItem(AUTH_TOKEN_KEY) || "";
  const selectedLicenseId = window.localStorage.getItem(SELECTED_LICENSE_KEY) || "";
  const baseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined) || "/api";
  const downloadUrl = `${baseUrl.replace(/\/$/, "")}/external-connectors/traces/download`;

  const response = await fetch(downloadUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(selectedLicenseId ? { "x-license-id": selectedLicenseId } : {}),
    },
    body: JSON.stringify({
      id,
      entity_id,
      entityId: entity_id,
      userId: entity_id,
      sessionType,
      requestNumber: requestNumber || undefined,
      row,
    }),
  });

  if (!response.ok) {
    let message = "Download failed";
    try {
      const errorJson = await response.json();
      message = errorJson?.detail || errorJson?.error || errorJson?.message || message;
    } catch {
      // no-op
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const fileName = extractDownloadFileName(response.headers.get("content-disposition") || "", `traces-${id}.zip`);
  triggerBrowserDownload(blob, fileName);

  return { success: true, fileName };
}

export async function downloadTaxpayerTraceFile(id: number, requestNumber?: string | null, row?: Record<string, unknown>) {
  return downloadTraceFile(id, requestNumber, TRACES_TAXPAYER_SESSION_TYPE, row);
}

export async function selectTraceDownloadRow(requestNumber: string, row?: Record<string, unknown>, sessionType: TracesSessionType = "deductor") {
  const entity_id = getSelectedEntityId();
  const response = await api.post("/external-connectors/traces/select-row", {
    entity_id,
    entityId: entity_id,
    userId: entity_id,
    sessionType,
    request_number: requestNumber,
    requestNumber,
    row,
  });
  return response.data;
}

export async function selectTaxpayerTraceDownloadRow(requestNumber: string, row?: Record<string, unknown>) {
  return selectTraceDownloadRow(requestNumber, row, TRACES_TAXPAYER_SESSION_TYPE);
}

export async function redownloadTraceFile(id: number, sessionType: TracesSessionType = "deductor") {
  const entity_id = getSelectedEntityId();
  const response = await api.post("/external-connectors/traces/downloads/redownload", { id, entity_id, sessionType });
  return response.data;
}

export async function redownloadTaxpayerTraceFile(id: number) {
  return redownloadTraceFile(id, TRACES_TAXPAYER_SESSION_TYPE);
}

export async function deleteTraceFile(id: number, sessionType: TracesSessionType = "deductor") {
  const entity_id = getSelectedEntityId();
  const response = await api.delete(`/external-connectors/traces/downloads/${id}`, { params: { entity_id, sessionType } });
  return response.data;
}

export async function deleteTaxpayerTraceFile(id: number) {
  return deleteTraceFile(id, TRACES_TAXPAYER_SESSION_TYPE);
}

export async function fetchTraceStatements(payload: Record<string, unknown>) {
  const response = await api.post("/external-connectors/traces/statements/fetch", withTracesUserContext(payload));
  return response.data;
}

export async function logoutTracesSession() {
  const entity_id = getSelectedEntityId();
  const response = await api.post("/external-connectors/traces/close-session", { entity_id });
  return response.data;
}

export async function fetchTraceDownloadsCache(sessionType: TracesSessionType = "deductor") {
  const entity_id = getSelectedEntityId();
  const response = await api.get("/external-connectors/traces/downloads/cache", { params: { entity_id, sessionType } });
  return response.data;
}

export async function fetchTaxpayerTraceDownloadsCache() {
  return fetchTraceDownloadsCache(TRACES_TAXPAYER_SESSION_TYPE);
}

export async function fetchTraceDownloadHistory(sessionType: TracesSessionType = "deductor") {
  const entity_id = getSelectedEntityId();
  const response = await api.get("/external-connectors/traces/downloads/history", { params: { entity_id, sessionType } });
  return response.data;
}

export async function fetchTaxpayerTraceDownloadHistory() {
  return fetchTraceDownloadHistory(TRACES_TAXPAYER_SESSION_TYPE);
}

export async function downloadTraceHistoryFile(documentId: number, requestNumber?: string | null, sessionType: TracesSessionType = "deductor") {
  const entity_id = getSelectedEntityId();
  const normalizedRequestNumber = String(requestNumber || "").trim();
  const endpoint = normalizedRequestNumber
    ? "/external-connectors/traces/downloads/history/download"
    : `/external-connectors/traces/downloads/history/download/${documentId}`;
  const response = await api.get(endpoint, {
    params: {
      entity_id,
      sessionType,
      ...(normalizedRequestNumber ? { request_number: normalizedRequestNumber } : {}),
    },
    responseType: "blob",
  });
  const contentTypeHeader = response.headers["content-type"];
  const contentType = typeof contentTypeHeader === "string" ? contentTypeHeader : "application/octet-stream";
  const blob = new Blob([response.data], { type: contentType });
  const fallbackName = `${normalizedRequestNumber || documentId}.zip`;
  const disposition = response.headers["content-disposition"];
  const fileName = extractDownloadFileName(typeof disposition === "string" ? disposition : undefined, fallbackName);
  triggerBrowserDownload(blob, fileName);
  return { success: true, fileName };
}

export async function downloadTaxpayerTraceHistoryFile(documentId: number, requestNumber?: string | null) {
  return downloadTraceHistoryFile(documentId, requestNumber, TRACES_TAXPAYER_SESSION_TYPE);
}

export async function deleteTraceHistoryDocument(documentId: number, sessionType: TracesSessionType = "deductor") {
  const entity_id = getSelectedEntityId();
  const response = await api.delete(`/external-connectors/traces/downloads/history/${documentId}`, { params: { entity_id, sessionType } });
  return response.data;
}

export async function deleteTaxpayerTraceHistoryDocument(documentId: number) {
  return deleteTraceHistoryDocument(documentId, TRACES_TAXPAYER_SESSION_TYPE);
}
