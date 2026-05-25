/**
 * Customer Support routes.
 *
 * Patient:
 *   POST /support          — create a new ticket
 *   GET  /support          — list own tickets
 *
 * Admin:
 *   GET  /support/all      — list ALL tickets (grouped by patient)
 *   POST /support/:id/reply — reply to a ticket and update status
 */

const express = require("express");
const { authMiddleware, requireRole } = require("../auth");
const { query, withService } = require("../db");

const router = express.Router();

// All support routes require authentication.
router.use(authMiddleware);

// ---- Patient: create a ticket ---------------------------------------------
router.post("/", requireRole(["patient"]), async (req, res) => {
  const { subject, message } = req.body || {};
  if (!subject || !message) {
    return res.status(400).json({ error: "subject and message are required" });
  }
  if (subject.length > 200) {
    return res.status(400).json({ error: "subject must be under 200 chars" });
  }
  if (message.length > 5000) {
    return res.status(400).json({ error: "message must be under 5000 chars" });
  }

  const result = await withService(async (client) => {
    const row = await client.query(
      `INSERT INTO support_tickets (user_id, patient_id, subject, message)
       VALUES ($1, $2, $3, $4)
       RETURNING id, subject, message, status, created_at`,
      [req.user.id, req.user.patientId || null, subject.trim(), message.trim()],
    );
    return row.rows[0];
  });

  return res.status(201).json({ ticket: result });
});

// ---- Patient: list own tickets --------------------------------------------
router.get("/", requireRole(["patient"]), async (req, res) => {
  const result = await query(
    `SELECT id, subject, message, status, admin_reply, replied_at, created_at, updated_at
       FROM support_tickets
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT 50`,
    [req.user.id],
  );
  return res.json({ items: result.rows });
});

// ---- Admin: list ALL tickets grouped by patient ---------------------------
router.get("/all", requireRole(["admin"]), async (req, res) => {
  const result = await withService(async (client) => {
    const rows = await client.query(
      `SELECT
         t.id,
         t.subject,
         t.message,
         t.status,
         t.admin_reply,
         t.replied_at,
         t.created_at,
         t.updated_at,
         u.email AS patient_email,
         p.display_name AS patient_name,
         t.patient_id
       FROM support_tickets t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN patients p ON p.id = t.patient_id
       ORDER BY
         CASE t.status
           WHEN 'open' THEN 0
           WHEN 'in_progress' THEN 1
           WHEN 'resolved' THEN 2
           WHEN 'closed' THEN 3
         END,
         t.created_at DESC
       LIMIT 200`,
    );
    return rows.rows;
  });
  return res.json({ items: result });
});

// ---- Admin: reply to a ticket ---------------------------------------------
router.post("/:id/reply", requireRole(["admin"]), async (req, res) => {
  const { reply, status } = req.body || {};
  if (!reply) {
    return res.status(400).json({ error: "reply is required" });
  }
  const validStatuses = ["open", "in_progress", "resolved", "closed"];
  const newStatus = validStatuses.includes(status) ? status : "resolved";

  const result = await withService(async (client) => {
    const row = await client.query(
      `UPDATE support_tickets
          SET admin_reply = $1,
              replied_at = now(),
              replied_by = $2,
              status = $3,
              updated_at = now()
        WHERE id = $4
        RETURNING id, subject, status, admin_reply, replied_at`,
      [reply.trim(), req.user.id, newStatus, req.params.id],
    );
    if (row.rowCount === 0) {
      return null;
    }
    return row.rows[0];
  });

  if (!result) {
    return res.status(404).json({ error: "Ticket not found" });
  }
  return res.json({ ticket: result });
});

module.exports = router;
