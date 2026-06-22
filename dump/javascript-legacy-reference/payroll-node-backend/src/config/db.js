import pg from "pg";

import { env } from "./env.js";

const { Pool } = pg;

const isLocal = env.databaseUrl.includes("127.0.0.1") || env.databaseUrl.includes("localhost");

export const pool = new Pool({
  connectionString: env.databaseUrl,
  max: Math.max(env.dbPoolMax, 1),
  min: Math.max(0, Math.min(env.dbPoolMin, env.dbPoolMax)),
  idleTimeoutMillis: env.dbIdleTimeoutMs,
  connectionTimeoutMillis: env.dbConnectTimeoutMs,
  ssl: isLocal ? false : { rejectUnauthorized: false }
});

export async function verifyDbConnection() {
  const client = await pool.connect();
  try {
    await client.query("SELECT 1");
  } finally {
    client.release();
  }
}

export async function closeDbPool() {
  await pool.end();
}