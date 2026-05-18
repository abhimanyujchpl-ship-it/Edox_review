import fs from "node:fs/promises";
import path from "node:path";

import type { QueryResult, QueryResultRow } from "pg";

import { pool } from "../../../config/db.js";

let schemaReady = false;

export async function ensureBuilderSchema() {
  if (schemaReady) return;
  const sqlPath = path.resolve(process.cwd(), "sql", "001_builder_to_portal.sql");
  const script = await fs.readFile(sqlPath, "utf8");
  await pool.query(script);
  schemaReady = true;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  values: unknown[] = []
): Promise<QueryResult<T>> {
  return pool.query<T>(sql, values);
}
