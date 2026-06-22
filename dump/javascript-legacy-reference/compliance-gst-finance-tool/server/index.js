const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const crypto = require('crypto');
require('dotenv').config();

// Import passport config
require('./config/passport');

// Lazy-load schema initialization functions (don't run on import)
const { ensureUploadsSchema } = require('./utils/ensureUploadsSchema');
const { ensureBooksSchema } = require('./utils/ensureBooksSchema');
const { ensureTaggingSchema } = require('./utils/ensureTaggingSchema');
const { ensureGstinsSchema } = require('./utils/ensureGstinsSchema');
const { ensureAuthSchema } = require('./utils/ensureAuthSchema');
const { ensureLedgersSchema } = require('./utils/ensureLedgersSchema');
const { runSchemaMigrations } = require('./utils/runSchemaMigrations');
const { cleanupOldUploads } = require('./utils/cleanupUploads');
const { createBooksImportSchema } = require('./scripts/createBooksImportSchema');

// Performance middleware
const {
  compressionMiddleware,
  responseTimeMiddleware,
  securityHeaders,
  requestLogger,
  rateLimiters,
} = require('./middleware/performance');

// Background job workers (optional - gracefully handle if Redis not available)
let workersInitialized = false;
try {
  const { initWorkers } = require('./jobs/workers');
  workersInitialized = initWorkers();
} catch (err) {
  console.log('ℹ️ Background workers not available (Redis may not be installed)');
}

const app = express();
const sessionSecret =
  process.env.SESSION_SECRET ||
  (process.env.NODE_ENV === 'production' ? '' : `dev-session-${crypto.randomUUID()}`);
if (!sessionSecret) {
  throw new Error('SESSION_SECRET is required in production.');
}

// Sequential schema initialization to avoid connection pool exhaustion
// Run after app is created but before routes are loaded
const initializeSchemas = async () => {
  try {
    await ensureAuthSchema();
    await ensureUploadsSchema();
    await ensureBooksSchema();
    await ensureTaggingSchema();
    await ensureGstinsSchema();
    await ensureLedgersSchema();
    await createBooksImportSchema();
    await runSchemaMigrations();

    const cleanupResult = cleanupOldUploads();
    if (cleanupResult.removed > 0) {
      console.log(`Upload cleanup removed ${cleanupResult.removed}/${cleanupResult.scanned} old file(s).`);
    }
  } catch (err) {
    console.error('Schema initialization error:', err.message);
    // Non-fatal - continue starting the server
  }
};

// Create critical indexes if they don't exist (runs in background after startup)
const ensureCriticalIndexes = async () => {
  const pool = require('./config/database');
  try {
    // Most critical indexes for performance - create concurrently to avoid blocking
    const criticalIndexes = [
      `CREATE INDEX IF NOT EXISTS idx_gstr1_client_fy_period ON gstr1_data (client_id, financial_year_id, return_period)`,
      `CREATE INDEX IF NOT EXISTS idx_gstr2b_client_fy_period ON gstr2b_data (client_id, financial_year_id, return_period)`,
      `CREATE INDEX IF NOT EXISTS idx_books_sales_client_fy_period ON books_sales (client_id, financial_year_id, return_period)`,
      `CREATE INDEX IF NOT EXISTS idx_books_purchases_client_fy_period ON books_purchases (client_id, financial_year_id, return_period)`,
      `CREATE INDEX IF NOT EXISTS idx_financial_years_client ON financial_years (client_id)`,
      `CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members (user_id, workspace_id)`,
    ];
    
    // Run indexes sequentially to avoid overwhelming the connection pool
    for (const sql of criticalIndexes) {
      try {
        await pool.query(sql);
      } catch (err) {
        // Ignore errors (table might not exist yet)
      }
    }
    console.log('✅ Critical indexes verified');
  } catch (err) {
    // Non-fatal
  }
};

const startUploadCleanupInterval = () => {
  setInterval(() => {
    try {
      cleanupOldUploads();
    } catch (_) {
      // non-fatal
    }
  }, 6 * 60 * 60 * 1000);
};

const allowedOrigins = [
  ...(process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',') : []),
  ...(process.env.FRONTEND_URLS ? process.env.FRONTEND_URLS.split(',') : []),
]
  .map((origin) => origin.trim())
  .filter(Boolean);

// Performance & Security Middleware (apply early in the chain)
app.use(compressionMiddleware); // Gzip compression
app.use(responseTimeMiddleware()); // Log response times
app.use(securityHeaders()); // Security headers
if (process.env.NODE_ENV !== 'production') {
  app.use(requestLogger()); // Request logging in dev
}

// Rate limiting for API routes
app.use('/api/auth', rateLimiters.auth);
app.use('/api/', rateLimiters.smartApi);

