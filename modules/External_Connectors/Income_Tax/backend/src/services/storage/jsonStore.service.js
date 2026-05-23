import fs from "fs/promises";
import path from "path";

async function ensureParentDirectory(filePath) {
  const parent = path.dirname(String(filePath || ""));
  if (!parent) return;
  await fs.mkdir(parent, { recursive: true });
}

export async function readJsonFile(filePath = "", fallback = {}) {
  try {
    const raw = await fs.readFile(String(filePath || ""), "utf8");
    if (!raw.trim()) return fallback;
    const parsed = JSON.parse(raw);
    return parsed;
  } catch {
    return fallback;
  }
}

export async function writeJsonFile(filePath = "", value = {}) {
  try {
    await ensureParentDirectory(filePath);
    const payload = JSON.stringify(value ?? {}, null, 2);
    await fs.writeFile(String(filePath || ""), payload, "utf8");
    return { success: true, filePath: String(filePath || "") };
  } catch (error) {
    return {
      success: false,
      error: error?.message || "Unable to write JSON file",
    };
  }
}

export async function readJsonArray(filePath = "") {
  const parsed = await readJsonFile(filePath, []);
  return Array.isArray(parsed) ? parsed : [];
}

export async function writeJsonArray(filePath = "", items = []) {
  const safeItems = Array.isArray(items) ? items : [];
  return writeJsonFile(filePath, safeItems);
}
