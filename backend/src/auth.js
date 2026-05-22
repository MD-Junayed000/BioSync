const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { query, withService } = require("./db");
const config = require("./config");

const ADMIN_ROLES = new Set(["admin"]); // 'admin' acts as system owner

const signToken = (user) => {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      orgId: user.org_id || null,
      patientId: user.patient_id || null,
    },
    config.jwtSecret,
    {
      expiresIn: config.jwtTtl,
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
    },
  );
};

const hashPassword = async (password) => bcrypt.hash(password, 12);
const comparePassword = async (password, hash) =>
  bcrypt.compare(password, hash);

// Industry-standard password policy: 12+ chars with at least 3 of 4 classes.
const validatePassword = (password) => {
  if (typeof password !== "string" || password.length < 12) {
    return "Password must be at least 12 characters.";
  }
  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;
  if (classes < 3) {
    return "Password must contain at least 3 of: lowercase, uppercase, digit, symbol.";
  }
  return null;
};

const validateEmail = (email) => {
  if (typeof email !== "string") return "Email is required.";
  // Conservative RFC-5321-ish check.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Invalid email.";
  if (email.length > 254) return "Email too long.";
  return null;
};

const authMiddleware = (req, res, next) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "Missing token" });
  }

  try {
    const decoded = jwt.verify(token, config.jwtSecret, {
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
    });
    req.user = {
      id: decoded.sub,
      email: decoded.email,
      role: decoded.role,
      orgId: decoded.orgId || null,
      patientId: decoded.patientId || null,
    };
    return next();
  } catch (err) {
    return res.status(401).json({ error: "Invalid token" });
  }
};

const requireRole = (roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ error: "Forbidden" });
  }
  return next();
};

const getPatientId = (req) => {
  return (
    req.params.id ||
    req.params.patientId ||
    req.body.patient_id ||
    req.query.patient_id ||
    null
  );
};

const requirePatientAccess = async (req, res, next) => {
  const patientId = getPatientId(req);
  if (!patientId) {
    return res.status(400).json({ error: "Missing patient id" });
  }

  const user = req.user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  // Admin acts as system owner: full access to all patients in the system.
  if (ADMIN_ROLES.has(user.role)) {
    return next();
  }

  if (user.role === "patient") {
    if (user.patientId !== patientId) {
      return res.status(403).json({ error: "Forbidden" });
    }
    return next();
  }

  const access = await query(
    "SELECT 1 FROM patient_access WHERE user_id = $1 AND patient_id = $2",
    [user.id, patientId],
  );

  if (access.rowCount === 0) {
    return res.status(403).json({ error: "Forbidden" });
  }

  return next();
};

// Best-effort audit log. Never throws into the request path.
const auditLog = async ({ userId, patientId, action, metadata, req }) => {
  try {
    await withService(async (client) => {
      const meta = {
        ...(metadata || {}),
        ip: req?.ip,
        ua: req?.headers?.["user-agent"],
      };
      await client.query(
        "INSERT INTO audit_logs (user_id, patient_id, action, metadata) VALUES ($1, $2, $3, $4)",
        [userId || null, patientId || null, action, meta],
      );
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("audit log failed:", err.message);
  }
};

module.exports = {
  signToken,
  hashPassword,
  comparePassword,
  validatePassword,
  validateEmail,
  authMiddleware,
  requireRole,
  requirePatientAccess,
  auditLog,
  ADMIN_ROLES,
};
