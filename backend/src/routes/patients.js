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

module.exports = router;
