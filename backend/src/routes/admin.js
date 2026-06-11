const express = require("express");
const {
  authMiddleware,
  requireRole,
  hashPassword,
  validatePassword,
  validateEmail,
  auditLog,
} = require("../auth");
const { withService, ensureNotifPrefs, getNotifPref } = require("../db");
const config = require("../config");
const { fetchWithTimeout } = require("../lib/http");
const cache = require("../lib/cache");
const emailService = require("../lib/email");

const router = express.Router();

// All admin endpoints require the 'admin' role (system owner).
router.use(authMiddleware, requireRole(["admin"]));

router.get("/metrics", async (_req, res) => {
  // Try cache first
  const cached = await cache.getAdminMetrics();
  if (cached) return res.json(cached);

  const result = await withService(async (client) => {
    const patients = await client.query("SELECT COUNT(*) FROM patients");
    const devices = await client.query("SELECT COUNT(*) FROM devices");
    const alerts = await client.query("SELECT COUNT(*) FROM alerts");
    const users = await client.query("SELECT COUNT(*) FROM users");

    return {
      patients: Number(patients.rows[0].count),
      devices: Number(devices.rows[0].count),
      alerts: Number(alerts.rows[0].count),
      users: Number(users.rows[0].count),
    };
  });

  await cache.cacheAdminMetrics(result);
  return res.json(result);
});

router.get("/users", async (_req, res) => {
  const result = await withService(async (client) => {
    const users = await client.query(
      `SELECT id, email, role, org_id, patient_id, created_at
         FROM users ORDER BY created_at DESC LIMIT 200`,
    );
    return users.rows;
  });
  return res.json({ items: result });
});

router.get("/patients", async (_req, res) => {
  const result = await withService(async (client) => {
    const rows = await client.query(
      `SELECT p.id, p.display_name, p.org_id, p.created_at,
              COUNT(d.id)::int AS device_count
         FROM patients p
         LEFT JOIN devices d ON d.patient_id = p.id
         GROUP BY p.id
         ORDER BY p.created_at DESC LIMIT 200`,
    );
    return rows.rows;
  });
  return res.json({ items: result });
});

// Admin-only: create privileged users (admin / doctor / caregiver).
router.post("/users", async (req, res) => {
  const { email, password, role, orgId, patientId, displayName } =
    req.body || {};

  const emailErr = validateEmail(email);
  if (emailErr) return res.status(400).json({ error: emailErr });
  const pwErr = validatePassword(password);
  if (pwErr) return res.status(400).json({ error: pwErr });

  // Caregivers must be invited by the patient — admins cannot mint them
  // directly. This keeps the patient in control of who sees their data.
  const allowed = new Set(["admin", "doctor", "patient"]);
  if (!allowed.has(role)) {
    return res
      .status(400)
      .json({ error: "Caregivers are added via patient invitation, not by admin." });
  }

  try {
    const created = await withService(async (client) => {
      let resolvedOrgId = orgId || null;
      if (!resolvedOrgId) {
        const orgRes = await client.query(
          "SELECT id FROM orgs ORDER BY name LIMIT 1",
        );
        resolvedOrgId =
          orgRes.rows[0]?.id ||
          (
            await client.query(
              "INSERT INTO orgs (name) VALUES ($1) RETURNING id",
              ["Default Org"],
            )
          ).rows[0].id;
      }

      let resolvedPatientId = patientId || null;
      if (role === "patient" && !resolvedPatientId) {
        const name =
          (typeof displayName === "string" && displayName.trim()) ||
          email.split("@")[0];
        const p = await client.query(
          "INSERT INTO patients (org_id, display_name) VALUES ($1, $2) RETURNING id",
          [resolvedOrgId, name],
        );
        resolvedPatientId = p.rows[0].id;
      }

      const hash = await hashPassword(password);
      const result = await client.query(
        `INSERT INTO users (email, password_hash, role, patient_id, org_id)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, role, org_id, patient_id, created_at`,
        [
          email.toLowerCase(),
          hash,
          role,
          resolvedPatientId,
          resolvedOrgId,
        ],
      );
      return result.rows[0];
    });

    auditLog({
      userId: req.user.id,
      action: "admin.user_created",
      metadata: { newUserId: created.id, role: created.role },
      req,
    });

    // Create default notification preferences for the new user.
    await ensureNotifPrefs(created.id);

    // Send welcome email if the user hasn't opted out.
    try {
      const canSend = await getNotifPref(created.id, "send_welcome");
      if (canSend) {
        const tpl = emailService.templates.welcome({
          name: (displayName || "").trim() || email.split("@")[0],
          role: created.role,
          loginUrl: `${config.appBaseUrl}/login`,
        });
        const emailResult = await emailService.send({ to: created.email, ...tpl });
        if (emailResult.error) {
          console.warn("[admin/users] welcome email failed:", emailResult.error);
        }
      }
    } catch (emailErr) {
      console.warn("[admin/users] welcome email error:", emailErr.message);
    }

    return res.status(201).json({ user: created });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "Email already registered" });
    }
    // eslint-disable-next-line no-console
    console.error("admin create user error:", err);
    return res.status(500).json({ error: "Failed to create user" });
  }
});

