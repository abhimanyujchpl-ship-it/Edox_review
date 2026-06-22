/**
 * API Performance Middleware
 * Compression, rate limiting, and response optimization.
 */

const compression = require('compression');

const defaultKeyGenerator = (req) => {
  const authHeader = String(req.headers.authorization || '');
  const tokenHint = authHeader.startsWith('Bearer ') ? authHeader.slice(7, 23) : 'anon';
  const gatewayCompany = String(req.headers['x-platform-company-id'] || '');
  const gatewayWorkspace = String(req.headers['x-platform-workspace-id'] || '');
  const gatewayHint = gatewayCompany || gatewayWorkspace ? `${gatewayWorkspace}:${gatewayCompany}` : '';
  return `${req.ip || 'anonymous'}|${gatewayHint || tokenHint}`;
};

/**
 * Compression middleware - gzip/deflate responses
 * Reduces response sizes by 60-80% for JSON data
 */
const compressionMiddleware = compression({
  level: 6, // Good balance between speed and compression
  threshold: 1024, // Only compress responses > 1KB
  filter: (req, res) => {
    // Don't compress if client doesn't support it
    if (req.headers['x-no-compression']) {
      return false;
    }
    // Platform proxy applies its own gzip middleware; avoid nested compression
    // for trusted gateway traffic so downstream clients receive valid JSON.
    if (req.headers['x-platform-gateway-token']) {
      return false;
    }
    // Compress JSON responses
    return compression.filter(req, res);
  },
});

/**
 * Simple in-memory rate limiter
 * For production, use Redis-based rate limiting
 */
const createRateLimiter = (options = {}) => {
  const {
    windowMs = 60 * 1000, // 1 minute window
    maxRequests = 100, // 100 requests per window
    keyGenerator = defaultKeyGenerator,
    skipSuccessfulRequests = false,
    message = 'Too many requests, please try again later',
  } = options;
  
  const requests = new Map();
  
  // Clean up old entries every minute
  setInterval(() => {
    const now = Date.now();
    for (const [key, data] of requests.entries()) {
      if (now - data.windowStart > windowMs) {
        requests.delete(key);
      }
    }
  }, windowMs);
  
  return (req, res, next) => {
    const key = keyGenerator(req);
    const now = Date.now();
    
    let data = requests.get(key);
    
    if (!data || now - data.windowStart > windowMs) {
      data = { windowStart: now, count: 0 };
      requests.set(key, data);
    }
    
    data.count++;
    
    // Set rate limit headers
    res.setHeader('X-RateLimit-Limit', maxRequests);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, maxRequests - data.count));
    res.setHeader('X-RateLimit-Reset', new Date(data.windowStart + windowMs).toISOString());
    
    if (data.count > maxRequests) {
      return res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message,
        retryAfter: Math.ceil((data.windowStart + windowMs - now) / 1000),
      });
    }
    
    // If skipSuccessfulRequests, only count failed requests
    if (skipSuccessfulRequests) {
      const originalEnd = res.end;
      res.end = function(...args) {
        if (res.statusCode >= 400) {
          // Keep the count
        } else {
          data.count--;
        }
        return originalEnd.apply(this, args);
      };
    }
    
    next();
  };
};

/**
 * Request timeout middleware
 */
const timeoutMiddleware = (timeoutMs = 30000) => {
  return (req, res, next) => {
    req.setTimeout(timeoutMs, () => {
      if (!res.headersSent) {
        res.status(408).json({
          error: 'REQUEST_TIMEOUT',
          message: 'Request took too long to process',
        });
      }
    });
    
    res.setTimeout(timeoutMs);
    next();
  };
};

/**
 * Response time header middleware
 */
const responseTimeMiddleware = () => {
  return (req, res, next) => {
    const start = process.hrtime();
    
    res.on('finish', () => {
      const diff = process.hrtime(start);
      const time = (diff[0] * 1e3 + diff[1] * 1e-6).toFixed(2);
      
      // Log slow requests
      if (parseFloat(time) > 1000) {
        console.warn(`⚠️ Slow request: ${req.method} ${req.originalUrl} - ${time}ms`);
      }
    });
    
    const setHeader = res.setHeader.bind(res);
    res.setHeader = function(name, value) {
      if (name.toLowerCase() !== 'x-response-time') {
        return setHeader(name, value);
      }
    };
    
    res.on('finish', () => {
      const diff = process.hrtime(start);
      const time = (diff[0] * 1e3 + diff[1] * 1e-6).toFixed(2);
      // Note: Can't set header after response is finished
      // This is just for logging
    });
    
    next();
  };
};

/**
 * Security headers middleware
 */
const securityHeaders = () => {
  return (req, res, next) => {
    // Prevent clickjacking
    res.setHeader('X-Frame-Options', 'DENY');
    
    // XSS protection
    res.setHeader('X-XSS-Protection', '1; mode=block');
    
    // Prevent MIME type sniffing
    res.setHeader('X-Content-Type-Options', 'nosniff');
    
    // Referrer policy
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    
    // Remove powered by header
    res.removeHeader('X-Powered-By');
    
    next();
  };
};

/**
 * Request logging middleware (development)
 */
