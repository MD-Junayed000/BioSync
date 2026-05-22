const express = require("express");
const {
  authMiddleware,
  requireRole,
  hashPassword,
  validatePassword,
  validateEmail,
  auditLog,
} = require("../auth");
const { withService } = require("../db");

const router = express.Router();

// All admin endpoints require the 'admin' role (system owner).
router.use(authMiddleware, requireRole(["admin"]));

router.get("/metrics", async (_req, res) => {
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

  const allowed = new Set(["admin", "doctor", "caregiver", "patient"]);
  if (!allowed.has(role)) {
    return res.status(400).json({ error: "Invalid role" });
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

module.exports = router;
