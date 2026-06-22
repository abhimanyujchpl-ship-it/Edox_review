/**
 * Background Job Workers
 * Process heavy operations in separate processes/threads.
 */

const path = require('path');
let Worker;
let bullmqAvailable = false;

try {
  const bullmq = require('bullmq');
  Worker = bullmq.Worker;
  bullmqAvailable = true;
} catch (e) {
  console.log('ℹ️ BullMQ not available, workers disabled');
}

// Load env from root and server/.env
require('dotenv').config();
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), override: false });

const pool = require('../config/database');
const { QUEUES, redisConnection } = require('./queue');

const redisDisabled =
  process.env.DISABLE_REDIS === '1' ||
  process.env.DISABLE_REDIS === 'true' ||
  process.env.DISABLE_BULLMQ === '1' ||
  process.env.DISABLE_BULLMQ === 'true' ||
  process.env.DISABLE_WORKERS === '1' ||
  process.env.DISABLE_WORKERS === 'true';

// Worker options
const workerOptions = {
  connection: redisConnection,
  concurrency: parseInt(process.env.WORKER_CONCURRENCY) || 2,
  limiter: {
    max: 10,
    duration: 1000, // 10 jobs per second max
  },
};

// Create workers
const workers = {};

/**
 * Reconciliation Worker
 * Handles sales and purchase reconciliation in batches
 */
const createReconciliationWorker = () => {
  workers[QUEUES.RECONCILIATION] = new Worker(
    QUEUES.RECONCILIATION,
    async (job) => {
      const { clientId, financialYearId, returnPeriod, type, userId } = job.data;
      
      console.log(`🔄 Processing reconciliation: ${type} for client ${clientId}`);
      await job.updateProgress(0);
      
      try {
        let result;
        
        if (type === 'sales') {
          result = await processSalesReconciliation(job, clientId, financialYearId, returnPeriod);
        } else if (type === 'purchase') {
          result = await processPurchaseReconciliation(job, clientId, financialYearId, returnPeriod);
        }
        
        await job.updateProgress(100);
        return result;
      } catch (error) {
        console.error(`❌ Reconciliation failed:`, error);
        throw error;
      }
    },
    workerOptions
  );
  
  workers[QUEUES.RECONCILIATION].on('completed', (job) => {
    console.log(`✅ Reconciliation job ${job.id} completed`);
  });
  
  workers[QUEUES.RECONCILIATION].on('failed', (job, err) => {
    console.error(`❌ Reconciliation job ${job.id} failed:`, err.message);
  });
};

/**
 * Process sales reconciliation in batches
 */
