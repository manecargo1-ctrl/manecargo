module.exports = {
  apps: [
    {
      name: 'manecargo-erp',
      script: 'server.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 3000
      }
    },
    {
      name: 'manecargo-zap',
      script: 'motor-zap/server.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        ZAP_PORT: 3001
      }
    }
  ]
};
