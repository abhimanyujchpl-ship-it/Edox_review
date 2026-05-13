const API_BASE = import.meta.env.VITE_TRACKER_API_BASE_URL || "http://127.0.0.1:5101/api";
const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";

function getSelectedEntityId() {
  return String(localStorage.getItem("tracker_selected_entity_id") || "").trim();
}

function authHeaders() {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function addEntityToPath(path, entityId) {
  const joiner = String(path).includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

function addMethodToPath(path, method) {
  const joiner = String(path).includes("?") ? "&" : "?";
  return `${path}${joiner}method=${encodeURIComponent(method || "SLM")}`;
}

export async function fetchFixedAssetJson(path, init, options = {}) {
  const entityId = String(options.entityId || getSelectedEntityId()).trim();
  if (!entityId) {
    throw new Error(ENTITY_REQUIRED_MESSAGE);
  }
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.headers || {}),
      ...authHeaders()
    }
  });

  if (!response.ok) {
    const raw = await response.text();
    throw new Error(raw || `Request failed: ${response.status}`);
  }

  return response.json();
}

export function getMonthlyFarReport(month, year, method = "SLM") {
  return fetchFixedAssetJson(addEntityToPath(addMethodToPath(`/fixed-assets/reports/monthly-far?month=${month}&year=${year}`, method), getSelectedEntityId()));
}

export function getScheduleIIIReport(method = "SLM") {
  return fetchFixedAssetJson(addEntityToPath(addMethodToPath("/fixed-assets/reports/schedule-iii", method), getSelectedEntityId()));
}
