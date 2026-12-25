// For PM2: `pm2 start ecosystem.config.cjs` from this folder. Settings are in .env.
module.exports = {
  apps: [
    {
      name: "flashbulb",
      cwd: __dirname,
      script: "dist/src/index.js",
      // One process only: it also runs the decay worker, and SQLite expects a single writer.
      exec_mode: "fork",
      instances: 1,
      max_memory_restart: "800M",
      // Time to finish requests that are under way. A decay step cut short is retried later.
      kill_timeout: 10_000,
    },
  ],
};
