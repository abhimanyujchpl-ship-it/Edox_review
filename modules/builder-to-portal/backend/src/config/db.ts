import pg from "pg";
import { env, requireDatabaseUrl } from "./env.js";

const { Pool } = pg;

const databaseUrl = requireDatabaseUrl();
const isLocalDatabase = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");

export const pool = new Pool({
  connectionString: databaseUrl,
  ssl: isLocalDatabase ? false : { rejectUnauthorized: false },
  max: 20,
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
