const API_BASE = import.meta.env.VITE_TRACKER_API_BASE_URL || "/tracker-api";

function authHeaders() {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function addEntityToPath(path, entityId) {
  const joiner = String(path).includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

async function fetchJson(path, init) {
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

export async function getAssetEntryMasters(entityId) {
  const [
    groups,
    items,
    usefulLives,
    vendors,
    locations,
    costCentres
  ] = await Promise.all([
    fetchJson(addEntityToPath("/fixed-assets/masters/groups", entityId)),
    fetchJson(addEntityToPath("/fixed-assets/masters/items", entityId)),
    fetchJson(addEntityToPath("/fixed-assets/masters/useful-life", entityId)),
    fetchJson(addEntityToPath("/fixed-assets/masters/vendors", entityId)),
    fetchJson(addEntityToPath("/fixed-assets/masters/locations", entityId)),
    fetchJson(addEntityToPath("/fixed-assets/masters/cost-centres", entityId))
  ]);
  return {
    groups: Array.isArray(groups) ? groups : [],
    items: Array.isArray(items) ? items : [],
    usefulLives: Array.isArray(usefulLives) ? usefulLives : [],
    vendors: Array.isArray(vendors) ? vendors : [],
    locations: Array.isArray(locations) ? locations : [],
    costCentres: Array.isArray(costCentres) ? costCentres : []
  };
}

export async function createAssetEntry(payload, entityId) {
  return fetchJson(addEntityToPath("/fixed-assets/assets", entityId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function createVendorMaster(payload, entityId) {
  return fetchJson(addEntityToPath("/fixed-assets/masters/vendors", entityId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function createLocationMaster(payload, entityId) {
  return fetchJson(addEntityToPath("/fixed-assets/masters/locations", entityId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function createCostCentreMaster(payload, entityId) {
  return fetchJson(addEntityToPath("/fixed-assets/masters/cost-centres", entityId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}
