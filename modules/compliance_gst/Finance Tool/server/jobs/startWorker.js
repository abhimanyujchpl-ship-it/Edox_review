/**
 * Background Worker Starter
 * Run this as a separate process for background job processing.
 * 
 * Usage: node server/jobs/startWorker.js
 * Or with PM2: pm2 start ecosystem.config.js (starts gst-worker)
 */

require('dotenv').config();
const { initWorkers, shutdown } = require('./workers');

console.log(`
╔═══════════════════════════════════════════════════════════════╗
║              GST Reconciliation Background Worker             ║
╠═══════════════════════════════════════════════════════════════╣
║  Processing: Reconciliation, Auto-Tagging, Data Imports       ║
║  Concurrency: ${(process.env.WORKER_CONCURRENCY || 2).toString().padEnd(47)}║
╚═══════════════════════════════════════════════════════════════╝
`);

// Initialize workers
const success = initWorkers();

if (!success) {
  console.error('❌ Failed to initialize workers. Ensure Redis is running.');
  console.log('\nTo install Redis:');
  console.log('  - Windows: Download from https://github.com/microsoftarchive/redis/releases');
  console.log('  - Mac: brew install redis && brew services start redis');
  console.log('  - Linux: sudo apt install redis-server && sudo systemctl start redis');
  process.exit(1);
}

console.log('✅ Workers initialized and listening for jobs\n');

// Handle graceful shutdown
process.on('SIGTERM', async () => {
  console.log('\n🛑 Received SIGTERM, shutting down gracefully...');
  await shutdown();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('\n🛑 Received SIGINT, shutting down gracefully...');
  await shutdown();
  process.exit(0);
});

// Keep process alive
process.stdin.resume();

// Log memory usage periodically
setInterval(() => {
  const used = process.memoryUsage();
  console.log(`[${new Date().toISOString()}] Memory: ${Math.round(used.heapUsed / 1024 / 1024)}MB / ${Math.round(used.heapTotal / 1024 / 1024)}MB`);
}, 60000); // Every minute
