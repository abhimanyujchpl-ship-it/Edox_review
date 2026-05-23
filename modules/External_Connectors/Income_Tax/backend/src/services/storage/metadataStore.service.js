import { PATHS } from "../../utils/constants.js";
import { readJsonFile, writeJsonFile } from "./jsonStore.service.js";

const DEFAULT_STORE = {
  version: 1,
  items: [],
};

function normalizeStore(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_STORE };
  const items = Array.isArray(raw.items) ? raw.items : [];
  return {
    version: Number(raw.version || 1),
    items,
  };
}

async function readStore() {
  const data = await readJsonFile(PATHS.filesMetadataJson, DEFAULT_STORE);
  return normalizeStore(data);
}

async function writeStore(store) {
  return writeJsonFile(PATHS.filesMetadataJson, normalizeStore(store));
}

function scopeWorkflowType(scope = {}) {
  const token = String(scope?.workflowType || "").trim().toLowerCase();
  return token === "tax_payer" ? "tax_payer" : "deductor";
}

function scopeMatches(item, scope = {}) {
  return String(item?.userId || "") === String(scope.userId || "")
    && String(item?.entityId || "") === String(scope.entityId || "")
    && String(item?.workflowType || "deductor") === scopeWorkflowType(scope);
}

export async function listMetadata(scope = {}, filters = {}) {
  const store = await readStore();
  let items = store.items.filter((item) => scopeMatches(item, scope));
  const category = String(filters.category || "").trim().toLowerCase();
  if (category) {
    items = items.filter((item) => String(item?.category || "").toLowerCase() === category);
  }
  items.sort((a, b) => String(b?.createdAt || "").localeCompare(String(a?.createdAt || "")));
  return items;
}

export async function getMetadataByFileId(fileId = "", scope = {}) {
  const target = String(fileId || "").trim();
  if (!target) return null;
  const scopedItems = await listMetadata(scope);
  return scopedItems.find((item) => String(item?.fileId || "") === target) || null;
}

export async function upsertMetadata(record = {}) {
  const fileId = String(record.fileId || "").trim();
  if (!fileId) {
    throw new Error("fileId is required for metadata upsert");
  }
  const store = await readStore();
  const index = store.items.findIndex((item) => String(item?.fileId || "") === fileId);
  const next = {
    ...record,
    fileId,
    updatedAt: new Date().toISOString(),
  };
  if (!next.createdAt) next.createdAt = next.updatedAt;
  if (index === -1) {
    store.items.push(next);
  } else {
    store.items[index] = { ...store.items[index], ...next };
  }
  await writeStore(store);
  return next;
}

export async function deleteMetadataByFileId(fileId = "", scope = {}) {
  const target = String(fileId || "").trim();
  if (!target) return { deleted: false };
  const store = await readStore();
  const previousLength = store.items.length;
  store.items = store.items.filter((item) => {
    if (String(item?.fileId || "") !== target) return true;
    return !scopeMatches(item, scope);
  });
  const deleted = store.items.length !== previousLength;
  if (deleted) await writeStore(store);
  return { deleted };
}
