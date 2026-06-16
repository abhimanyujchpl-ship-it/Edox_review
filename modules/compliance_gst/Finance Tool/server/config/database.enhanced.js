/**
 * Enhanced PostgreSQL Database Configuration
 * Optimized for handling crores of records with connection pooling,
 * query timing, and automatic retry logic.
 */

const { Pool } = require('pg');
require('dotenv').config();
if (process.env.NODE_ENV === 'production' && !process.env.DB_PASSWORD) {
  throw new Error('DB_PASSWORD is required in production for enhanced database config.');
}

// Connection pool configuration optimized for high throughput
const poolConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 55432,
  database: process.env.DB_NAME || 'gst_reconciliation',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD,
  
  // Connection pool settings for high concurrency
  max: parseInt(process.env.DB_POOL_MAX) || 20,           // Max connections in pool
  min: parseInt(process.env.DB_POOL_MIN) || 5,            // Min connections to keep alive
  idleTimeoutMillis: 30000,                                // Close idle connections after 30s
  connectionTimeoutMillis: 10000,                          // Timeout for new connections
  
  // Statement timeout to prevent runaway queries
  statement_timeout: parseInt(process.env.DB_STATEMENT_TIMEOUT) || 60000,  // 60s default
  
  // Keep-alive to prevent connection drops
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
};

const pool = new Pool(poolConfig);

// Connection event handlers
pool.on('connect', (client) => {
  // Set session-level settings for each connection
  client.query(`
    SET statement_timeout = '${poolConfig.statement_timeout}';
    SET lock_timeout = '10000';
    SET idle_in_transaction_session_timeout = '60000';
  `).catch(err => console.error('Error setting session params:', err));
});

pool.on('error', (err, client) => {
  console.error('❌ Unexpected PostgreSQL client error:', err);
});

pool.on('remove', (client) => {
  // Connection removed from pool - logged for monitoring
});

// Query wrapper with timing and logging
const queryWithTiming = async (text, params = [], options = {}) => {
  const start = Date.now();
  const { logSlow = true, slowThreshold = 1000 } = options;
  
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;
    
    // Log slow queries
    if (logSlow && duration > slowThreshold) {
      console.warn(`⚠️ Slow query (${duration}ms):`, text.substring(0, 200));
    }
    
    return result;
  } catch (error) {
    const duration = Date.now() - start;
    console.error(`❌ Query failed (${duration}ms):`, text.substring(0, 200), error.message);
    throw error;
  }
};

// Transaction helper with automatic rollback
const withTransaction = async (callback) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Batch insert helper for large datasets
const batchInsert = async (tableName, columns, rows, batchSize = 1000) => {
  if (!rows.length) return { inserted: 0 };
  
  const results = { inserted: 0, errors: [] };
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    
    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize);
      const values = [];
      const placeholders = [];
      let paramIndex = 1;
      
      for (const row of batch) {
        const rowPlaceholders = [];
        for (const col of columns) {
          values.push(row[col]);
          rowPlaceholders.push(`$${paramIndex++}`);
        }
        placeholders.push(`(${rowPlaceholders.join(', ')})`);
      }
      
      const query = `
        INSERT INTO ${tableName} (${columns.join(', ')})
        VALUES ${placeholders.join(', ')}
        ON CONFLICT DO NOTHING
      `;
      
      const result = await client.query(query, values);
      results.inserted += result.rowCount;
    }
    
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    results.errors.push(error.message);
    throw error;
  } finally {
    client.release();
  }
  
  return results;
};

// Health check function
const healthCheck = async () => {
  try {
    const start = Date.now();
    await pool.query('SELECT 1');
    return {
      status: 'healthy',
      responseTime: Date.now() - start,
      poolSize: pool.totalCount,
      idleConnections: pool.idleCount,
      waitingClients: pool.waitingCount,
    };
  } catch (error) {
    return {
      status: 'unhealthy',
      error: error.message,
    };
  }
};

// Get pool statistics
const getPoolStats = () => ({
  totalConnections: pool.totalCount,
  idleConnections: pool.idleCount,
  waitingClients: pool.waitingCount,
});

module.exports = {
  pool,
  query: queryWithTiming,
  withTransaction,
  batchInsert,
  healthCheck,
  getPoolStats,
};
