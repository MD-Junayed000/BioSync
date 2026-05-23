const dotenv = require("dotenv");

dotenv.config();

const env = process.env.NODE_ENV || "development";
const isProd = env === "production";

const rawSecret = process.env.JWT_SECRET || "";
const weakDefaults = new Set([
  "",
  "dev-secret",
  "dev-secret-change",
  "change-me",
  "secret",
]);

if (isProd && (weakDefaults.has(rawSecret) || rawSecret.length < 32)) {
  // Fail fast: refuse to start in prod with a weak/missing secret.
  // eslint-disable-next-line no-console
  console.error(
    "FATAL: JWT_SECRET must be set to a strong random value (>= 32 chars) when NODE_ENV=production.",
  );
  process.exit(1);
}

const config = {
  env,
  isProd,
  port: parseInt(process.env.PORT || "4000", 10),
  jwtSecret: rawSecret || "dev-only-secret-do-not-use-in-prod-32chars",
  jwtIssuer: process.env.JWT_ISSUER || "smart-health-monitor",
  jwtAudience: process.env.JWT_AUDIENCE || "smart-health-monitor-clients",
  jwtTtl: process.env.JWT_TTL || "8h",
  corsOrigins: (process.env.CORS_ORIGINS || "http://localhost:3000,https://localhost")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  aiWorkerUrl: process.env.AI_WORKER_URL || "http://localhost:5001",
  db: {
    host: process.env.DB_HOST || "localhost",
    port: parseInt(process.env.DB_PORT || "5432", 10),
    user: process.env.DB_USER || "app",
    password: process.env.DB_PASSWORD || "app",
    database: process.env.DB_NAME || "health",
  },
  demoDeviceKey: process.env.DEMO_DEVICE_KEY || "demo-device-key",

  // --- SMTP / email ---
  // When SMTP_HOST is empty we run in stub mode: emails are logged to stdout
  // instead of being sent. Useful for local dev and CI.
  smtp: {
    host: process.env.SMTP_HOST || "",
    port: parseInt(process.env.SMTP_PORT || "587", 10),
    secure: (process.env.SMTP_SECURE || "false") === "true",
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    fromAddress:
      process.env.SMTP_FROM || "Smart Health Monitor <no-reply@example.com>",
  },
  appBaseUrl: process.env.APP_BASE_URL || "http://localhost:3000",

  // --- Redis (caching layer) ---
  redis: {
    host: process.env.REDIS_HOST || "redis",
    port: parseInt(process.env.REDIS_PORT || "6379", 10),
    password: process.env.REDIS_PASSWORD || "",
    db: parseInt(process.env.REDIS_DB || "0", 10),
  },

  // --- AI monitor (background scheduler) ---
  aiMonitor: {
    enabled: (process.env.AI_MONITOR_ENABLED || "true") === "true",
    // Cron string: every 5 minutes by default.
    cron: process.env.AI_MONITOR_CRON || "*/5 * * * *",
  },
};

module.exports = config;
