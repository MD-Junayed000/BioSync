const express = require("express");
const multer = require("multer");
const { authMiddleware, requirePatientAccess } = require("../auth");
const { withUser } = require("../db");
const config = require("../config");
const { fetchWithTimeout } = require("../lib/http");
const cache = require("../lib/cache");

const router = express.Router();

// In-memory parser for small PDFs (<= 8 MB). Larger files should be pushed
// to S3-compatible storage in production; the worker can then pull them.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
});

const limitParam = (req, fallback) => {
  const value = parseInt(req.query.limit || "", 10);
  return Number.isFinite(value) ? Math.min(value, 200) : fallback;
};

router.get(
  "/:id/detail",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    // Caregivers must use the redacted /summary view. /detail is full PHI.
    if (req.user.role === "caregiver") {
      return res
        .status(403)
        .json({ error: "Caregivers cannot view raw vitals. Use /summary." });
    }
    const patientId = req.params.id;
    const data = await withUser(req.user, async (client) => {
      const info = await client.query(
        "SELECT id, display_name, org_id, created_at FROM patients WHERE id = $1",
        [patientId],
      );
      const vitalsHistory = await client.query(
        `SELECT ts, heart_rate, spo2, temperature_c, motion, steps
           FROM vitals_derived WHERE patient_id = $1 ORDER BY ts DESC LIMIT 50`,
        [patientId],
      );
      const latestVitals = vitalsHistory.rows[0] || null;
      const alerts = await client.query(
        "SELECT ts, severity, message, source FROM alerts WHERE patient_id = $1 ORDER BY ts DESC LIMIT 20",
        [patientId],
      );
      const insights = await client.query(
        "SELECT ts, summary, model, tags FROM ai_insights WHERE patient_id = $1 ORDER BY ts DESC LIMIT 10",
        [patientId],
      );
      const devices = await client.query(
        "SELECT id, device_type, created_at FROM devices WHERE patient_id = $1",
        [patientId],
      );

      return {
        patient: info.rows[0] || null,
        vitals: latestVitals,
        vitalsHistory: vitalsHistory.rows,
        alerts: alerts.rows,
        insights: insights.rows,
        devices: devices.rows,
      };
    });

    return res.json(data);
  },
);

router.get(
  "/:id/summary",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;

    // Caregivers receive a redacted summary: aggregate signals only, no
    // raw vitals time series, no chat content, no insight model details.
    if (req.user.role === "caregiver") {
      const data = await withUser(req.user, async (client) => {
        const patient = await client.query(
          "SELECT id, display_name FROM patients WHERE id = $1",
          [patientId],
        );
        const latest = await client.query(
          `SELECT ts FROM vitals_derived
            WHERE patient_id = $1 ORDER BY ts DESC LIMIT 1`,
          [patientId],
        );
        const alertCounts = await client.query(
          `SELECT severity, COUNT(*)::int AS n
             FROM alerts
            WHERE patient_id = $1 AND ts > now() - interval '24 hours'
            GROUP BY severity`,
          [patientId],
        );
        const recentHigh = await client.query(
          `SELECT ts, message FROM alerts
            WHERE patient_id = $1 AND severity = 'high'
            ORDER BY ts DESC LIMIT 3`,
          [patientId],
        );
        return {
          patient: patient.rows[0] || null,
          last_seen: latest.rows[0]?.ts || null,
          // Status surfaces a single colour without revealing numeric vitals.
          status: recentHigh.rowCount > 0 ? "needs_attention" : "stable",
          alerts_24h: Object.fromEntries(
            alertCounts.rows.map((r) => [r.severity, r.n]),
          ),
          recent_high_alerts: recentHigh.rows,
        };
      });
      return res.json(data);
    }

    const data = await withUser(req.user, async (client) => {
      const latestVitals = await client.query(
        "SELECT * FROM vitals_derived WHERE patient_id = $1 ORDER BY ts DESC LIMIT 1",
        [patientId],
      );
      const alerts = await client.query(
        "SELECT * FROM alerts WHERE patient_id = $1 ORDER BY ts DESC LIMIT 5",
        [patientId],
      );
      const insights = await client.query(
        "SELECT * FROM ai_insights WHERE patient_id = $1 ORDER BY ts DESC LIMIT 5",
        [patientId],
      );
      const chat = await client.query(
        "SELECT * FROM chat_messages WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 10",
        [patientId],
      );

      return {
        vitals: latestVitals.rows[0] || null,
        alerts: alerts.rows,
        insights: insights.rows,
        chat: chat.rows.reverse(),
      };
    });

    return res.json(data);
  },
);

