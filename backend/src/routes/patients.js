const express = require("express");
const { authMiddleware, requirePatientAccess } = require("../auth");
const { withUser } = require("../db");
const config = require("../config");

const router = express.Router();

const limitParam = (req, fallback) => {
  const value = parseInt(req.query.limit || "", 10);
  return Number.isFinite(value) ? Math.min(value, 200) : fallback;
};

router.get(
  "/:id/detail",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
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
    const result = await withUser(req.user, async (client) =>
      client.query(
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

    const response = await fetch(`${config.aiWorkerUrl}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patient_id: patientId,
        message,
        session_id: sessionId,
      }),
    });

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
// RAG Chat Routes (isolated per chat session, PDF knowledge)
// =====================================================================

router.post(
  "/:id/rag/new-chat",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const patientId = req.params.id;
    const title = req.body.title || "New Chat";
    const response = await fetch(`${config.aiWorkerUrl}/rag/new-chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patient_id: patientId,
        user_id: req.user.id,
        title,
      }),
    });
    if (!response.ok) return res.status(502).json({ error: "Worker error" });
    return res.json(await response.json());
  },
);

router.get(
  "/:id/rag/chats",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const response = await fetch(
      `${config.aiWorkerUrl}/rag/chats/${req.user.id}`,
    );
    if (!response.ok) return res.status(502).json({ error: "Worker error" });
    return res.json(await response.json());
  },
);

router.get(
  "/:id/rag/messages/:chatId",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    const response = await fetch(
      `${config.aiWorkerUrl}/rag/messages/${req.params.chatId}`,
    );
    if (!response.ok) return res.status(502).json({ error: "Worker error" });
    return res.json(await response.json());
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
    const response = await fetch(`${config.aiWorkerUrl}/rag/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id,
        message,
        user_id: req.user.id,
      }),
    });
    if (!response.ok) return res.status(502).json({ error: "Worker error" });
    return res.json(await response.json());
  },
);

router.post(
  "/:id/rag/upload-pdf",
  authMiddleware,
  requirePatientAccess,
  async (req, res) => {
    // Forward the raw body to worker (multipart)
    // For simplicity, re-construct the request
    const { chat_id } = req.body;
    if (!chat_id) {
      return res.status(400).json({ error: "chat_id required in body" });
    }
    // Note: For file uploads, the frontend should call the worker directly
    // or we use a streaming proxy. For now, return the worker URL for direct upload.
    return res.json({
      upload_url: `${config.aiWorkerUrl}/rag/upload-pdf`,
      note: "POST multipart/form-data with fields: chat_id, patient_id, file",
    });
  },
);

module.exports = router;
