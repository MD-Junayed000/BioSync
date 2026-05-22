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
  corsOrigins: (process.env.CORS_ORIGINS || "http://localhost:3000")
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
};

module.exports = config;