router.get(
  "/:id/vitals",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;
    const limit = limitParam(req, 100);
    // Optional ?hours=N filter (1–168). When present, restricts to that time window.
    const rawHours = parseFloat(req.query.hours || "");
    const hours = Number.isFinite(rawHours)
      ? Math.min(Math.max(rawHours, 1), 168)
      : null;
    const result = await withUser(req.user, async (client) =>
      hours !== null
        ? client.query(
            `SELECT * FROM vitals_derived
              WHERE patient_id = $1
                AND ts > NOW() - ($2 * INTERVAL '1 hour')
              ORDER BY ts DESC LIMIT $3`,
            [patientId, hours, limit],
          )
        : client.query(
            "SELECT * FROM vitals_derived WHERE patient_id = $1 ORDER BY ts DESC LIMIT $2",
            [patientId, limit],
          ),
    );
    return res.json({ items: result.rows });
  },
);

router.get(
  "/:id/alerts",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;
    const limit = limitParam(req, 50);
    const result = await withUser(req.user, async (client) =>
      client.query(
        "SELECT * FROM alerts WHERE patient_id = $1 ORDER BY ts DESC LIMIT $2",
        [patientId, limit],
      ),
    );
    return res.json({ items: result.rows });
  },
);

router.get(
  "/:id/ai-insights",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;
    const limit = limitParam(req, 50);
    const result = await withUser(req.user, async (client) =>
      client.query(
        "SELECT * FROM ai_insights WHERE patient_id = $1 ORDER BY ts DESC LIMIT $2",
        [patientId, limit],
      ),
    );
    return res.json({ items: result.rows });
  },
);

router.get(
  "/:id/chat",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;
    const limit = limitParam(req, 50);
    const result = await withUser(req.user, async (client) =>
      client.query(
        "SELECT * FROM chat_messages WHERE patient_id = $1 ORDER BY created_at DESC LIMIT $2",
        [patientId, limit],
      ),
    );
    return res.json({ items: result.rows.reverse() });
  },
);

router.post(
  "/:id/chat",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;
    const message = req.body.message;
    const sessionId = req.body.session_id || null;
    if (!message) {
      return res.status(400).json({ error: "Missing message" });
    }

    let response;
    try {
      response = await fetchWithTimeout(
        `${config.aiWorkerUrl}/chat`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            patient_id: patientId,
            message,
            session_id: sessionId,
          }),
        },
        30000,
      );
    } catch (err) {
      return res.status(504).json({ error: "AI worker timeout" });
    }

    if (!response.ok) {
      return res.status(502).json({ error: "AI worker error" });
    }

    const payload = await response.json();

    if (req.app.locals.broadcastPatient) {
      req.app.locals.broadcastPatient(patientId, {
        type: "chat",
        patientId,
        data: payload,
      });
    }

    return res.json(payload);
  },
);

// =====================================================================
// AI Health Verdict: provides a current condition summary for the patient
// =====================================================================

