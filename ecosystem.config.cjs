module.exports = {
  apps: [
    {
      name: 'hamza-trading-bot',
      script: './dist/server.cjs',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork', // IMPORTANT: Keep 1 stateful instance so WebSocket & 24/7 Autopilot never duplicate orders
      autorestart: true,
      watch: false,
      max_memory_restart: '900M',
      restart_delay: 3000,
      kill_timeout: 8000,
      max_restarts: 25,
      min_uptime: '10s',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
      out_file: './logs/bot-out.log',
      error_file: './logs/bot-err.log',
      merge_logs: true,
      time: true,
    },
  ],
};
