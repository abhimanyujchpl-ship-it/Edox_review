const API_BASE = (import.meta.env.VITE_TRACKER_API_BASE_URL || "http://127.0.0.1:5101/api");

function authHeaders() {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  const selectedLicenseId = String(localStorage.getItem("selected_license_id") || "").trim();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(selectedLicenseId ? { "x-license-id": selectedLicenseId } : {})
  };
}

async function request(path, init) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.headers || {}),
      ...authHeaders()
    }
  });

  if (!response.ok) {
    const raw = await response.text();
    try {
      const parsed = JSON.parse(raw);
      throw new Error(parsed?.detail || raw || `Request failed: ${response.status}`);
    } catch {
      throw new Error(raw || `Request failed: ${response.status}`);
    }
  }
  const payload = await response.json();
  return {
    payload,
    canManageEntities: String(response.headers.get("x-entity-can-manage") || "").toLowerCase() === "true"
  };
}

export async function getEntities(status = "") {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  const { payload, canManageEntities } = await request(`/entities${query}`);
  return {
    entities: Array.isArray(payload) ? payload : [],
    canManageEntities
  };
}

export function createEntity(payload) {
  return request("/entities", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {})
  }).then((result) => result.payload);
}

export function updateEntity(id, payload) {
  return request(`/entities/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {})
  }).then((result) => result.payload);
}

export function deactivateEntity(id) {
  return request(`/entities/${id}`, {
    method: "DELETE"
  }).then((result) => result.payload);
}
