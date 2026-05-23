import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { PATHS } from "../../utils/constants.js";
import { getMimeTypeByFileName } from "../../utils/mimeTypes.js";
import { normalizeSafeFileName, resolveSafePath } from "../../utils/safePath.js";
import { upsertMetadata, getMetadataByFileId, deleteMetadataByFileId, listMetadata } from "./metadataStore.service.js";

function buildScopedRoot(scope = {}, category = "misc") {
  const safeUser = normalizeSafeFileName(String(scope.userId || "0"), "0");
  const safeEntity = normalizeSafeFileName(String(scope.entityId || "0"), "0");
  const safeWorkflowType = normalizeSafeFileName(String(scope.workflowType || "deductor"), "deductor");
  const safeCategory = normalizeSafeFileName(String(category || "misc"), "misc");
  return resolveSafePath(PATHS.downloadsRoot, path.join(safeUser, safeEntity, safeWorkflowType, safeCategory));
}

async function ensureDirectory(dirPath) {
  await fsp.mkdir(dirPath, { recursive: true });
}

export async function saveScopedFile({
  scope = {},
  category = "misc",
  fileName = "download.bin",
  buffer,
  mimeType,
  metadata = {},
} = {}) {
  const scopedRoot = buildScopedRoot(scope, category);
  await ensureDirectory(scopedRoot);

  const safeFileName = normalizeSafeFileName(fileName, `file-${Date.now()}`);
  const uniqueName = `${Date.now()}-${safeFileName}`;
  const targetPath = resolveSafePath(scopedRoot, uniqueName);

  const content = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer || ""), "utf8");
  await fsp.writeFile(targetPath, content);

  const record = await upsertMetadata({
    fileId: metadata.fileId || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    userId: scope.userId,
    entityId: scope.entityId,
    workflowType: String(scope.workflowType || "deductor"),
    category,
    fileName: safeFileName,
    storedFileName: uniqueName,
    mimeType: mimeType || getMimeTypeByFileName(safeFileName),
    fileSize: content.length,
    storagePath: targetPath,
    ...metadata,
  });

  return {
    success: true,
    record,
    storagePath: targetPath,
  };
}

export async function getScopedFileStream(fileId = "", scope = {}) {
  const record = await getMetadataByFileId(fileId, scope);
  if (!record) {
    return { success: false, error: "File not found" };
  }

  const scopedRoot = buildScopedRoot(scope, record.category || "misc");
  const resolvedPath = resolveSafePath(scopedRoot, path.basename(String(record.storedFileName || record.fileName || "")));
  if (!fs.existsSync(resolvedPath)) {
    return { success: false, error: "Stored file missing" };
  }

  return {
    success: true,
    stream: fs.createReadStream(resolvedPath),
    filePath: resolvedPath,
    fileName: record.fileName || path.basename(resolvedPath),
    mimeType: record.mimeType || getMimeTypeByFileName(record.fileName || resolvedPath),
    record,
  };
}

export async function deleteScopedFile(fileId = "", scope = {}) {
  const record = await getMetadataByFileId(fileId, scope);
  if (!record) {
    return { success: false, deleted: false, error: "File not found" };
  }

  const scopedRoot = buildScopedRoot(scope, record.category || "misc");
  const resolvedPath = resolveSafePath(scopedRoot, path.basename(String(record.storedFileName || record.fileName || "")));

  if (fs.existsSync(resolvedPath)) {
    await fsp.unlink(resolvedPath).catch(() => {});
  }

  const { deleted } = await deleteMetadataByFileId(fileId, scope);
  return { success: deleted, deleted };
}

export async function listScopedFiles(scope = {}, filters = {}) {
  const items = await listMetadata(scope, filters);
  return {
    success: true,
    items,
    total: items.length,
  };
}