router.post("/access-grants", async (req, res) => {
  const { userId, patientId, accessLevel } = req.body || {};
  if (!userId || !patientId || !accessLevel) {
    return res
      .status(400)
      .json({ error: "userId, patientId, accessLevel required" });
  }
  await withService(async (client) => {
    await client.query(
      `INSERT INTO patient_access (user_id, patient_id, access_level)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, patient_id) DO UPDATE
         SET access_level = EXCLUDED.access_level`,
      [userId, patientId, accessLevel],
    );
  });
  auditLog({
    userId: req.user.id,
    patientId,
    action: "admin.access_granted",
    metadata: { grantee: userId, accessLevel },
    req,
  });
  return res.json({ ok: true });
});

router.get("/audit-logs", async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || "50", 10), 500);
  const result = await withService(async (client) => {
    const rows = await client.query(
      `SELECT id, user_id, patient_id, action, metadata, created_at
         FROM audit_logs ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
    return rows.rows;
  });
  return res.json({ items: result });
});

// --- Usage analytics (non-sensitive) ---
router.get("/usage", async (_req, res) => {
  const result = await withService(async (client) => {
    const logins = await client.query(
      `SELECT DATE(created_at) AS day, COUNT(*)::int AS count
         FROM audit_logs WHERE action = 'auth.login'
         GROUP BY day ORDER BY day DESC LIMIT 30`,
    );
    const registrations = await client.query(
      `SELECT DATE(created_at) AS day, COUNT(*)::int AS count
         FROM audit_logs WHERE action = 'auth.register'
         GROUP BY day ORDER BY day DESC LIMIT 30`,
    );
    const activeUsers = await client.query(
      `SELECT COUNT(DISTINCT user_id)::int AS count
         FROM audit_logs WHERE action = 'auth.login'
         AND created_at > now() - interval '24 hours'`,
    );
    const totalLogins = await client.query(
      `SELECT COUNT(*)::int AS count FROM audit_logs WHERE action = 'auth.login'`,
    );
    const failedLogins = await client.query(
      `SELECT COUNT(*)::int AS count FROM audit_logs WHERE action = 'auth.login_failed'`,
    );
    const roleBreakdown = await client.query(
      `SELECT role, COUNT(*)::int AS count FROM users GROUP BY role ORDER BY count DESC`,
    );

    return {
      loginsByDay: logins.rows,
      registrationsByDay: registrations.rows,
      activeUsersLast24h: activeUsers.rows[0].count,
      totalLogins: totalLogins.rows[0].count,
      failedLogins: failedLogins.rows[0].count,
      roleBreakdown: roleBreakdown.rows,
    };
  });
  return res.json(result);
});

// --- Database visualization ---
router.get("/db-status", async (_req, res) => {
  const result = await withService(async (client) => {
    const tables = await client.query(
      `SELECT
         relname AS table_name,
         n_live_tup::int AS row_count,
         pg_size_pretty(pg_total_relation_size(relid)) AS total_size
       FROM pg_stat_user_tables
       ORDER BY n_live_tup DESC`,
    );
    const dbSize = await client.query(
      `SELECT pg_size_pretty(pg_database_size(current_database())) AS size`,
    );
    const extensions = await client.query(
      `SELECT extname, extversion FROM pg_extension ORDER BY extname`,
    );

    return {
      database: {
        name: "health",
        size: dbSize.rows[0].size,
      },
      tables: tables.rows,
      extensions: extensions.rows,
    };
  });
  return res.json(result);
});

// --- AI Config (proxy to worker) ---
router.get("/ai-config", async (_req, res) => {
  try {
    const response = await fetchWithTimeout(
      `${config.aiWorkerUrl}/rag/config`,
      {},
      10000,
    );
    if (!response.ok) throw new Error("Worker error");
    const data = await response.json();
    return res.json(data);
  } catch (err) {
    return res.status(502).json({ error: "Failed to fetch AI config" });
  }
});

// Live AI provider status (which provider would actually answer a chat
// request right now). Useful when the patient sees "demo mode".
router.get("/ai-status", async (_req, res) => {
  try {
    const response = await fetchWithTimeout(
      `${config.aiWorkerUrl}/health`,
      {},
      5000,
    );
    if (!response.ok) throw new Error("Worker error");
    const data = await response.json();
    return res.json(data.ai || data);
  } catch (err) {
    return res.status(502).json({ error: "Worker unreachable" });
  }
});

// One-shot end-to-end test against the configured HF chat model. Returns
// the small reply so the admin UI can confirm the token works.
router.post("/ai-test", async (_req, res) => {
  try {
    const response = await fetchWithTimeout(
      `${config.aiWorkerUrl}/ai/test`,
      { method: "POST" },
      45000,
    );
    const data = await response.json().catch(() => ({}));
    return res.status(response.ok ? 200 : 502).json(data);
  } catch (err) {
    // AbortError => our own fetchWithTimeout fired (worker took too long).
    // Anything else => the worker process is unreachable (down / wrong URL).
    const aborted = err.name === "AbortError";
    return res.status(504).json({
      ok: false,
      stage: aborted ? "worker_timeout" : "worker_unreachable",
      error: aborted
        ? "The AI worker did not respond within 45s. The HF router is likely slow "
          + "or unreachable from the worker — check worker logs and outbound access "
          + "to router.huggingface.co."
        : `Could not reach the AI worker at ${config.aiWorkerUrl}: ${err.message}`,
    });
  }
});

router.post("/ai-config", async (req, res) => {
  try {
    const response = await fetchWithTimeout(
      `${config.aiWorkerUrl}/rag/config`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body),
      },
      10000,
    );
    if (!response.ok) throw new Error("Worker error");
    const data = await response.json();
    auditLog({
      userId: req.user.id,
      action: "admin.ai_config_updated",
      metadata: { keys: Object.keys(req.body) },
      req,
    });
    return res.json(data);
  } catch (err) {
    return res.status(502).json({ error: "Failed to update AI config" });
  }
});

// --- Doctor Assignment ---

router.get("/doctor-assignments", async (_req, res) => {
  const result = await withService(async (client) => {
    const rows = await client.query(
      `SELECT pa.user_id AS doctor_id, u.email AS doctor_email,
              pa.patient_id, p.display_name AS patient_name,
              pa.created_at AS assigned_at
         FROM patient_access pa
         JOIN users u ON u.id = pa.user_id
         JOIN patients p ON p.id = pa.patient_id
        WHERE u.role = 'doctor'
        ORDER BY u.email, p.display_name`,
    );
    return rows.rows;
  });
  return res.json({ items: result });
});

router.post("/assign-doctor", async (req, res) => {
  const { doctorEmail, patientId } = req.body || {};
  if (!doctorEmail || !patientId) {
    return res.status(400).json({ error: "doctorEmail and patientId required" });
  }

  try {
    await withService(async (client) => {
      // Find doctor by email
      const doctorRes = await client.query(
        "SELECT id, role FROM users WHERE email = $1",
        [doctorEmail.toLowerCase()],
      );
      if (doctorRes.rowCount === 0) {
        const err = new Error("Doctor not found. Create the user first in User Mgmt.");
        err.code = "NOT_FOUND";
        throw err;
      }
      const doctor = doctorRes.rows[0];
      if (doctor.role !== "doctor") {
        const err = new Error(`User ${doctorEmail} has role '${doctor.role}', not 'doctor'.`);
        err.code = "WRONG_ROLE";
        throw err;
      }

      // Verify patient exists
      const patientRes = await client.query(
        "SELECT id FROM patients WHERE id = $1",
        [patientId],
      );
      if (patientRes.rowCount === 0) {
        const err = new Error("Patient not found.");
        err.code = "NOT_FOUND";
        throw err;
      }

      // Create or update patient_access
      await client.query(
        `INSERT INTO patient_access (user_id, patient_id, access_level)
         VALUES ($1, $2, 'doctor')
         ON CONFLICT (user_id, patient_id) DO UPDATE
           SET access_level = 'doctor'`,
        [doctor.id, patientId],
      );
    });

    auditLog({
      userId: req.user.id,
      patientId,
      action: "admin.doctor_assigned",
      metadata: { doctorEmail },
      req,
    });
    return res.json({ ok: true });
  } catch (err) {
    if (err.code === "NOT_FOUND" || err.code === "WRONG_ROLE") {
      return res.status(400).json({ error: err.message });
    }
    console.error("assign-doctor error:", err);
    return res.status(500).json({ error: "Failed to assign doctor" });
  }
});

router.post("/remove-doctor-assignment", async (req, res) => {
  const { doctorId, patientId } = req.body || {};
  if (!doctorId || !patientId) {
    return res.status(400).json({ error: "doctorId and patientId required" });
  }

  await withService(async (client) => {
    await client.query(
      "DELETE FROM patient_access WHERE user_id = $1 AND patient_id = $2",
      [doctorId, patientId],
    );
  });

  auditLog({
    userId: req.user.id,
    patientId,
    action: "admin.doctor_removed",
    metadata: { doctorId },
    req,
  });
  return res.json({ ok: true });
});

// =====================================================================
// Customer Support Messages (Admin view)
// =====================================================================

// Get all support messages (admin sees all patients' messages)
router.get("/support-messages", async (req, res) => {
  const statusFilter = req.query.status || null;
  const limit = Math.min(parseInt(req.query.limit || "100", 10), 500);

  const result = await withService(async (client) => {
    let query = `
      SELECT sm.id, sm.patient_id, sm.user_id, sm.subject, sm.message,
             sm.status, sm.admin_reply, sm.replied_at, sm.created_at,
             p.display_name AS patient_name, u.email AS patient_email
        FROM support_messages sm
        JOIN patients p ON p.id = sm.patient_id
        LEFT JOIN users u ON u.id = sm.user_id
    `;
    const params = [];
    if (statusFilter) {
      params.push(statusFilter);
      query += ` WHERE sm.status = $${params.length}`;
    }
    params.push(limit);
    query += ` ORDER BY sm.created_at DESC LIMIT $${params.length}`;

    const rows = await client.query(query, params);
    return rows.rows;
  });

  return res.json({ items: result });
});

// Update support message status / reply
router.post("/support-messages/:messageId/reply", async (req, res) => {
  const { messageId } = req.params;
  const { status, adminReply } = req.body || {};

  if (!status && !adminReply) {
    return res.status(400).json({ error: "Provide status or adminReply" });
  }

  const validStatuses = ["open", "in_progress", "resolved", "closed"];
  if (status && !validStatuses.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${validStatuses.join(", ")}` });
  }

  const result = await withService(async (client) => {
    const updates = [];
    const params = [];

    if (status) {
      params.push(status);
      updates.push(`status = $${params.length}`);
    }
    if (adminReply) {
      params.push(adminReply.trim());
      updates.push(`admin_reply = $${params.length}`);
      updates.push(`replied_at = now()`);
    }

    params.push(messageId);
    const row = await client.query(
      `UPDATE support_messages SET ${updates.join(", ")}
       WHERE id = $${params.length}
       RETURNING id, patient_id, subject, status, admin_reply, replied_at`,
      params,
    );

    if (row.rowCount === 0) {
      return null;
    }
    return row.rows[0];
  });

  if (!result) {
    return res.status(404).json({ error: "Support message not found" });
  }

  auditLog({
    userId: req.user.id,
    patientId: result.patient_id,
    action: "admin.support_reply",
    metadata: { messageId, status: result.status },
    req,
  });

  return res.json({ ticket: result });
});

module.exports = router;