const requestLogger = (options = {}) => {
  const { logBody = false, logHeaders = false } = options;
  
  return (req, res, next) => {
    const start = Date.now();
    
    const log = {
      timestamp: new Date().toISOString(),
      method: req.method,
      url: req.originalUrl,
      ip: req.ip,
    };
    
    if (logHeaders) {
      log.headers = req.headers;
    }
    
    if (logBody && req.body && Object.keys(req.body).length > 0) {
      // Don't log sensitive data
      const sanitizedBody = { ...req.body };
      if (sanitizedBody.password) sanitizedBody.password = '[REDACTED]';
      if (sanitizedBody.token) sanitizedBody.token = '[REDACTED]';
      log.body = sanitizedBody;
    }
    
    res.on('finish', () => {
      log.status = res.statusCode;
      log.duration = `${Date.now() - start}ms`;
      
      const level = res.statusCode >= 500 ? 'error' : 
                    res.statusCode >= 400 ? 'warn' : 'info';
      
      if (process.env.NODE_ENV !== 'test') {
        console[level](`${log.method} ${log.url} - ${log.status} (${log.duration})`);
      }
    });
    
    next();
  };
};

/**
 * Cache control middleware
 */
const cacheControl = (options = {}) => {
  const {
    maxAge = 0,
    private: isPrivate = true,
    noStore = false,
    mustRevalidate = true,
  } = options;
  
  return (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const directives = [];
      
      if (noStore) {
        directives.push('no-store');
      } else {
        directives.push(isPrivate ? 'private' : 'public');
        directives.push(`max-age=${maxAge}`);
        if (mustRevalidate) {
          directives.push('must-revalidate');
        }
      }
      
      res.setHeader('Cache-Control', directives.join(', '));
    }
    
    next();
  };
};

/**
 * ETag middleware for response caching
 */
const etagMiddleware = () => {
  return (req, res, next) => {
    // Only for GET requests
    if (req.method !== 'GET') {
      return next();
    }
    
    const originalJson = res.json.bind(res);
    
    res.json = function(body) {
      // Generate ETag from response body
      const crypto = require('crypto');
      const etag = crypto
        .createHash('md5')
        .update(JSON.stringify(body))
        .digest('hex');
      
      const clientEtag = req.headers['if-none-match'];
      
      if (clientEtag === etag) {
        return res.status(304).end();
      }
      
      res.setHeader('ETag', etag);
      return originalJson(body);
    };
    
    next();
  };
};

/**
 * Large response streaming middleware
 * For responses > 1MB, streams data in chunks
 */
const streamLargeResponse = (sizeThreshold = 1024 * 1024) => {
  return (req, res, next) => {
    const originalJson = res.json.bind(res);
    
    res.json = function(body) {
      const data = JSON.stringify(body);
      
      if (data.length > sizeThreshold) {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Transfer-Encoding', 'chunked');
        
        // Stream in 64KB chunks
        const chunkSize = 64 * 1024;
        let offset = 0;
        
        const writeChunk = () => {
          const chunk = data.slice(offset, offset + chunkSize);
          offset += chunkSize;
          
          if (chunk) {
            res.write(chunk);
            if (offset < data.length) {
              setImmediate(writeChunk);
            } else {
              res.end();
            }
          }
        };
        
        writeChunk();
      } else {
        return originalJson(body);
      }
    };
    
    next();
  };
};

// Preset rate limiters
const rateLimiters = {
  // Strict limit for auth endpoints
  auth:
    process.env.NODE_ENV === 'production'
      ? createRateLimiter({
          windowMs: 15 * 60 * 1000, // 15 minutes
          maxRequests: 10, // 10 login attempts
          message: 'Too many login attempts, please try again later',
          skipSuccessfulRequests: true, // successful login won't count against the limit
        })
      : (req, res, next) => next(), // disable rate limit in non-prod to avoid blocking dev logins
  
  // Standard API limit
  api: createRateLimiter({
    windowMs: 60 * 1000, // 1 minute
    maxRequests: 600, // 600 requests per minute per client key
  }),
  
  // Higher limit for read operations
  read: createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 200,
  }),
  
  // Lower limit for write operations
  write: createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 50,
  }),
  
  // Export/report generation
  export: createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 5, // Only 5 exports per minute
    message: 'Export rate limit exceeded, please wait before generating another report',
  }),
};

rateLimiters.smartApi = (req, res, next) => {
  const method = String(req.method || 'GET').toUpperCase();
  const url = String(req.originalUrl || '').split('?')[0];
  const isExportEndpoint = /\/(?:export|download)(?:\/|$)/i.test(url) || /\/gstr1-json(?:\/|$)/i.test(url);
  if (isExportEndpoint) {
    return rateLimiters.export(req, res, next);
  }
  if (method === 'GET' || method === 'HEAD') {
    return rateLimiters.read(req, res, next);
  }
  return rateLimiters.write(req, res, next);
};

module.exports = {
  compressionMiddleware,
  createRateLimiter,
  timeoutMiddleware,
  responseTimeMiddleware,
  securityHeaders,
  requestLogger,
  cacheControl,
  etagMiddleware,
  streamLargeResponse,
  rateLimiters,
};
