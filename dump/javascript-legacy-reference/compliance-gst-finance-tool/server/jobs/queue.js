/**
 * Background Job Processing with BullMQ
 * Handles heavy operations like reconciliation, auto-tagging, and large imports.
 * Gracefully handles when Redis is not available.
 */

const path = require('path');
let Queue, Worker, QueueEvents;
let bullmqAvailable = false;

try {
  const bullmq = require('bullmq');
  Queue = bullmq.Queue;
  Worker = bullmq.Worker;
  QueueEvents = bullmq.QueueEvents;
  bullmqAvailable = true;
} catch (e) {
  console.log('ℹ️ BullMQ not available, background jobs disabled');
}

// Load env from root and server/.env
require('dotenv').config();
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), override: false });

// Allow disabling Redis/BullMQ in dev to avoid noisy connection errors
const redisDisabled =
  process.env.DISABLE_REDIS === '1' ||
  process.env.DISABLE_REDIS === 'true' ||
  process.env.DISABLE_BULLMQ === '1' ||
  process.env.DISABLE_BULLMQ === 'true';
if (redisDisabled) {
  bullmqAvailable = false;
  console.log('ℹ️ Redis/BullMQ disabled via env; background queues will run synchronously.');
}

// Redis connection for BullMQ
const redisConnection = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null, // Required for BullMQ
};

// Queue names
const QUEUES = {
  RECONCILIATION: 'reconciliation',
  AUTO_TAGGING: 'auto-tagging',
  DATA_IMPORT: 'data-import',
  REPORT_GENERATION: 'report-generation',
  DATA_EXPORT: 'data-export',
  CLEANUP: 'cleanup',
};

// Check if queues are available
const isQueueAvailable = () => bullmqAvailable && !redisDisabled;

// Queue configurations
const queueOptions = {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 1000,
    },
    removeOnComplete: {
      count: 100, // Keep last 100 completed jobs
      age: 24 * 3600, // Keep for 24 hours
    },
    removeOnFail: {
      count: 200, // Keep last 200 failed jobs
      age: 7 * 24 * 3600, // Keep for 7 days
    },
  },
};

// Create queues
const queues = {};
const queueEvents = {};

const initQueues = () => {
  if (!isQueueAvailable()) {
    console.log('ℹ️ BullMQ not available, queues disabled');
    return false;
  }
  
  try {
    Object.values(QUEUES).forEach(queueName => {
      queues[queueName] = new Queue(queueName, queueOptions);
      queueEvents[queueName] = new QueueEvents(queueName, { connection: redisConnection });
      
      // Queue event listeners
      queueEvents[queueName].on('completed', ({ jobId, returnvalue }) => {
        console.log(`✅ Job ${jobId} in ${queueName} completed`);
      });
      
      queueEvents[queueName].on('failed', ({ jobId, failedReason }) => {
        console.error(`❌ Job ${jobId} in ${queueName} failed:`, failedReason);
      });
      
      queueEvents[queueName].on('progress', ({ jobId, data }) => {
        console.log(`📊 Job ${jobId} progress:`, data);
      });
    });
    
    console.log('✅ BullMQ queues initialized');
    return true;
  } catch (error) {
    console.warn('⚠️ BullMQ not available:', error.message);
    return false;
  }
};

