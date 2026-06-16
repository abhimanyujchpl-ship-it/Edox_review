/**
 * PM2 Ecosystem Configuration
 * For production deployment with clustering support.
 * 
 * Usage:
 *   Development: pm2 start ecosystem.config.js --env development
 *   Production:  pm2 start ecosystem.config.js --env production
 *   
 * Commands:
 *   pm2 start ecosystem.config.js    - Start all apps
 *   pm2 stop all                     - Stop all apps
 *   pm2 restart all                  - Restart all apps
 *   pm2 reload all                   - Zero-downtime reload
 *   pm2 logs                         - View logs
 *   pm2 monit                        - Monitor apps
 *   pm2 list                         - List running apps
 */

module.exports = {
  apps: [
    // Main API Server (clustered)
    {
      name: 'gst-api',
      script: 'server/index.js',
      instances: 'max', // Use all CPU cores
      exec_mode: 'cluster',
      watch: false,
      max_memory_restart: '500M',
      
      // Environment variables
      env: {
        NODE_ENV: 'development',
        PORT: 5102,
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: 5102,
        // Override with actual production values
        // DATABASE_URL: 'postgresql://...',
        // REDIS_URL: 'redis://...',
      },
      
      // Cluster settings
      instance_var: 'INSTANCE_ID',
      
      // Auto-restart settings
      autorestart: true,
      restart_delay: 4000,
      max_restarts: 10,
      
      // Graceful shutdown
      kill_timeout: 5000,
      wait_ready: true,
      listen_timeout: 10000,
      
      // Logging
      error_file: 'logs/api-error.log',
      out_file: 'logs/api-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      
      // Node arguments
      node_args: [
        '--max-old-space-size=512', // Limit memory per instance
      ],
    },
    
    // Background Job Worker (single instance)
    {
      name: 'gst-worker',
      script: 'server/jobs/startWorker.js',
      instances: 1, // Single worker instance
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '1G', // Workers may need more memory
      
      env: {
        NODE_ENV: 'development',
        WORKER_CONCURRENCY: 2,
      },
      env_production: {
        NODE_ENV: 'production',
        WORKER_CONCURRENCY: 4,
      },
      
      autorestart: true,
      restart_delay: 5000,
      max_restarts: 5,
      
      error_file: 'logs/worker-error.log',
      out_file: 'logs/worker-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      
      // Node arguments for more memory
      node_args: [
        '--max-old-space-size=1024',
      ],
    },
  ],
  
  // Deployment configuration (optional)
  deploy: {
    production: {
      user: 'deploy',
      host: '192.168.1.100', // Replace with actual server
      ref: 'origin/main',
      repo: 'git@github.com:your-org/gst-reconciliation.git',
      path: '/var/www/gst-reconciliation',
      'pre-deploy-local': '',
      'post-deploy': 'npm install && pm2 reload ecosystem.config.js --env production',
      'pre-setup': '',
    },
    staging: {
      user: 'deploy',
      host: '192.168.1.101', // Replace with actual staging server
      ref: 'origin/develop',
      repo: 'git@github.com:your-org/gst-reconciliation.git',
      path: '/var/www/gst-reconciliation-staging',
      'post-deploy': 'npm install && pm2 reload ecosystem.config.js --env development',
    },
  },
};
