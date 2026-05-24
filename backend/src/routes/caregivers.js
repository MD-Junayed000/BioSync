/**
 * Caregiver invite flow.
 *
 *   POST /caregivers/invite
 *     Caller: patient (must own the patient_id) or admin.
 *     Effect: create a pending invite, email a one-time accept link.
 *
 *   POST /caregivers/accept
 *     Public (token-only). The body holds the token, plus a password if
 *     the email is not already registered. On success we either:
 *       - link the existing 'caregiver' user to this patient, or
 *       - create a new caregiver user (role='caregiver') with the supplied
 *         password and link them.
 *     Returns a JWT so the caregiver can log straight in.
 *
 *   GET /caregivers/mine
 *     Caller: patient. Lists all caregivers currently assigned to them
 *     plus pending/expired invites.
 *
 *   DELETE /caregivers/:userId
 *     Caller: patient. Removes the patient_access grant.
 *
 *   GET /caregivers/admin/mappings    [admin only]
 *     Lists every patient ↔ caregiver mapping in the org.
 */

const express = require("express");
const crypto = require("crypto");
const {
  authMiddleware,
  requireRole,
  hashPassword,
  validateEmail,
  validatePassword,
  signToken,
  auditLog,
} = require("../auth");
const { withService, ensureNotifPrefs } = require("../db");
const config = require("../config");
const email = require("../lib/email");

const router = express.Router();

const sha256 = (s) =>
  crypto.createHash("sha256").update(String(s)).digest("hex");

// ---- Patient or admin: invite a caregiver --------------------------------
router.post("/invite", authMiddleware, async (req, res) => {
  const inviteEmail = (req.body.email || "").trim().toLowerCase();
  const displayName = (req.body.displayName || "").trim() || null;
  const requestedPatientId = req.body.patient_id || null;

  const emailErr = validateEmail(inviteEmail);
  if (emailErr) return res.status(400).json({ error: emailErr });

  // Decide which patient this invite targets.
  // - Patients can only invite for themselves.
  // - Admins must specify a patient_id.
  let patientId = null;
  if (req.user.role === "patient") {
    if (!req.user.patientId) {
      return res.status(400).json({ error: "Patient profile missing" });
    }
    patientId = req.user.patientId;
  } else if (req.user.role === "admin") {
    if (!requestedPatientId) {
      return res.status(400).json({ error: "patient_id required for admin invites" });
    }
    patientId = requestedPatientId;
  } else {
    return res.status(403).json({ error: "Only the patient or an admin can invite a caregiver" });
  }

  // Generate a 32-byte URL-safe token. Only the hash is stored.
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = sha256(rawToken);

  const invite = await withService(async (client) => {
    // Patient name for the email.
    const p = await client.query(
      "SELECT display_name FROM patients WHERE id = $1",
      [patientId],
    );
    const patientName = p.rows[0]?.display_name || "patient";

    // Inviter name.
    const inviterRow = await client.query(
      "SELECT email FROM users WHERE id = $1",
      [req.user.id],
    );
    const inviterName = inviterRow.rows[0]?.email || "Someone";

    const result = await client.query(
      `INSERT INTO caregiver_invites
         (patient_id, invited_by_user_id, email, token_hash, display_name)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, expires_at`,
      [patientId, req.user.id, inviteEmail, tokenHash, displayName],
    );
    return {
      id: result.rows[0].id,
      expiresAt: result.rows[0].expires_at,
      patientName,
      inviterName,
    };
  });

  const acceptUrl = `${config.appBaseUrl}/caregiver/accept?token=${rawToken}`;
  const tpl = email.templates.caregiverInvite({
    patientName: invite.patientName,
    inviterName: invite.inviterName,
    acceptUrl,
    expiresAt: new Date(invite.expiresAt).toISOString(),
  });
  const inviteEmailResult = await email.send({ to: inviteEmail, ...tpl });
  if (inviteEmailResult.error) {
    console.warn("[caregivers/invite] invite email failed:", inviteEmailResult.error);
  }

  auditLog({
    userId: req.user.id,
    patientId,
    action: "caregiver.invited",
    metadata: { email: inviteEmail, inviteId: invite.id },
    req,
  });

  return res.status(201).json({
    ok: true,
    inviteId: invite.id,
    expiresAt: invite.expiresAt,
    // For dev/stub-email mode: return the accept URL so the inviter can copy it.
    acceptUrl: email.stubMode ? acceptUrl : undefined,
  });
});

