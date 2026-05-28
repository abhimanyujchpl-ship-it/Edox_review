const TRACES_STORE_KEY = "traces_entity_store_v1";

type TracesEntityStore = {
  rows?: unknown[];
  downloadRowsByMode?: Record<string, unknown[]>;
  statementRows?: unknown[];
  statementRowsByMode?: Record<string, unknown[]>;
  downloadHistory?: unknown[];
  selectedRow?: unknown | null;
  hasValidSession?: boolean;
  apiStatus?: string;
  updatedAt?: string;
};

type TracesStoreMap = Record<string, TracesEntityStore>;

function readStore(): TracesStoreMap {
  try {
    const raw = window.localStorage.getItem(TRACES_STORE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(store: TracesStoreMap) {
  window.localStorage.setItem(TRACES_STORE_KEY, JSON.stringify(store));
}

export function getTracesEntityStore(entityId: string): TracesEntityStore {
  const key = String(entityId || "").trim();
  if (!key) return {};
  const store = readStore();
  return store[key] || {};
}

export function patchTracesEntityStore(entityId: string, patch: TracesEntityStore) {
  const key = String(entityId || "").trim();
  if (!key) return;
  const store = readStore();
  const prev = store[key] || {};
  store[key] = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  writeStore(store);
}
