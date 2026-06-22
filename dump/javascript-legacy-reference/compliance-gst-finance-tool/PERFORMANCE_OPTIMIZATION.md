# Performance Optimization Guide

This document describes the performance optimizations implemented to handle crores (10+ million) of records efficiently.

## Table of Contents
1. [Overview](#overview)
2. [Infrastructure Components](#infrastructure-components)
3. [Database Optimizations](#database-optimizations)
4. [Caching Strategy](#caching-strategy)
5. [Background Processing](#background-processing)
6. [API Optimizations](#api-optimizations)
7. [Deployment](#deployment)
8. [Installation](#installation)

---

## Overview

The application is optimized to handle enterprise-scale GST reconciliation with:
- **Millions of invoices** across GSTR-1, GSTR-2B, and Books data
- **Multiple concurrent users** with rate limiting
- **Large file imports** with streaming processing
- **Complex reconciliation** with background workers

### Key Performance Targets
- API response time: < 500ms for paginated queries
- Reconciliation: Process 100K records/minute in background
- Import: Stream 1M+ records without memory issues
- Caching: 80%+ cache hit rate for reference data

---

## Infrastructure Components

### Files Created

| File | Purpose |
|------|---------|
| `server/config/database.enhanced.js` | Connection pooling, query timing, batch operations |
| `server/config/redis.js` | Redis caching with LRU fallback |
| `server/middleware/pagination.js` | Server-side pagination middleware |
| `server/middleware/performance.js` | Compression, rate limiting, security headers |
| `server/jobs/queue.js` | BullMQ job queues for background processing |
| `server/jobs/workers.js` | Worker processes for heavy operations |
| `server/jobs/startWorker.js` | Standalone worker process starter |
| `server/utils/streamingImport.js` | Stream-based file import for large files |
| `server/routes/reconciliationOptimized.js` | Paginated reconciliation APIs |
| `server/scripts/advancedOptimization.js` | Database indexes and tuning |
| `ecosystem.config.js` | PM2 cluster configuration |

---

## Database Optimizations

### 1. Run Advanced Optimization Script

```bash
cd server
npm run db:optimize
```

This script creates:
- **Functional indexes** for normalized invoice matching
- **Composite indexes** for common query patterns
- **Materialized views** for reconciliation summaries
- **Covering indexes** to reduce table lookups

### 2. Key Indexes Created

```sql
-- Normalized invoice matching (case-insensitive, trimmed)
CREATE INDEX idx_gstr1_normalized_invoice ON gstr1_data ((normalize_invoice_key(invoice_number)));

-- Composite indexes for filtering
CREATE INDEX idx_gstr1_client_fy_period ON gstr1_data (client_id, financial_year_id, return_period);

-- Covering indexes for common queries (avoid table lookups)
CREATE INDEX idx_gstr1_recon_covering ON gstr1_data 
  (client_id, financial_year_id, return_period) 
  INCLUDE (invoice_number, invoice_date, taxable_value, igst, cgst, sgst);
```

### 3. PostgreSQL Tuning Recommendations

For servers with 8GB+ RAM, add to `postgresql.conf`:

```conf
# Memory
shared_buffers = 2GB           # 25% of RAM
effective_cache_size = 6GB     # 75% of RAM
work_mem = 128MB               # Per-operation memory
maintenance_work_mem = 1GB     # For VACUUM, CREATE INDEX

# SSD Optimization
random_page_cost = 1.1
effective_io_concurrency = 200

# Parallelism
max_parallel_workers_per_gather = 4

# Statistics
default_statistics_target = 200
```

### 4. Table Partitioning (For 10M+ Records)

For tables exceeding 10 million rows, consider adding partitioning:

```sql
-- Partition by financial_year_id
CREATE TABLE gstr1_data_partitioned (
  LIKE gstr1_data INCLUDING ALL
) PARTITION BY LIST (financial_year_id);

CREATE TABLE gstr1_data_fy2024 PARTITION OF gstr1_data_partitioned
  FOR VALUES IN (1);  -- FY 2024-25
  
CREATE TABLE gstr1_data_fy2023 PARTITION OF gstr1_data_partitioned
  FOR VALUES IN (2);  -- FY 2023-24
```

---

## Caching Strategy

### Redis Setup

1. **Install Redis**:
   ```bash
   # Windows (using Chocolatey)
   choco install redis-64
   
   # Or download from: https://github.com/microsoftarchive/redis/releases
   ```

2. **Configure connection** (in `.env`):
   ```env
   REDIS_URL=redis://localhost:6379
   ```

### Cache Patterns

| Data Type | TTL | Strategy |
|-----------|-----|----------|
| Client list | 30 min | Cache on first load, invalidate on change |
| Financial years | 30 min | Reference data, rarely changes |
| Reconciliation summary | 5 min | Frequently accessed, moderate freshness |
| Record counts | 1 min | Quick estimates for UI |

### Cache Invalidation

When data changes, invalidate related caches:

```javascript
const { invalidateClient } = require('./config/redis');

// After importing data
await invalidateClient(clientId);
```

### Fallback (No Redis)

The system automatically falls back to an in-memory LRU cache (1000 items) if Redis is unavailable.

---

## Background Processing

### Job Queues

| Queue | Purpose | Concurrency |
|-------|---------|-------------|
| RECONCILIATION | Sales/Purchase matching | 2 |
| AUTO_TAGGING | Rule-based invoice tagging | 2 |
| DATA_IMPORT | Large file imports | 1 |
| REPORT_GENERATION | Excel/PDF exports | 2 |
| DATA_EXPORT | Bulk data exports | 1 |
| CLEANUP | Old data purging | 1 |

### Starting Workers

```bash
# Development (alongside main server)
npm run worker

# Production (PM2 manages automatically)
pm2 start ecosystem.config.js
```

### Queueing Jobs

```javascript
const { jobs } = require('./jobs/queue');

// Queue a reconciliation job
const job = await jobs.queueReconciliation({
  clientId: 1,
  financialYearId: 1,
  returnPeriod: '042024',
  type: 'sales',
  userId: 123,
});

// Check job status
const status = await getJobStatus(job.id);
// { state: 'active', progress: 45 }
```

---

## API Optimizations

### Server-Side Pagination

All heavy endpoints now support pagination:

```
GET /api/reconciliation-v2/sales/matched/:clientId
  ?page=1
  &limit=100
  &sortBy=invoice_date
  &sortOrder=desc
  &search=INV-123
  &financialYearId=1
  &returnPeriod=042024
```

**Response Format:**
```json
{
  "success": true,
  "data": [...],
  "pagination": {
    "page": 1,
    "limit": 100,
    "totalRecords": 15000,
    "totalPages": 150,
    "hasNextPage": true,
    "hasPrevPage": false
  }
}
```

### Rate Limiting

| Endpoint Type | Limit |
|---------------|-------|
| Authentication | 10 req/15 min |
| Standard API | 100 req/min |
| Read operations | 200 req/min |
| Write operations | 50 req/min |
| Exports | 5 req/min |

### Compression

All responses > 1KB are automatically gzip compressed (60-80% size reduction).

---

## Deployment

### PM2 Cluster Mode

The application runs in cluster mode with automatic load balancing:

```bash
# Install PM2
npm install -g pm2

# Start application
pm2 start ecosystem.config.js --env production

# Monitor
pm2 monit

# View logs
pm2 logs

# Zero-downtime reload
pm2 reload all
```

### Process Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                      Load Balancer                          │
└─────────────────────────────────────────────────────────────┘
                              │
          ┌───────────────────┼───────────────────┐
          │                   │                   │
     ┌────▼────┐         ┌────▼────┐         ┌────▼────┐
     │ API #1  │         │ API #2  │         │ API #3  │
     │ (Node)  │         │ (Node)  │         │ (Node)  │
     └────┬────┘         └────┬────┘         └────┬────┘
          │                   │                   │
          └───────────────────┼───────────────────┘
                              │
                   ┌──────────▼──────────┐
                   │      PostgreSQL     │
                   │   (Connection Pool) │
                   └──────────┬──────────┘
                              │
                   ┌──────────▼──────────┐
                   │        Redis        │
                   │   (Cache + Queues)  │
                   └──────────┬──────────┘
                              │
                   ┌──────────▼──────────┐
                   │   Background Worker │
                   │      (BullMQ)       │
                   └─────────────────────┘
```

---

## Installation

### 1. Install Dependencies

```bash
cd server
npm install
```

New packages added:
- `bullmq` - Background job processing
- `ioredis` - Redis client
- `lru-cache` - In-memory caching fallback
- `compression` - Response compression

### 2. Install Redis (Optional but Recommended)

**Windows:**
```bash
# Using Chocolatey
choco install redis-64

# Start Redis
redis-server
```

**macOS:**
```bash
brew install redis
brew services start redis
```

**Linux:**
```bash
sudo apt install redis-server
sudo systemctl start redis
```

### 3. Run Database Optimizations

```bash
npm run db:optimize
```

### 4. Start Application

**Development:**
```bash
# Terminal 1: Main server
npm run dev

# Terminal 2: Background worker (optional)
npm run worker
```

**Production:**
```bash
pm2 start ecosystem.config.js --env production
```

---

## Environment Variables

Add to `.env`:

```env
# Redis (optional - falls back to in-memory cache)
REDIS_URL=redis://localhost:6379

# Performance tuning
IMPORT_BATCH_SIZE=1000
MAX_IMPORT_FILE_SIZE=104857600  # 100MB
WORKER_CONCURRENCY=2

# Rate limiting
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX_REQUESTS=100
```

---

## Monitoring

### Health Check

```
GET /api/health
```

Returns:
```json
{
  "status": "ok",
  "database": "connected",
  "workers": "running",
  "uptime": 3600,
  "memory": { "used": 256, "total": 8192 },
  "timestamp": "2024-01-15T10:30:00Z"
}
```

### Slow Query Detection

Queries taking > 1 second are automatically logged:
```
⚠️ Slow query (1250ms): SELECT * FROM gstr1_data WHERE ...
```

### Job Queue Dashboard (Future Enhancement)

Consider adding Bull Board for visual job monitoring:
```javascript
const { createBullBoard } = require('@bull-board/api');
// Setup at /admin/queues
```

---

## Performance Checklist

Before going to production with large data:

- [ ] Run `npm run db:optimize` on the production database
- [ ] Install and configure Redis
- [ ] Apply PostgreSQL tuning recommendations
- [ ] Configure PM2 for cluster mode
- [ ] Set up monitoring for slow queries
- [ ] Test with representative data volumes
- [ ] Configure backup strategy for Redis
- [ ] Set up log rotation

---

## Support

For performance issues with large datasets:
1. Check slow query logs
2. Verify Redis is running and caching
3. Monitor memory usage with `pm2 monit`
4. Check database connection pool stats via health endpoint
5. Review PostgreSQL `pg_stat_statements` for query patterns