// ---- Public: accept an invite (token-only) -------------------------------
router.post("/accept", async (req, res) => {
  const { token, password, displayName } = req.body || {};
  if (!token) return res.status(400).json({ error: "token required" });
  const tokenHash = sha256(token);

  try {
    const result = await withService(async (client) => {
      const inv = await client.query(
        `SELECT * FROM caregiver_invites
          WHERE token_hash = $1 AND status = 'pending'
            AND expires_at > now()
          LIMIT 1`,
        [tokenHash],
      );
      const invite = inv.rows[0];
      if (!invite) {
        const err = new Error("INVITE_INVALID");
        err.code = "INVITE_INVALID";
        throw err;
      }

      // Find or create the caregiver user.
      let user;
      let isNewUser = false;
      const existing = await client.query(
        "SELECT id, email, role, org_id, patient_id FROM users WHERE email = $1",
        [invite.email],
      );
      if (existing.rowCount > 0) {
        user = existing.rows[0];
        // Already-registered users keep their existing role.
      } else {
        const pwErr = validatePassword(password);
        if (pwErr) {
          const err = new Error(pwErr);
          err.code = "PASSWORD_INVALID";
          throw err;
        }
        // Resolve org from the patient.
        const orgRes = await client.query(
          "SELECT org_id FROM patients WHERE id = $1",
          [invite.patient_id],
        );
        const orgId = orgRes.rows[0]?.org_id;
        const hash = await hashPassword(password);
        const created = await client.query(
          `INSERT INTO users (email, password_hash, role, org_id)
             VALUES ($1, $2, 'caregiver', $3)
             RETURNING id, email, role, org_id, patient_id`,
          [invite.email, hash, orgId],
        );
        user = created.rows[0];
        isNewUser = true;
        // Create default notification preferences for the new caregiver.
        await client.query(
          `INSERT INTO notification_prefs (user_id)
           VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
          [user.id],
        );
      }

      // Link via patient_access (idempotent).
      await client.query(
        `INSERT INTO patient_access (user_id, patient_id, access_level)
           VALUES ($1, $2, 'caregiver')
           ON CONFLICT (user_id, patient_id)
           DO UPDATE SET access_level = EXCLUDED.access_level`,
        [user.id, invite.patient_id],
      );

      // Burn the invite.
      await client.query(
        `UPDATE caregiver_invites
            SET status = 'accepted', accepted_at = now(), accepted_user_id = $1
          WHERE id = $2`,
        [user.id, invite.id],
      );

      return { user, isNewUser };
    });

    auditLog({
      userId: result.user.id,
      action: "caregiver.invite_accepted",
      req,
    });

    // Send welcome email to newly created caregiver accounts.
    if (result.isNewUser) {
      try {
        const tpl = email.templates.welcome({
          name: result.user.email.split("@")[0],
          role: result.user.role,
          loginUrl: `${config.appBaseUrl}/login`,
        });
        const emailResult = await email.send({ to: result.user.email, ...tpl });
        if (emailResult.error) {
          console.warn("[caregivers/accept] welcome email failed:", emailResult.error);
        }
      } catch (emailErr) {
        console.warn("[caregivers/accept] welcome email error:", emailErr.message);
      }
    }

    return res.json({
      token: signToken(result.user),
      user: {
        id: result.user.id,
        email: result.user.email,
        role: result.user.role,
        orgId: result.user.org_id || null,
        patientId: result.user.patient_id || null,
      },
    });
  } catch (err) {
    if (err.code === "INVITE_INVALID") {
      return res.status(410).json({ error: "Invite invalid, expired, or already used" });
    }
    if (err.code === "PASSWORD_INVALID") {
      return res.status(400).json({ error: err.message });
    }
    console.error("caregiver accept error:", err);
    return res.status(500).json({ error: "Could not accept invite" });
  }
});

// ---- Patient: list my caregivers + invites -------------------------------
router.get(
  "/mine",
  authMiddleware,
  requireRole(["patient", "admin"]),
  async (req, res) => {
    const patientId =
      req.user.role === "admin" ? req.query.patient_id : req.user.patientId;
    if (!patientId) return res.json({ caregivers: [], invites: [] });

    const data = await withService(async (client) => {
      const linked = await client.query(
        `SELECT u.id AS user_id, u.email, u.created_at AS linked_at
           FROM patient_access pa
           JOIN users u ON u.id = pa.user_id
          WHERE pa.patient_id = $1 AND u.role = 'caregiver'
          ORDER BY u.email`,
        [patientId],
      );
      const invites = await client.query(
        `SELECT id, email, status, created_at, expires_at, accepted_at
           FROM caregiver_invites
          WHERE patient_id = $1
          ORDER BY created_at DESC LIMIT 30`,
        [patientId],
      );
      return { caregivers: linked.rows, invites: invites.rows };
    });

    return res.json(data);
  },
);

// ---- Patient: revoke a caregiver -----------------------------------------
router.delete(
  "/:userId",
  authMiddleware,
  requireRole(["patient", "admin"]),
  async (req, res) => {
    const patientId =
      req.user.role === "admin" ? req.body.patient_id : req.user.patientId;
    if (!patientId) return res.status(400).json({ error: "Missing patient" });

    await withService(async (client) => {
      await client.query(
        "DELETE FROM patient_access WHERE user_id = $1 AND patient_id = $2",
        [req.params.userId, patientId],
      );
    });
    auditLog({
      userId: req.user.id,
      patientId,
      action: "caregiver.revoked",
      metadata: { caregiverUserId: req.params.userId },
      req,
    });
    return res.json({ ok: true });
  },
);

// ---- Admin: see all patient ↔ caregiver mappings -------------------------
router.get(
  "/admin/mappings",
  authMiddleware,
  requireRole(["admin"]),
  async (_req, res) => {
    const rows = await withService(async (client) => {
      const r = await client.query(
        `SELECT p.id AS patient_id, p.display_name,
                u.id AS caregiver_user_id, u.email AS caregiver_email,
                pa.created_at AS linked_at
           FROM patients p
           JOIN patient_access pa ON pa.patient_id = p.id
           JOIN users u ON u.id = pa.user_id
          WHERE u.role = 'caregiver'
          ORDER BY p.display_name, u.email`,
      );
      return r.rows;
    });
    return res.json({ items: rows });
  },
);

module.exports = router;
