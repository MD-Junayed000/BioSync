const express = require("express");
const { query, withService, ensureNotifPrefs, getNotifPref } = require("../db");
const {
  signToken,
  hashPassword,
  comparePassword,
  validatePassword,
  validateEmail,
  authMiddleware,
  auditLog,
} = require("../auth");
const config = require("../config");
const emailService = require("../lib/email");

const router = express.Router();

const toClientUser = (u) => ({
  id: u.id,
  email: u.email,
  role: u.role,
  orgId: u.org_id || null,
  patientId: u.patient_id || null,
});

// Public registration: ALWAYS creates a patient. Privileged roles must be
// created by an admin via /admin/users to prevent privilege escalation.
router.post("/register", async (req, res) => {
  const { email, password, displayName } = req.body || {};

  const emailErr = validateEmail(email);
  if (emailErr) return res.status(400).json({ error: emailErr });
  const pwErr = validatePassword(password);
  if (pwErr) return res.status(400).json({ error: pwErr });

  try {
    const user = await withService(async (client) => {
      // Reject duplicate email up-front for clearer errors.
      const existing = await client.query(
        "SELECT 1 FROM users WHERE email = $1",
        [email.toLowerCase()],
      );
      if (existing.rowCount > 0) {
        const err = new Error("EMAIL_TAKEN");
        err.code = "EMAIL_TAKEN";
        throw err;
      }

      // Pick or create the default org.
      let orgRes = await client.query(
        "SELECT id FROM orgs ORDER BY name LIMIT 1",
      );
      let orgId = orgRes.rows[0]?.id;
      if (!orgId) {
        const created = await client.query(
          "INSERT INTO orgs (name) VALUES ($1) RETURNING id",
          ["Default Org"],
        );
        orgId = created.rows[0].id;
      }

      const name =
        (typeof displayName === "string" && displayName.trim()) ||
        email.split("@")[0];

      const patient = await client.query(
        "INSERT INTO patients (org_id, display_name) VALUES ($1, $2) RETURNING id",
        [orgId, name],
      );
      const patientId = patient.rows[0].id;

      const passwordHash = await hashPassword(password);
      const result = await client.query(
        `INSERT INTO users (email, password_hash, role, patient_id, org_id)
         VALUES ($1, $2, 'patient', $3, $4)
         RETURNING id, email, role, patient_id, org_id`,
        [email.toLowerCase(), passwordHash, patientId, orgId],
      );
      // Create default notification preferences for the new user.
      await client.query(
        `INSERT INTO notification_prefs (user_id)
         VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
        [result.rows[0].id],
      );
      return result.rows[0];
    });

    const token = signToken(user);
    auditLog({
      userId: user.id,
      action: "auth.register",
      metadata: { role: user.role },
      req,
    });

    // Send welcome email if the user hasn't opted out.
    try {
      const canSend = await getNotifPref(user.id, "send_welcome");
      if (canSend) {
        const tpl = emailService.templates.welcome({
          name: user.email.split("@")[0],
          role: user.role,
          loginUrl: `${config.appBaseUrl}/login`,
        });
        const emailResult = await emailService.send({ to: user.email, ...tpl });
        if (emailResult.error) {
          console.warn("[register] welcome email failed:", emailResult.error);
        }
      }
    } catch (emailErr) {
      console.warn("[register] welcome email error:", emailErr.message);
    }

    return res.status(201).json({ token, user: toClientUser(user) });
  } catch (err) {
    if (err.code === "EMAIL_TAKEN") {
      return res.status(409).json({ error: "Email already registered" });
    }
    // eslint-disable-next-line no-console
    console.error("register error:", err);
    return res.status(400).json({ error: "Registration failed" });
  }
});

router.post("/login", async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: "Missing credentials" });
  }

  const result = await query("SELECT * FROM users WHERE email = $1", [
    String(email).toLowerCase(),
  ]);
  const user = result.rows[0];

  // Constant-ish-time response: always run bcrypt to avoid user enumeration.
  const dummyHash =
    "$2a$10$CwTycUXWue0Thq9StjUM0uJ8m1aFkTjK7p9q8QbFv6V1A7kK6r.qe";
  const ok = user
    ? await comparePassword(password, user.password_hash)
    : await comparePassword(password, dummyHash);

  if (!user || !ok) {
    auditLog({
      userId: user?.id,
      action: "auth.login_failed",
      metadata: { email: String(email).toLowerCase() },
      req,
    });
    return res.status(401).json({ error: "Invalid credentials" });
  }

  auditLog({ userId: user.id, action: "auth.login", req });

  // Fire-and-forget login alert — does not block the response.
  // getNotifPref defaults to true when no prefs row exists (pre-existing accounts).
  getNotifPref(user.id, "send_login_alert")
    .then((canSend) => {
      if (!canSend) return;
      return emailService.send({
        to: user.email,
        ...emailService.templates.loginAlert({
          name: user.email.split("@")[0],
          ip: req.ip,
          ua: req.headers["user-agent"] || "",
          when: new Date().toISOString(),
        }),
      });
    })
    .then((result) => {
      if (result?.error) {
        console.warn("[login] alert email failed:", result.error);
      }
    })
    .catch((err) => console.warn("[login] alert email error:", err.message));

  return res.json({ token: signToken(user), user: toClientUser(user) });
});

router.get("/me", authMiddleware, async (req, res) => {
  // Refresh user from DB so the client always sees the canonical record
  // (e.g., role/email changes since the token was issued).
  const result = await query(
    "SELECT id, email, role, patient_id, org_id FROM users WHERE id = $1",
    [req.user.id],
  );
  if (result.rowCount === 0) {
    return res.status(401).json({ error: "User no longer exists" });
  }
  return res.json({ user: toClientUser(result.rows[0]) });
});

router.post("/logout", authMiddleware, (req, res) => {
  // Stateless JWT: client discards the token. We log the event for audit.
  auditLog({ userId: req.user.id, action: "auth.logout", req });
  return res.json({ ok: true });
});

module.exports = router;
