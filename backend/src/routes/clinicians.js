const express = require("express");
const { authMiddleware, requireRole } = require("../auth");
const { withUser } = require("../db");

const router = express.Router();

router.get(
  "/patients",
  authMiddleware,
  requireRole(["doctor", "caregiver"]),
  async (req, res) => {
    const result = await withUser(req.user, async (client) => {
      const patients = await client.query(
        "SELECT p.id, p.display_name FROM patients p JOIN patient_access pa ON pa.patient_id = p.id WHERE pa.user_id = $1 ORDER BY p.display_name",
        [req.user.id],
      );
      return patients.rows;
    });

    return res.json({ items: result });
  },
);

module.exports = router;
