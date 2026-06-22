import path from "path";

function isPathInside(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function resolveSafePath(rootPath, relativePath) {
  const root = path.resolve(String(rootPath || "."));
  const resolved = path.resolve(root, String(relativePath || ""));
  if (!isPathInside(root, resolved)) {
    throw new Error("Resolved path is outside allowed root");
  }
  return resolved;
}

export function assertPathInsideRoot(rootPath, targetPath) {
  const root = path.resolve(String(rootPath || "."));
  const target = path.resolve(String(targetPath || ""));
  if (!isPathInside(root, target)) {
    throw new Error("Path traversal attempt detected");
  }
  return target;
}

export function normalizeSafeFileName(fileName, fallback = `file-${Date.now()}`) {
  const normalized = String(fileName || "")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return normalized || fallback;
}
