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

export async function fetchTracesSessionStatus(entityId?: string) {
  const entity_id = (entityId || "").trim() || getSelectedEntityId();
  if (!entity_id) {
    return { entityId: "", tanNumber: null, sessionStatus: "INACTIVE", lastLoginAt: null, hasValidSession: false } as const;
  }
  const response = await api.get(`/external-connectors/traces/status/${entity_id}`);
  return response.data;
}

export async function triggerTracesLogin(tanNumber?: string) {
  const payload = tanNumber?.trim() ? { tanNumber: tanNumber.trim().toUpperCase() } : {};
  const response = await api.post("/external-connectors/traces/open-login", withTracesUserContext(payload));
  return response.data;
}

export async function refreshTracesCaptcha() {
  const response = await api.post("/external-connectors/traces/captcha/refresh", withTracesUserContext());
  return response.data;
}

export async function submitTracesLogin(payload: { tanNumber?: string; password: string; captchaValue: string }) {
  const response = await api.post("/external-connectors/traces/submit-login", withTracesUserContext(payload));
  return response.data;
}

export async function fetchTraceDownloads(payload: Record<string, unknown>) {
  const response = await api.post("/external-connectors/traces/downloads/fetch", withTracesUserContext(payload));
  return response.data;
}

export async function downloadTraceFile(id: number, requestNumber?: string | null) {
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
      requestNumber: requestNumber || undefined,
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

export async function selectTraceDownloadRow(requestNumber: string, row?: Record<string, unknown>) {
  const entity_id = getSelectedEntityId();
  const response = await api.post("/external-connectors/traces/select-row", {
    entity_id,
    entityId: entity_id,
    userId: entity_id,
    request_number: requestNumber,
    requestNumber,
    row,
  });
  return response.data;
}

export async function redownloadTraceFile(id: number) {
  const entity_id = getSelectedEntityId();
  const response = await api.post("/external-connectors/traces/downloads/redownload", { id, entity_id });
  return response.data;
}

export async function deleteTraceFile(id: number) {
  const entity_id = getSelectedEntityId();
  const response = await api.delete(`/external-connectors/traces/downloads/${id}`, { params: { entity_id } });
  return response.data;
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

export async function fetchTraceDownloadsCache() {
  const entity_id = getSelectedEntityId();
  const response = await api.get("/external-connectors/traces/downloads/cache", { params: { entity_id } });
  return response.data;
}

export async function fetchTraceDownloadHistory() {
  const entity_id = getSelectedEntityId();
  const response = await api.get("/external-connectors/traces/downloads/history", { params: { entity_id } });
  return response.data;
}

export async function downloadTraceHistoryFile(documentId: number, requestNumber?: string | null) {
  const entity_id = getSelectedEntityId();
  const normalizedRequestNumber = String(requestNumber || "").trim();
  const endpoint = normalizedRequestNumber
    ? "/external-connectors/traces/downloads/history/download"
    : `/external-connectors/traces/downloads/history/download/${documentId}`;
  const response = await api.get(endpoint, {
    params: {
      entity_id,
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

export async function deleteTraceHistoryDocument(documentId: number) {
  const entity_id = getSelectedEntityId();
  const response = await api.delete(`/external-connectors/traces/downloads/history/${documentId}`, { params: { entity_id } });
  return response.data;
}