// Job creators
const jobs = {
  /**
   * Queue a reconciliation job
   */
  async queueReconciliation(params) {
    if (!bullmqAvailable || !queues[QUEUES.RECONCILIATION]) {
      console.log('ℹ️ Queues not available, running reconciliation synchronously');
      return { jobId: null, queue: QUEUES.RECONCILIATION, sync: true };
    }
    
    const { clientId, financialYearId, returnPeriod, type, userId } = params;
    
    const job = await queues[QUEUES.RECONCILIATION].add(
      `recon-${type}-${clientId}-${returnPeriod}`,
      {
        clientId,
        financialYearId,
        returnPeriod,
        type,
        userId,
        startedAt: new Date().toISOString(),
      },
      {
        priority: 1,
        jobId: `recon-${type}-${clientId}-${financialYearId}-${returnPeriod}`,
      }
    );
    
    return { jobId: job.id, queue: QUEUES.RECONCILIATION };
  },
  
  /**
   * Queue an auto-tagging job
   */
  async queueAutoTagging(params) {
    if (!bullmqAvailable || !queues[QUEUES.AUTO_TAGGING]) {
      return { jobId: null, queue: QUEUES.AUTO_TAGGING, sync: true };
    }
    
    const { clientId, financialYearId, returnPeriod, type, userId } = params;
    
    const job = await queues[QUEUES.AUTO_TAGGING].add(
      `autotag-${type}-${clientId}-${returnPeriod}`,
      {
        clientId,
        financialYearId,
        returnPeriod,
        type,
        userId,
        startedAt: new Date().toISOString(),
      },
      {
        priority: 2,
      }
    );
    
    return { jobId: job.id, queue: QUEUES.AUTO_TAGGING };
  },
  
  /**
   * Queue a data import job
   */
  async queueDataImport(params) {
    const { 
      clientId, 
      financialYearId, 
      returnPeriod, 
      fileType, 
      filePath, 
      userId,
      dataType, // gstr1, gstr2b, sales, purchases, etc
    } = params;
    
    const job = await queues[QUEUES.DATA_IMPORT].add(
      `import-${dataType}-${clientId}`,
      {
        clientId,
        financialYearId,
        returnPeriod,
        fileType,
        filePath,
        dataType,
        userId,
        startedAt: new Date().toISOString(),
      },
      {
        priority: 1,
      }
    );
    
    return { jobId: job.id, queue: QUEUES.DATA_IMPORT };
  },
  
  /**
   * Queue a report generation job
   */
  async queueReportGeneration(params) {
    const { clientId, financialYearId, reportType, filters, userId } = params;
    
    const job = await queues[QUEUES.REPORT_GENERATION].add(
      `report-${reportType}-${clientId}`,
      {
        clientId,
        financialYearId,
        reportType,
        filters,
        userId,
        startedAt: new Date().toISOString(),
      },
      {
        priority: 3,
      }
    );
    
    return { jobId: job.id, queue: QUEUES.REPORT_GENERATION };
  },
  
  /**
   * Queue a data export job
   */
  async queueDataExport(params) {
    const { clientId, financialYearId, exportType, filters, format, userId } = params;
    
    const job = await queues[QUEUES.DATA_EXPORT].add(
      `export-${exportType}-${clientId}`,
      {
        clientId,
        financialYearId,
        exportType,
        filters,
        format,
        userId,
        startedAt: new Date().toISOString(),
      },
      {
        priority: 4,
      }
    );
    
    return { jobId: job.id, queue: QUEUES.DATA_EXPORT };
  },
};

// Job status checker
const getJobStatus = async (queueName, jobId) => {
  const queue = queues[queueName];
  if (!queue) return null;
  
  const job = await queue.getJob(jobId);
  if (!job) return null;
  
  const state = await job.getState();
  const progress = job.progress;
  
  return {
    id: job.id,
    name: job.name,
    state,
    progress,
    data: job.data,
    result: job.returnvalue,
    failedReason: job.failedReason,
    attemptsMade: job.attemptsMade,
    timestamp: job.timestamp,
    finishedOn: job.finishedOn,
  };
};

// Get queue statistics
const getQueueStats = async (queueName) => {
  const queue = queues[queueName];
  if (!queue) return null;
  
  const [waiting, active, completed, failed, delayed] = await Promise.all([
    queue.getWaitingCount(),
    queue.getActiveCount(),
    queue.getCompletedCount(),
    queue.getFailedCount(),
    queue.getDelayedCount(),
  ]);
  
  return {
    name: queueName,
    waiting,
    active,
    completed,
    failed,
    delayed,
    total: waiting + active + delayed,
  };
};

// Get all queue stats
const getAllQueueStats = async () => {
  const stats = {};
  for (const queueName of Object.values(QUEUES)) {
    stats[queueName] = await getQueueStats(queueName);
  }
  return stats;
};

// Clean old jobs
const cleanOldJobs = async (queueName, gracePeriod = 24 * 3600 * 1000) => {
  const queue = queues[queueName];
  if (!queue) return;
  
  await queue.clean(gracePeriod, 1000, 'completed');
  await queue.clean(gracePeriod * 7, 1000, 'failed');
};

// Graceful shutdown
const shutdown = async () => {
  console.log('🛑 Shutting down queues...');
  for (const queue of Object.values(queues)) {
    await queue.close();
  }
  for (const events of Object.values(queueEvents)) {
    await events.close();
  }
  console.log('✅ Queues shut down');
};

module.exports = {
  QUEUES,
  initQueues,
  queues,
  jobs,
  getJobStatus,
  getQueueStats,
  getAllQueueStats,
  cleanOldJobs,
  shutdown,
  redisConnection,
};
