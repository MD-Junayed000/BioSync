const dotenv = require("dotenv");

dotenv.config();

const config = {
  port: parseInt(process.env.PORT || "4000", 10),
  jwtSecret: process.env.JWT_SECRET || "dev-secret",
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
