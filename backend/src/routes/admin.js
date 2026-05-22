const express = require("express");
const { authMiddleware, requireRole } = require("../auth");
const { withService } = require("../db");

const router = express.Router();

router.get(
  "/metrics",
  authMiddleware,
  requireRole(["admin"]),
  async (req, res) => {
    const result = await withService(async (client) => {
      const patients = await client.query("SELECT COUNT(*) FROM patients");
      const devices = await client.query("SELECT COUNT(*) FROM devices");
      const alerts = await client.query("SELECT COUNT(*) FROM alerts");

      return {
        patients: Number(patients.rows[0].count),
        devices: Number(devices.rows[0].count),
        alerts: Number(alerts.rows[0].count),
      };
    });

    return res.json(result);
  },
);

module.exports = router;
