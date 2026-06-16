const { Pool, types } = require('pg');
require('dotenv').config();

// Configure pg to return DATE columns as strings to prevent timezone conversion issues
// DATE type OID = 1082, TIMESTAMP = 1114, TIMESTAMPTZ = 1184
types.setTypeParser(1082, (val) => val); // DATE: return as 'YYYY-MM-DD' string
types.setTypeParser(1114, (val) => val); // TIMESTAMP: return as string
types.setTypeParser(1184, (val) => val); // TIMESTAMPTZ: return as string

// Prefer a single DATABASE_URL (e.g., Render/Supabase) else fall back to discrete vars
const connectionString = process.env.DATABASE_URL;
const explicitPassword = process.env.DB_PASSWORD;
if (!connectionString && process.env.NODE_ENV === 'production' && !explicitPassword) {
  throw new Error('DB_PASSWORD is required in production when DATABASE_URL is not set.');
}

// Connection pool configuration optimized for Supabase free tier (limited connections)
// Supabase free tier typically allows 10-15 max connections
const poolConfig = {
  // Connection pool settings - REDUCED for Supabase free tier
  max: parseInt(process.env.DB_POOL_MAX) || 5,            // Max 5 connections (Supabase limit)
  min: parseInt(process.env.DB_POOL_MIN) || 1,            // Min 1 connection
  idleTimeoutMillis: 60000,                                // Close idle connections after 60s
  connectionTimeoutMillis: 30000,                          // Timeout for new connections (cloud latency)
  
  // Supabase uses connection pooler (PgBouncer), so we need longer timeouts
  allowExitOnIdle: true,                                   // Allow pool to close when idle
  
  // Keep-alive to prevent connection drops on cloud providers
  keepAlive: true,
  keepAliveInitialDelayMillis: 30000,
  
  // SSL configuration for cloud databases
  ssl: process.env.DB_SSL === 'false'
    ? false
    : { rejectUnauthorized: false },
};

const pool = connectionString
  ? new Pool({
      connectionString,
      ...poolConfig,
    })
  : new Pool({
      host: process.env.DB_HOST || 'localhost',
      port: process.env.DB_PORT || 55432,
      database: process.env.DB_NAME || 'gst_reconciliation',
      user: process.env.DB_USER || 'postgres',
      password: explicitPassword,
      ...poolConfig,
      ssl: process.env.DB_SSL === 'false'
        ? false
        : process.env.DB_SSL
        ? { rejectUnauthorized: false }
        : undefined,
    });

// Track connection pool state (don't log on each connection - too noisy)
let connectionLogged = false;

// Only log errors, not individual connections
pool.on('error', (err) => {
  console.error('❌ PostgreSQL connection error:', err);
});

// Helper to log connection once per server start
const logConnectionOnce = () => {
  if (!connectionLogged) {
    connectionLogged = true;
    console.log('✅ Connected to PostgreSQL database');
  }
};

module.exports = pool;
module.exports.logConnectionOnce = logConnectionOnce;