router.get(
  "/:id/health-verdict",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;

    // Check cache first
    const cached = await cache.getAiVerdict(patientId);
    if (cached) return res.json(cached);

    // Get latest vitals and alerts
    const data = await withUser(req.user, async (client) => {
      const vitals = await client.query(
        "SELECT * FROM vitals_derived WHERE patient_id = $1 ORDER BY ts DESC LIMIT 5",
        [patientId],
      );
      const alerts = await client.query(
        "SELECT * FROM alerts WHERE patient_id = $1 ORDER BY ts DESC LIMIT 5",
        [patientId],
      );
      const patient = await client.query(
        "SELECT display_name FROM patients WHERE id = $1",
        [patientId],
      );
      return {
        vitals: vitals.rows,
        alerts: alerts.rows,
        patientName: patient.rows[0]?.display_name || "Patient",
      };
    });

    // Ask AI worker for a health verdict
    let verdict = {
      status: "unknown",
      summary: "Unable to generate health verdict at this time.",
      recommendations: [],
      severity: "info",
      timestamp: new Date().toISOString(),
    };

    try {
      const response = await fetchWithTimeout(
        `${config.aiWorkerUrl}/health-verdict`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            patient_id: patientId,
            patient_name: data.patientName,
            vitals: data.vitals,
            alerts: data.alerts,
          }),
        },
        15000,
      );
      if (response.ok) {
        verdict = await response.json();
      }
    } catch (err) {
      // Fallback: generate a basic verdict from vitals data
      if (data.vitals.length > 0) {
        const latest = data.vitals[0];
        const issues = [];
        if (latest.heart_rate && (latest.heart_rate < 50 || latest.heart_rate > 100)) {
          issues.push(`Heart rate ${latest.heart_rate > 100 ? "elevated" : "low"} (${latest.heart_rate} bpm)`);
        }
        if (latest.spo2 && latest.spo2 < 94) {
          issues.push(`SpO2 below normal (${latest.spo2}%)`);
        }
        if (latest.temperature_c && (latest.temperature_c > 37.8 || latest.temperature_c < 35.5)) {
          issues.push(`Temperature ${latest.temperature_c > 37.8 ? "elevated" : "low"} (${Number(latest.temperature_c).toFixed(1)}°C)`);
        }

        const highAlerts = data.alerts.filter((a) => a.severity === "high");
        verdict = {
          status: highAlerts.length > 0 ? "critical" : issues.length > 0 ? "attention" : "stable",
          summary: issues.length > 0
            ? `${data.patientName} requires attention: ${issues.join("; ")}.`
            : `${data.patientName} vitals are within normal range. All parameters stable.`,
          recommendations: issues.length > 0
            ? ["Monitor closely", "Consider consulting physician if symptoms persist"]
            : ["Continue routine monitoring", "Maintain current activity level"],
          severity: highAlerts.length > 0 ? "high" : issues.length > 0 ? "medium" : "info",
          timestamp: new Date().toISOString(),
          vitals_snapshot: {
            heart_rate: latest.heart_rate,
            spo2: latest.spo2,
            temperature_c: latest.temperature_c,
            steps: latest.steps,
          },
        };
      }
    }

    // Cache the verdict
    await cache.cacheAiVerdict(patientId, verdict);
    return res.json(verdict);
  },
);

// =====================================================================
// RAG Chat Routes (isolated per chat session, PDF knowledge)
// =====================================================================

router.post(
  "/:id/rag/new-chat",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;
    const title = (req.body.title || "New Chat").slice(0, 200);
    try {
      const response = await fetchWithTimeout(
        `${config.aiWorkerUrl}/rag/new-chat`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            patient_id: patientId,
            user_id: req.user.id,
            title,
          }),
        },
        10000,
      );
      if (!response.ok) return res.status(502).json({ error: "Worker error" });
      return res.json(await response.json());
    } catch (err) {
      return res.status(504).json({ error: "Worker timeout" });
    }
  },
);

router.get(
  "/:id/rag/chats",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    try {
      const response = await fetchWithTimeout(
        `${config.aiWorkerUrl}/rag/chats/${encodeURIComponent(req.user.id)}`,
        {},
        10000,
      );
      if (!response.ok) return res.status(502).json({ error: "Worker error" });
      return res.json(await response.json());
    } catch (err) {
      return res.status(504).json({ error: "Worker timeout" });
    }
  },
);