const processSalesReconciliation = async (job, clientId, financialYearId, returnPeriod) => {
  const BATCH_SIZE = 5000;
  let offset = 0;
  let totalMatched = 0;
  let totalMismatched = 0;
  let totalMissingInGSTR1 = 0;
  let totalMissingInBooks = 0;
  
  // Get total counts first
  const [gstr1Count, booksCount] = await Promise.all([
    pool.query(`
      SELECT COUNT(*) as count FROM gstr1_data 
      WHERE client_id = $1 AND financial_year_id = $2 AND return_period = $3
    `, [clientId, financialYearId, returnPeriod]),
    pool.query(`
      SELECT COUNT(*) as count FROM books_sales 
      WHERE client_id = $1 AND financial_year_id = $2 AND return_period = $3
    `, [clientId, financialYearId, returnPeriod]),
  ]);
  
  const totalGstr1 = parseInt(gstr1Count.rows[0].count);
  const totalBooks = parseInt(booksCount.rows[0].count);
  const totalRecords = totalGstr1 + totalBooks;
  
  if (totalRecords === 0) {
    return { matched: 0, mismatched: 0, missingInGstr1: 0, missingInBooks: 0 };
  }
  
  // Process GSTR-1 records in batches
  let processedGstr1 = 0;
  while (processedGstr1 < totalGstr1) {
    const gstr1Batch = await pool.query(`
      SELECT id, invoice_number, invoice_date, taxable_value, igst, cgst, sgst,
             receiver_gstin, receiver_name
      FROM gstr1_data 
      WHERE client_id = $1 AND financial_year_id = $2 AND return_period = $3
      ORDER BY id
      LIMIT $4 OFFSET $5
    `, [clientId, financialYearId, returnPeriod, BATCH_SIZE, processedGstr1]);
    
    // For each GSTR-1 record, find matching books record
    for (const gstr1 of gstr1Batch.rows) {
      const booksMatch = await pool.query(`
        SELECT id, invoice_number, invoice_date, taxable_value, igst, cgst, sgst,
               customer_gstin, customer_name
        FROM books_sales
        WHERE client_id = $1 AND financial_year_id = $2 
          AND UPPER(TRIM(invoice_number)) = UPPER(TRIM($3))
        LIMIT 1
      `, [clientId, financialYearId, gstr1.invoice_number]);
      
      if (booksMatch.rows.length > 0) {
        const books = booksMatch.rows[0];
        // Check for mismatches
        const taxDiff = Math.abs(
          (parseFloat(gstr1.taxable_value) || 0) - (parseFloat(books.taxable_value) || 0)
        );
        if (taxDiff > 1) {
          totalMismatched++;
        } else {
          totalMatched++;
        }
      } else {
        totalMissingInBooks++;
      }
    }
    
    processedGstr1 += gstr1Batch.rows.length;
    await job.updateProgress(Math.round((processedGstr1 / totalRecords) * 50));
  }
  
  // Process Books records to find missing in GSTR-1
  let processedBooks = 0;
  while (processedBooks < totalBooks) {
    const booksBatch = await pool.query(`
      SELECT id, invoice_number
      FROM books_sales 
      WHERE client_id = $1 AND financial_year_id = $2 AND return_period = $3
      ORDER BY id
      LIMIT $4 OFFSET $5
    `, [clientId, financialYearId, returnPeriod, BATCH_SIZE, processedBooks]);
    
    for (const books of booksBatch.rows) {
      const gstr1Match = await pool.query(`
        SELECT id FROM gstr1_data
        WHERE client_id = $1 AND financial_year_id = $2 
          AND UPPER(TRIM(invoice_number)) = UPPER(TRIM($3))
        LIMIT 1
      `, [clientId, financialYearId, books.invoice_number]);
      
      if (gstr1Match.rows.length === 0) {
        totalMissingInGSTR1++;
      }
    }
    
    processedBooks += booksBatch.rows.length;
    await job.updateProgress(50 + Math.round((processedBooks / totalRecords) * 50));
  }
  
  return {
    matched: totalMatched,
    mismatched: totalMismatched,
    missingInGstr1: totalMissingInGSTR1,
    missingInBooks: totalMissingInBooks,
    processedGstr1: totalGstr1,
    processedBooks: totalBooks,
  };
};

/**
 * Process purchase reconciliation in batches
 */
const processPurchaseReconciliation = async (job, clientId, financialYearId, returnPeriod) => {
  // Similar implementation for purchase reconciliation
  // ... (implement similarly to sales)
  return { matched: 0, mismatched: 0, missingIn2B: 0, missingInBooks: 0 };
};

/**
 * Auto-Tagging Worker
 */
const createAutoTaggingWorker = () => {
  workers[QUEUES.AUTO_TAGGING] = new Worker(
    QUEUES.AUTO_TAGGING,
    async (job) => {
      const { clientId, financialYearId, returnPeriod, type } = job.data;
      
      console.log(`🏷️ Processing auto-tagging: ${type} for client ${clientId}`);
      await job.updateProgress(0);
      
      try {
        const result = await processAutoTagging(job, clientId, financialYearId, returnPeriod, type);
        await job.updateProgress(100);
        return result;
      } catch (error) {
        console.error(`❌ Auto-tagging failed:`, error);
        throw error;
      }
    },
    workerOptions
  );
};

/**
 * Process auto-tagging in batches
 */
