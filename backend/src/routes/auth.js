const express = require("express");
const { withService } = require("../db");
const {
  signToken,
  hashPassword,
  comparePassword,
  authMiddleware,
} = require("../auth");

const router = express.Router();

router.post("/register", async (req, res) => {
  const { email, password, role, patientId, orgId, displayName } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const desiredRole = role || "patient";
  const allowedRoles = ["admin", "doctor", "caregiver", "patient"];
  if (!allowedRoles.includes(desiredRole)) {
    return res.status(400).json({ error: "Invalid role" });
  }

  if (!orgId && desiredRole !== "patient") {
    return res.status(400).json({ error: "Missing org id" });
  }

  try {
    const user = await withService(async (client) => {
      let resolvedOrgId = orgId || null;

      if (!resolvedOrgId) {
        const orgResult = await client.query(
          "SELECT id FROM orgs ORDER BY name LIMIT 1",
        );
        if (orgResult.rows.length > 0) {
          resolvedOrgId = orgResult.rows[0].id;
        } else {
          const created = await client.query(
            "INSERT INTO orgs (name) VALUES ($1) RETURNING id",
            ["Demo Org"],
          );
          resolvedOrgId = created.rows[0].id;
        }
      }

      let resolvedPatientId = patientId || null;
      if (desiredRole === "patient" && !resolvedPatientId) {
        const name = displayName || email.split("@")[0];
        const patient = await client.query(
          "INSERT INTO patients (org_id, display_name) VALUES ($1, $2) RETURNING id",
          [resolvedOrgId, name],
        );
        resolvedPatientId = patient.rows[0].id;
      }

      const passwordHash = await hashPassword(password);

      const result = await client.query(
        "INSERT INTO users (email, password_hash, role, patient_id, org_id) VALUES ($1, $2, $3, $4, $5) RETURNING id, email, role, patient_id, org_id",
        [email, passwordHash, desiredRole, resolvedPatientId, resolvedOrgId],
      );

      return result.rows[0];
    });

    return res.json({ user, token: signToken(user) });
  } catch (err) {
    return res.status(400).json({ error: "Registration failed" });
  }
});

router.post("/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Missing credentials" });
  }

  const result = await query("SELECT * FROM users WHERE email = $1", [email]);
  const user = result.rows[0];
  if (!user) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const ok = await comparePassword(password, user.password_hash);
  if (!ok) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  return res.json({ token: signToken(user) });
});

router.get("/me", authMiddleware, (req, res) => {
  return res.json({ user: req.user });
});

module.exports = router;
