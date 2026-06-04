const express = require("express");
const { withService } = require("../db");
const config = require("../config");
const { fetchWithTimeout } = require("../lib/http");
const cache = require("../lib/cache");

const router = express.Router();

router.post("/", async (req, res) => {
  const deviceKey = req.headers["x-device-key"];
  if (!deviceKey) {
    return res.status(401).json({ error: "Missing device key" });
  }

  const ingestion = await withService(async (client) => {
    const deviceResult = await client.query(
      "SELECT id, patient_id FROM devices WHERE api_key = $1",
      [deviceKey],
    );
    const device = deviceResult.rows[0];
    if (!device) {
      return { error: "Invalid device key" };
    }

    const timestamp = req.body.ts ? new Date(req.body.ts) : new Date();
    const raw = req.body.raw || {};
    const derived = req.body.derived || null;

    await client.query(
      "INSERT INTO vitals_raw (patient_id, device_id, ts, payload) VALUES ($1, $2, $3, $4)",
      [device.patient_id, device.id, timestamp, raw],
    );

    if (derived) {
      await client.query(
        "INSERT INTO vitals_derived (patient_id, device_id, ts, heart_rate, spo2, temperature_c, motion, steps) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        [
          device.patient_id,
          device.id,
          timestamp,
          derived.heart_rate || null,
          derived.spo2 || null,
          derived.temperature_c || null,
          derived.motion || null,
          derived.steps || null,
        ],
      );
    }

    return { device, timestamp, derived };
  });

  if (ingestion.error) {
    return res.status(401).json({ error: ingestion.error });
  }

  const { device, timestamp, derived } = ingestion;

  if (derived && req.app.locals.broadcastPatient) {
    req.app.locals.broadcastPatient(device.patient_id, {
      type: "vitals",
      patientId: device.patient_id,
      data: {
        ts: timestamp,
        ...derived,
      },
    });
  }

  // Cache latest vitals (30s TTL). Must NOT call invalidatePatient after this
  // because invalidatePatient deletes the vitals:latest key we just wrote.
  if (derived) {
    cache.cacheLatestVitals(device.patient_id, { ts: timestamp, ...derived });
  }

  // Fire-and-forget AI analysis — never await, never block the ingest response.
  if (config.aiWorkerUrl) {
    fetchWithTimeout(
      `${config.aiWorkerUrl}/analyze`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patient_id: device.patient_id }),
      },
      10000,
    )
      .then(async (response) => {
        if (response.ok && req.app.locals.broadcastPatient) {
          const payload = await response.json();
          if (Array.isArray(payload.alerts)) {
            payload.alerts.forEach((alert) => {
              req.app.locals.broadcastPatient(device.patient_id, {
                type: "alert",
                patientId: device.patient_id,
                data: {
                  ts: new Date().toISOString(),
                  severity: alert.severity,
                  message: alert.message,
                },
              });
            });
          }
        }
      })
      .catch(() => {}); // Ignore worker errors for ingestion stability
  }

  return res.json({ ok: true });
});

module.exports = router;
