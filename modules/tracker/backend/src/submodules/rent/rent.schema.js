import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pool } from "../../config/db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCHEMA_FILE = path.resolve(__dirname, "../../../../sql/schema.sql");

export async function ensureRentSchema() {
  const sql = await readFile(SCHEMA_FILE, "utf8");
  await pool.query(sql);
}
