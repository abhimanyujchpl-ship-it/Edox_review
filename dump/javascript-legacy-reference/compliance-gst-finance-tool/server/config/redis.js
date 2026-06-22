/**
 * Redis Caching Infrastructure
 * Provides caching for reference data, query results, and reconciliation summaries.
 * Falls back to in-memory LRU cache if Redis is not available.
 */

const path = require('path');
let Redis;
try {
  Redis = require('ioredis');
} catch (e) {
  Redis = null;
  console.log('ℹ️ ioredis not installed, using memory cache only');
}
// Load root .env and server/.env (do not override existing env)
require('dotenv').config();
require('dotenv').config({ path: path.join(__dirname, '.env'), override: false });

const redisDisabled =
  ['true', '1', 'yes', 'on'].includes(String(process.env.DISABLE_REDIS || process.env.DISABLE_BULLMQ || '').toLowerCase());

// Redis configuration
const redisConfig = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  db: parseInt(process.env.REDIS_DB) || 0,
  maxRetriesPerRequest: 3,
  retryDelayOnFailover: 100,
  enableReadyCheck: true,
  lazyConnect: true,
};

// Create Redis client
let redis = null;
let isRedisConnected = false;

const initRedis = async () => {
  if (redisDisabled) {
    if (!redis) console.log('ℹ️ Redis disabled via env (DISABLE_REDIS), using memory cache');
    redis = null;
    isRedisConnected = false;
    return null;
  }

  if (!Redis) {
    console.log('ℹ️ Redis library not available, using memory cache');
    return null;
  }
  
  if (redis) return redis;
  
  try {
    redis = new Redis({
      ...redisConfig,
      lazyConnect: true,
      retryStrategy: (times) => {
        if (times > 3) {
          console.log('⚠️ Redis unavailable after 3 retries, using memory cache');
          return null; // Stop retrying
        }
        return Math.min(times * 100, 1000);
      },
    });
    
    redis.on('connect', () => {
      console.log('✅ Redis connected');
      isRedisConnected = true;
    });
    
    redis.on('error', (err) => {
      if (!isRedisConnected) {
        // Only log once during initial connection attempt
        console.log('ℹ️ Redis not available, using memory cache');
      }
      isRedisConnected = false;
    });
    
    redis.on('close', () => {
      isRedisConnected = false;
    });
    
    // Try to connect with timeout
    const connectPromise = redis.connect();
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Connection timeout')), 2000)
    );
    
    await Promise.race([connectPromise, timeoutPromise]);
    return redis;
  } catch (error) {
    console.log('ℹ️ Redis not available, caching uses in-memory fallback');
    redis = null;
    return null;
  }
};

// Cache key generators
const cacheKeys = {
  // Reference data
  clients: (workspaceId) => `clients:workspace:${workspaceId}`,
  client: (clientId) => `client:${clientId}`,
  financialYears: (clientId) => `fy:client:${clientId}`,
  gstins: (clientId) => `gstins:client:${clientId}`,
  
  // Reconciliation summaries
  reconSummary: (type, clientId, fyId, period) => 
    `recon:${type}:${clientId}:${fyId}:${period}`,
  
  // Tagging data
  taggingRules: (clientId) => `tagging:rules:${clientId}`,
  
  // Counts and totals
  recordCount: (table, clientId, fyId, period) => 
    `count:${table}:${clientId}:${fyId}:${period || 'all'}`,
  
  // Query results cache
  queryResult: (hash) => `query:${hash}`,
};

// TTL values in seconds
const TTL = {
  SHORT: 60,           // 1 minute
  MEDIUM: 300,         // 5 minutes
  LONG: 3600,          // 1 hour
  REFERENCE: 1800,     // 30 minutes for reference data
  SUMMARY: 600,        // 10 minutes for summaries
};

