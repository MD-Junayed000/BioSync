/**
 * Redis cache layer.
 *
 * Provides a thin wrapper around ioredis for caching frequently-accessed
 * data (latest vitals, patient summaries, AI verdicts) to reduce DB load
 * and improve real-time response times.
 *
 * Cache strategy:
 *   - Latest vitals per patient: TTL 30s (refreshed on each ingest)
 *   - Patient summary: TTL 60s
 *   - AI health verdict: TTL 5 min (refreshed by AI monitor)
 *   - Admin metrics: TTL 30s
 *
 * When Redis is unavailable, all methods gracefully fall back to null
 * (cache miss) so the app continues to work without Redis.
 */

const Redis = require("ioredis");
const config = require("../config");

let client = null;
let connected = false;

const init = () => {
  if (client) return client;

  client = new Redis({
    host: config.redis.host,
    port: config.redis.port,
    password: config.redis.password || undefined,
    db: config.redis.db,
    maxRetriesPerRequest: 3,
    retryStrategy: (times) => {
      if (times > 5) return null; // stop retrying after 5 attempts
      return Math.min(times * 200, 2000);
    },
    lazyConnect: false,
    enableReadyCheck: true,
  });

  client.on("connect", () => {
    connected = true;
    console.log("[redis] connected");
  });

  client.on("error", (err) => {
    connected = false;
    console.warn("[redis] error:", err.message);
  });

  client.on("close", () => {
    connected = false;
  });

  return client;
};

// ─── Cache keys ──────────────────────────────────────────────────────────────

const keys = {
  latestVitals: (patientId) => `vitals:latest:${patientId}`,
  patientSummary: (patientId) => `patient:summary:${patientId}`,
  aiVerdict: (patientId) => `ai:verdict:${patientId}`,
  adminMetrics: () => "admin:metrics",
  patientAlerts: (patientId) => `alerts:recent:${patientId}`,
};

// ─── Generic operations ──────────────────────────────────────────────────────

const get = async (key) => {
  if (!connected || !client) return null;
  try {
    const val = await client.get(key);
    return val ? JSON.parse(val) : null;
  } catch (err) {
    console.warn("[redis] get error:", err.message);
    return null;
  }
};

const set = async (key, value, ttlSeconds = 60) => {
  if (!connected || !client) return;
  try {
    await client.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch (err) {
    console.warn("[redis] set error:", err.message);
  }
};

const del = async (key) => {
  if (!connected || !client) return;
  try {
    await client.del(key);
  } catch (err) {
    console.warn("[redis] del error:", err.message);
  }
};

const invalidatePatient = async (patientId) => {
  await del(keys.latestVitals(patientId));
  await del(keys.patientSummary(patientId));
  await del(keys.patientAlerts(patientId));
};

// ─── High-level cache methods ────────────────────────────────────────────────

const cacheLatestVitals = async (patientId, vitals) => {
  await set(keys.latestVitals(patientId), vitals, 30);
};

const getLatestVitals = async (patientId) => {
  return get(keys.latestVitals(patientId));
};

const cacheAiVerdict = async (patientId, verdict) => {
  await set(keys.aiVerdict(patientId), verdict, 300); // 5 min
};

const getAiVerdict = async (patientId) => {
  return get(keys.aiVerdict(patientId));
};

const cacheAdminMetrics = async (metrics) => {
  await set(keys.adminMetrics(), metrics, 30);
};

const getAdminMetrics = async () => {
  return get(keys.adminMetrics());
};

const isConnected = () => connected;

module.exports = {
  init,
  get,
  set,
  del,
  keys,
  invalidatePatient,
  cacheLatestVitals,
  getLatestVitals,
  cacheAiVerdict,
  getAiVerdict,
  cacheAdminMetrics,
  getAdminMetrics,
  isConnected,
};