// Middleware
app.use(cors({
  origin: (origin, callback) => {
    // Non-browser requests or same-origin server calls
    if (!origin) {
      return callback(null, true);
    }

    // In development, allow all localhost ports
    if (process.env.NODE_ENV !== 'production' && origin?.includes('localhost')) {
      return callback(null, true);
    }

    // If origins are configured, enforce allowlist.
    if (allowedOrigins.length > 0) {
      return callback(null, allowedOrigins.includes(origin));
    }

    // Fallback: allow all when no explicit origin is configured.
    return callback(null, true);
  },
  credentials: true,
}));
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(cookieParser());
app.use(session({
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
  },
}));

// Initialize Passport
const passport = require('passport');
app.use(passport.initialize());
app.use(passport.session());

// Routes
const authRoutes = require('./routes/auth');
const workspaceRoutes = require('./routes/workspaces');
const clientRoutes = require('./routes/clients');
const financialYearsRoutes = require('./routes/financialYears');
const gstr1Routes = require('./routes/gstr1');
const gstr2bRoutes = require('./routes/gstr2b');
const gstr3bRoutes = require('./routes/gstr3b');
const einvoiceRoutes = require('./routes/einvoice');
const booksRoutes = require('./routes/books');
const reconciliationRoutes = require('./routes/reconciliation');
const reportsRoutes = require('./routes/reports');
const advancedReportsRoutes = require('./routes/advancedReports');
const coreReportsRoutes = require('./routes/coreReports');
const operationalReportsRoutes = require('./routes/operationalReports');
const uploadsRoutes = require('./routes/uploads');
const taggingRoutes = require('./routes/tagging');
const filingReportsRoutes = require('./routes/filingReports');
const booksImportRoutes = require('./routes/booksImport');
const portalImportRoutes = require('./routes/portalImport');
const reconciliationOptimizedRoutes = require('./routes/reconciliationOptimized');
const ledgersRoutes = require('./routes/ledgers');
const imsRoutes = require('./routes/ims');
const monthCloseRoutes = require('./routes/monthClose');
const platformRoutes = require('./routes/platform');

app.use('/api/auth', authRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/financial-years', financialYearsRoutes);
app.use('/api/gstr1', gstr1Routes);
app.use('/api/gstr2b', gstr2bRoutes);
app.use('/api/gstr3b', gstr3bRoutes);
app.use('/api/einvoice', einvoiceRoutes);
app.use('/api/books', booksRoutes);
app.use('/api/reconciliation', reconciliationRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/advanced-reports', advancedReportsRoutes);
app.use('/api/core-reports', coreReportsRoutes);
app.use('/api/operational-reports', operationalReportsRoutes);
app.use('/api/uploads', uploadsRoutes);
app.use('/api/tagging', taggingRoutes);
app.use('/api/reports', filingReportsRoutes);
app.use('/api/books-import', booksImportRoutes);
app.use('/api/portal-import', portalImportRoutes);
app.use('/api/reconciliation-v2', reconciliationOptimizedRoutes); // Optimized pagination routes
app.use('/api/ledgers', ledgersRoutes);
app.use('/api/ims', imsRoutes);
app.use('/api/month-close', monthCloseRoutes);
app.use('/api/platform', platformRoutes);

// Health check
app.get('/api/health', async (req, res) => {
  const pool = require('./config/database');
  const os = require('os');
  
  let dbStatus = 'unknown';
  try {
    await pool.query('SELECT 1');
    dbStatus = 'connected';
  } catch (err) {
    dbStatus = 'disconnected';
  }
  
  res.json({ 
    status: 'ok', 
    message: 'GST Reconciliation API is running!',
    database: dbStatus,
    workers: workersInitialized ? 'running' : 'disabled',
    uptime: Math.floor(process.uptime()),
    memory: {
      used: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      total: Math.round(os.totalmem() / 1024 / 1024),
    },
    timestamp: new Date().toISOString(),
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(500).json({
    success: false,
    message: 'Internal server error',
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found',
  });
});

const PORT = Number(process.env.PORT || 5102);

// Warm up database connection pool on startup
const warmupDatabase = async () => {
  const pool = require('./config/database');
  try {
    // Execute a single query to establish initial connection
    await pool.query('SELECT 1');
    pool.logConnectionOnce();
    console.log('✅ Database connection pool warmed up');
  } catch (err) {
    console.warn('⚠️ Database warmup failed:', err.message);
  }
};

const startServer = async () => {
  await initializeSchemas();
  startUploadCleanupInterval();

  app.listen(PORT, async () => {
    // Warm up database connections after server starts
    await warmupDatabase();

    console.log(`
  🚀 GST Reconciliation Server is running!
  
  📍 Server: http://localhost:${PORT}
  📍 API Health: http://localhost:${PORT}/api/health
  
  Environment: ${process.env.NODE_ENV || 'development'}
  `);

    // Create critical indexes in background (don't block startup)
    setTimeout(() => ensureCriticalIndexes(), 15000);
  });
};

startServer().catch((error) => {
  console.error('Fatal startup error:', error);
  process.exit(1);
});
