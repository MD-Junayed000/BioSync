const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { query } = require("./db");
const config = require("./config");

const signToken = (user) => {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      orgId: user.org_id,
      patientId: user.patient_id || null,
    },
    config.jwtSecret,
    { expiresIn: "8h" },
  );
};

const hashPassword = async (password) => bcrypt.hash(password, 10);
const comparePassword = async (password, hash) =>
  bcrypt.compare(password, hash);

const authMiddleware = (req, res, next) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "Missing token" });
  }

  try {
    req.user = jwt.verify(token, config.jwtSecret);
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

module.exports = {
  signToken,
  hashPassword,
  comparePassword,
  authMiddleware,
  requireRole,
  requirePatientAccess,
};