router.get(
  "/:id/rag/messages/:chatId",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    try {
      const response = await fetchWithTimeout(
        `${config.aiWorkerUrl}/rag/messages/${encodeURIComponent(req.params.chatId)}`,
        {},
        10000,
      );
      if (!response.ok) return res.status(502).json({ error: "Worker error" });
      return res.json(await response.json());
    } catch (err) {
      return res.status(504).json({ error: "Worker timeout" });
    }
  },
);

router.post(
  "/:id/rag/chat",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const { chat_id, message } = req.body;
    if (!chat_id || !message) {
      return res.status(400).json({ error: "chat_id and message required" });
    }
    try {
      const response = await fetchWithTimeout(
        `${config.aiWorkerUrl}/rag/chat`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id,
            message,
            user_id: req.user.id,
          }),
        },
        60000,
      );
      if (!response.ok) return res.status(502).json({ error: "Worker error" });
      return res.json(await response.json());
    } catch (err) {
      return res.status(504).json({ error: "Worker timeout" });
    }
  },
);

// PDF upload proxy: parse multipart in-memory, forward as a fresh
// multipart request to the worker. Patient access is enforced by the
// requirePatientAccess middleware before we ever touch the file.
router.post(
  "/:id/rag/upload-pdf",
  authMiddleware,
  requirePatientAccess,
  upload.single("file"),
  async (req, res) => {
    const patientId = req.params.id;
    const chatId = req.body.chat_id;
    if (!chatId) {
      return res.status(400).json({ error: "chat_id is required" });
    }
    if (!req.file) {
      return res.status(400).json({ error: "PDF file is required" });
    }
    if (req.file.mimetype !== "application/pdf") {
      return res.status(400).json({ error: "Only application/pdf is accepted" });
    }

    const formData = new FormData();
    formData.append("chat_id", chatId);
    formData.append("patient_id", patientId);
    formData.append(
      "file",
      new Blob([req.file.buffer], { type: req.file.mimetype }),
      req.file.originalname,
    );

    try {
      const response = await fetchWithTimeout(
        `${config.aiWorkerUrl}/rag/upload-pdf`,
        { method: "POST", body: formData },
        120000, // PDF embedding can be slow on cold-start HF endpoints
      );
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        return res
          .status(502)
          .json({ error: "Worker error", detail: text.slice(0, 200) });
      }
      return res.json(await response.json());
    } catch (err) {
      return res.status(504).json({ error: "Worker timeout" });
    }
  },
);

// =====================================================================
// Customer Support Messages
// =====================================================================

// Submit a new support message
router.post(
  "/:id/support",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;
    const { subject, message } = req.body || {};

    if (!subject || !subject.trim()) {
      return res.status(400).json({ error: "Subject is required" });
    }
    if (!message || !message.trim()) {
      return res.status(400).json({ error: "Message is required" });
    }
    if (subject.length > 200) {
      return res.status(400).json({ error: "Subject must be under 200 characters" });
    }
    if (message.length > 5000) {
      return res.status(400).json({ error: "Message must be under 5000 characters" });
    }

    const result = await withUser(req.user, async (client) => {
      const row = await client.query(
        `INSERT INTO support_messages (patient_id, user_id, subject, message)
         VALUES ($1, $2, $3, $4)
         RETURNING id, patient_id, user_id, subject, message, status, created_at`,
        [patientId, req.user.id, subject.trim(), message.trim()],
      );
      return row.rows[0];
    });

    return res.status(201).json({ ticket: result });
  },
);

// Get patient's own support messages
router.get(
  "/:id/support",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;
    const limit = limitParam(req, 50);
    const result = await withUser(req.user, async (client) =>
      client.query(
        `SELECT id, subject, message, status, admin_reply, replied_at, created_at
           FROM support_messages
          WHERE patient_id = $1
          ORDER BY created_at DESC
          LIMIT $2`,
        [patientId, limit],
      ),
    );
    return res.json({ items: result.rows });
  },
);

module.exports = router;
