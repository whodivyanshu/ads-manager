/**
 * PM2 process file for a bare-metal / VM deployment (Nginx on the host in front, see deploy/nginx/adcontrol.conf).
 *
 *   ./scripts/deploy.sh                    # install, build, migrate and (re)load everything
 *   pm2 start deploy/pm2/ecosystem.config.cjs && pm2 save && pm2 startup
 *
 * Secrets live in one environment file outside the repository (default /etc/adcontrol/adcontrol.env, mode 600),
 * loaded by Node itself (--env-file), so they never appear in `pm2 show` / `pm2 env` output or in this file.
 */
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const envFile = process.env.ADCONTROL_ENV_FILE || "/etc/adcontrol/adcontrol.env";
const logDir = process.env.ADCONTROL_LOG_DIR || path.join(root, "logs");

const common = {
  cwd: root,
  time: true,
  merge_logs: true,
  autorestart: true,
  max_restarts: 20,
  min_uptime: "10s",
  exp_backoff_restart_delay: 200,
  out_file: path.join(logDir, "pm2-out.log"),
  error_file: path.join(logDir, "pm2-error.log"),
};

module.exports = {
  apps: [
    {
      ...common,
      name: "adcontrol-api",
      script: "apps/api/dist/server.js",
      node_args: `--env-file=${envFile} --enable-source-maps`,
      // Stateless: scale with instances; the rate limiter, sessions and queues live in Redis/Postgres.
      instances: Number(process.env.ADCONTROL_API_INSTANCES || 2),
      exec_mode: "cluster",
      env: { NODE_ENV: "production", API_HOST: "127.0.0.1", API_PORT: process.env.ADCONTROL_API_PORT || "4000" },
      kill_timeout: 15000,
      max_memory_restart: "1G",
    },
    {
      ...common,
      name: "adcontrol-workers",
      script: "apps/workers/dist/index.js",
      node_args: `--env-file=${envFile} --enable-source-maps`,
      instances: Number(process.env.ADCONTROL_WORKER_INSTANCES || 1),
      exec_mode: "fork",
      env: { NODE_ENV: "production" },
      // Let active sync jobs finish (BullMQ graceful close) before PM2 kills the process.
      kill_timeout: 60000,
      max_memory_restart: "1500M",
    },
    {
      ...common,
      name: "adcontrol-web",
      script: "apps/web/.next/standalone/apps/web/server.js",
      node_args: `--env-file=${envFile}`,
      instances: 1,
      exec_mode: "fork",
      env: { NODE_ENV: "production", PORT: process.env.ADCONTROL_WEB_PORT || "3000", HOSTNAME: "127.0.0.1" },
      max_memory_restart: "768M",
    },
  ],
};
