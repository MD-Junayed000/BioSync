const http = require("http");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const config = require("./config");
const { attachWebSocket } = require("./ws");

const authRoutes = require("./routes/auth");
const ingestRoutes = require("./routes/ingest");
const patientsRoutes = require("./routes/patients");
const adminRoutes = require("./routes/admin");
const clinicianRoutes = require("./routes/clinicians");
const caregiverRoutes = require("./routes/caregivers");
const aiMonitor = require("./lib/ai_monitor");
const cache = require("./lib/cache");

const app = express();

// Behind a reverse proxy / load balancer in production, trust X-Forwarded-* so
// rate limiting and req.ip work correctly.
app.set("trust proxy", 1);

// --- Security middleware ---
app.use(
  helmet({
    contentSecurityPolicy: false, // API; CSP is enforced by the frontend.
    crossOriginResourcePolicy: { policy: "cross-origin" },
    hsts: config.isProd
      ? { maxAge: 15552000, includeSubDomains: true, preload: true }
      : false,
  }),
);

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true); // server-to-server / curl
    if (config.corsOrigins.includes(origin)) return callback(null, true);
    return callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Authorization", "Content-Type", "x-device-key"],
};
app.use(cors(corsOptions));

app.use(express.json({ limit: "256kb" }));
app.use(morgan(config.isProd ? "combined" : "dev"));

// --- Rate limiting ---
// Aggressive on auth (brute-force surface), generous elsewhere.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many auth attempts, try again later." },
});

const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(generalLimiter);

// --- Routes ---
app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "backend",
    env: config.env,
    redis: cache.isConnected() ? "connected" : "disconnected",
  });
});

app.use("/auth", authLimiter, authRoutes);
app.use("/ingest", ingestRoutes);
app.use("/patients", patientsRoutes);
app.use("/admin", adminRoutes);
app.use("/clinicians", clinicianRoutes);
app.use("/caregivers", caregiverRoutes);

// 404
app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Error handler — never leak internals in production.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  // eslint-disable-next-line no-console
  console.error("unhandled error:", err);
  if (err && err.message && err.message.startsWith("Origin ")) {
    return res.status(403).json({ error: "CORS: origin not allowed" });
  }
  res.status(500).json({ error: "Internal server error" });
});

const server = http.createServer(app);
const { broadcastPatient } = attachWebSocket(server);
app.locals.broadcastPatient = broadcastPatient;

server.listen(config.port, () => {
  // eslint-disable-next-line no-console
  console.log(`Backend listening on ${config.port} (env=${config.env})`);
  cache.init();
  aiMonitor.start();
});

module.exports = app;
