import pg from "pg";

const { Pool } = pg;

const DATABASE_URL = process.env.DATABASE_URL || "";

if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is required for tracker backend.");
}

const isLocal = DATABASE_URL.includes("127.0.0.1") || DATABASE_URL.includes("localhost");
const parsedPoolMax = Number.parseInt(process.env.TRACKER_DB_POOL_MAX || process.env.DB_POOL_MAX || "3", 10);
const parsedPoolMin = Number.parseInt(process.env.TRACKER_DB_POOL_MIN || process.env.DB_POOL_MIN || "0", 10);
const poolMax = Number.isFinite(parsedPoolMax) && parsedPoolMax > 0 ? parsedPoolMax : 3;
const poolMin = Number.isFinite(parsedPoolMin) && parsedPoolMin >= 0 ? parsedPoolMin : 0;

export const pool = new Pool({
  connectionString: DATABASE_URL,
  max: poolMax,
  min: Math.min(poolMin, poolMax),
  idleTimeoutMillis: Number.parseInt(process.env.TRACKER_DB_IDLE_TIMEOUT_MS || "30000", 10),
  connectionTimeoutMillis: Number.parseInt(process.env.TRACKER_DB_CONNECT_TIMEOUT_MS || "15000", 10),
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