const processAutoTagging = async (job, clientId, financialYearId, returnPeriod, type) => {
  const BATCH_SIZE = 1000;
  let tagged = 0;
  let skipped = 0;
  
  // Fetch tagging rules for the client
  const rulesResult = await pool.query(`
    SELECT * FROM tag_rules WHERE client_id = $1 AND is_active = true
  `, [clientId]);
  const rules = rulesResult.rows;
  
  if (rules.length === 0) {
    return { tagged: 0, skipped: 0, message: 'No active tagging rules' };
  }
  
  // Process records in batches
  let offset = 0;
  let hasMore = true;
  
  while (hasMore) {
    const tableName = type === 'sales' ? 'gstr1_data' : 'gstr2b_data';
    const booksTable = type === 'sales' ? 'books_sales' : 'books_purchases';
    
    const records = await pool.query(`
      SELECT g.*, b.id as books_id
      FROM ${tableName} g
      LEFT JOIN ${booksTable} b ON 
        g.client_id = b.client_id AND
        UPPER(TRIM(g.invoice_number)) = UPPER(TRIM(b.invoice_number))
      WHERE g.client_id = $1 AND g.financial_year_id = $2 AND g.return_period = $3
      ORDER BY g.id
      LIMIT $4 OFFSET $5
    `, [clientId, financialYearId, returnPeriod, BATCH_SIZE, offset]);
    
    if (records.rows.length === 0) {
      hasMore = false;
      continue;
    }
    
    for (const record of records.rows) {
      // Check each rule
      for (const rule of rules) {
        if (matchesRule(record, rule)) {
          // Insert tagging record
          await pool.query(`
            INSERT INTO invoice_tags (
              client_id, financial_year_id, return_period,
              gst_record_id, books_record_id, tag_status, source
            ) VALUES ($1, $2, $3, $4, $5, $6, 'auto')
            ON CONFLICT DO NOTHING
          `, [
            clientId, financialYearId, returnPeriod,
            record.id, record.books_id, rule.tag_status,
          ]);
          tagged++;
          break;
        }
      }
      skipped++;
    }
    
    offset += records.rows.length;
    await job.updateProgress(Math.min(99, Math.round((offset / 10000) * 100)));
  }
  
  return { tagged, skipped, rulesApplied: rules.length };
};

/**
 * Check if record matches a tagging rule
 */
const matchesRule = (record, rule) => {
  // Implement rule matching logic
  const conditions = rule.conditions || {};
  
  for (const [field, condition] of Object.entries(conditions)) {
    const value = record[field];
    if (condition.equals && value !== condition.equals) return false;
    if (condition.contains && !String(value).includes(condition.contains)) return false;
    if (condition.gt && parseFloat(value) <= parseFloat(condition.gt)) return false;
    if (condition.lt && parseFloat(value) >= parseFloat(condition.lt)) return false;
  }
  
  return true;
};

/**
 * Data Import Worker
 */
const createDataImportWorker = () => {
  workers[QUEUES.DATA_IMPORT] = new Worker(
    QUEUES.DATA_IMPORT,
    async (job) => {
      const { clientId, financialYearId, returnPeriod, fileType, filePath, dataType } = job.data;
      
      console.log(`📥 Processing import: ${dataType} from ${fileType}`);
      await job.updateProgress(0);
      
      try {
        const result = await processDataImport(job, job.data);
        await job.updateProgress(100);
        return result;
      } catch (error) {
        console.error(`❌ Import failed:`, error);
        throw error;
      }
    },
    { ...workerOptions, concurrency: 1 } // Single concurrent import
  );
};

/**
 * Process data import (stub - implement with streaming)
 */
const processDataImport = async (job, params) => {
  // This would use streaming import - see streamingImport.js
  return { imported: 0, errors: [] };
};

/**
 * Initialize all workers
 */
const initWorkers = () => {
  if (!bullmqAvailable || !Worker || redisDisabled) {
    console.log('ℹ️ Workers disabled (Redis/BullMQ unavailable or disabled via env)');
    return false;
  }
  
  try {
    createReconciliationWorker();
    createAutoTaggingWorker();
    createDataImportWorker();
    console.log('✅ Background workers initialized');
    return true;
  } catch (error) {
    console.warn('⚠️ Workers not available:', error.message);
    return false;
  }
};

/**
 * Graceful shutdown
 */
const shutdown = async () => {
  console.log('🛑 Shutting down workers...');
  for (const worker of Object.values(workers)) {
    await worker.close();
  }
  console.log('✅ Workers shut down');
};

module.exports = {
  initWorkers,
  workers,
  shutdown,
};