// Generic cache operations
const cache = {
  /**
   * Get value from cache
   */
  async get(key) {
    if (!isRedisConnected || !redis) return null;
    try {
      const value = await redis.get(key);
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Cache get error:', error.message);
      return null;
    }
  },
  
  /**
   * Set value in cache with TTL
   */
  async set(key, value, ttl = TTL.MEDIUM) {
    if (!isRedisConnected || !redis) return false;
    try {
      await redis.setex(key, ttl, JSON.stringify(value));
      return true;
    } catch (error) {
      console.error('Cache set error:', error.message);
      return false;
    }
  },
  
  /**
   * Delete single key
   */
  async del(key) {
    if (!isRedisConnected || !redis) return false;
    try {
      await redis.del(key);
      return true;
    } catch (error) {
      console.error('Cache del error:', error.message);
      return false;
    }
  },
  
  /**
   * Delete by pattern
   */
  async delPattern(pattern) {
    if (!isRedisConnected || !redis) return false;
    try {
      const keys = await redis.keys(pattern);
      if (keys.length > 0) {
        await redis.del(...keys);
      }
      return true;
    } catch (error) {
      console.error('Cache delPattern error:', error.message);
      return false;
    }
  },
  
  /**
   * Get or set pattern - fetch from cache or compute and store
   */
  async getOrSet(key, ttl, computeFn) {
    // Try to get from cache first
    const cached = await this.get(key);
    if (cached !== null) {
      return { data: cached, fromCache: true };
    }
    
    // Not in cache, compute the value
    const computed = await computeFn();
    
    // Store in cache (don't await to not block response)
    this.set(key, computed, ttl);
    
    return { data: computed, fromCache: false };
  },
  
  /**
   * Invalidate all caches for a client
   */
  async invalidateClient(clientId) {
    const patterns = [
      `client:${clientId}*`,
      `fy:client:${clientId}*`,
      `gstins:client:${clientId}*`,
      `recon:*:${clientId}:*`,
      `tagging:rules:${clientId}*`,
      `count:*:${clientId}:*`,
    ];
    
    for (const pattern of patterns) {
      await this.delPattern(pattern);
    }
  },
  
  /**
   * Invalidate reconciliation caches
   */
  async invalidateReconciliation(type, clientId, fyId, period) {
    const patterns = [
      cacheKeys.reconSummary(type, clientId, fyId, period),
      cacheKeys.reconSummary(type, clientId, fyId, '*'),
      `count:*:${clientId}:${fyId}:${period}`,
    ];
    
    for (const pattern of patterns) {
      if (pattern.includes('*')) {
        await this.delPattern(pattern);
      } else {
        await this.del(pattern);
      }
    }
  },
};

// Specific cached data fetchers
const cachedData = {
  /**
   * Get clients with caching
   */
  async getClients(workspaceId, fetchFn) {
    const key = cacheKeys.clients(workspaceId);
    return cache.getOrSet(key, TTL.REFERENCE, fetchFn);
  },
  
  /**
   * Get financial years with caching
   */
  async getFinancialYears(clientId, fetchFn) {
    const key = cacheKeys.financialYears(clientId);
    return cache.getOrSet(key, TTL.REFERENCE, fetchFn);
  },
  
  /**
   * Get record counts with caching
   */
  async getRecordCount(table, clientId, fyId, period, fetchFn) {
    const key = cacheKeys.recordCount(table, clientId, fyId, period);
    return cache.getOrSet(key, TTL.SUMMARY, fetchFn);
  },
  
  /**
   * Get reconciliation summary with caching
   */
  async getReconSummary(type, clientId, fyId, period, fetchFn) {
    const key = cacheKeys.reconSummary(type, clientId, fyId, period);
    return cache.getOrSet(key, TTL.SUMMARY, fetchFn);
  },
};

// LRU Cache for in-memory caching (fallback when Redis unavailable)
class LRUCache {
  constructor(maxSize = 100) {
    this.cache = new Map();
    this.maxSize = maxSize;
  }
  
  get(key) {
    if (!this.cache.has(key)) return null;
    const item = this.cache.get(key);
    if (item.expiry && Date.now() > item.expiry) {
      this.cache.delete(key);
      return null;
    }
    // Move to end (most recently used)
    this.cache.delete(key);
    this.cache.set(key, item);
    return item.value;
  }
  
  set(key, value, ttlSeconds = 300) {
    // Remove oldest if at capacity
    if (this.cache.size >= this.maxSize) {
      const firstKey = this.cache.keys().next().value;
      this.cache.delete(firstKey);
    }
    this.cache.set(key, {
      value,
      expiry: Date.now() + (ttlSeconds * 1000),
    });
  }
  
  del(key) {
    this.cache.delete(key);
  }
  
  clear() {
    this.cache.clear();
  }
}

// In-memory fallback cache
const memoryCache = new LRUCache(500);

// Unified cache interface (uses Redis if available, memory otherwise)
const unifiedCache = {
  async get(key) {
    if (isRedisConnected) {
      return cache.get(key);
    }
    return memoryCache.get(key);
  },
  
  async set(key, value, ttl = TTL.MEDIUM) {
    if (isRedisConnected) {
      return cache.set(key, value, ttl);
    }
    memoryCache.set(key, value, ttl);
    return true;
  },
  
  async del(key) {
    memoryCache.del(key);
    if (isRedisConnected) {
      return cache.del(key);
    }
    return true;
  },
  
  async getOrSet(key, ttl, computeFn) {
    const cached = await this.get(key);
    if (cached !== null) {
      return { data: cached, fromCache: true };
    }
    const computed = await computeFn();
    await this.set(key, computed, ttl);
    return { data: computed, fromCache: false };
  },
};

// Health check
const healthCheck = async () => {
  if (!redis || !isRedisConnected) {
    return { status: 'disconnected', fallback: 'memory' };
  }
  try {
    const start = Date.now();
    await redis.ping();
    return {
      status: 'healthy',
      responseTime: Date.now() - start,
    };
  } catch (error) {
    return { status: 'unhealthy', error: error.message };
  }
};

module.exports = {
  initRedis,
  redis,
  cache,
  cachedData,
  unifiedCache,
  cacheKeys,
  TTL,
  healthCheck,
  isConnected: () => isRedisConnected,
};
