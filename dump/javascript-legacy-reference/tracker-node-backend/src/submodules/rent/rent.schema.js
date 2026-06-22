import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pool } from "../../config/db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCHEMA_FILE = path.resolve(__dirname, "../../../../sql/schema.sql");
const ENTITY_SCHEMA_FILE = path.resolve(__dirname, "../../../../sql/entity-wise-data-storage.sql");
const LICENSE_ENTITY_SCHEMA_FILE = path.resolve(__dirname, "../../../../sql/fix-license-entity-access.sql");

export async function ensureRentSchema() {
  const [baseSql, entitySql, licenseEntitySql] = await Promise.all([
    readFile(SCHEMA_FILE, "utf8"),
    readFile(ENTITY_SCHEMA_FILE, "utf8"),
    readFile(LICENSE_ENTITY_SCHEMA_FILE, "utf8")
  ]);
  await pool.query(baseSql);
  await pool.query(entitySql);
  await pool.query(licenseEntitySql);
}
