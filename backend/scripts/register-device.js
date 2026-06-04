/**
 * register-device.js — one-time script to register a wrist device in the DB.
 *
 * Usage:
 *   node backend/scripts/register-device.js \
 *     --patient-email patient1@demo.local \
 *     --device-key    demo-device-key      \
 *     --device-id     WRIST_001
 *
 * What it does:
 *   1. Looks up the patient UUID via the user's email (users.patient_id)
 *   2. Inserts a row into the devices table
 *   3. Prints the new device UUID on success
 *
 * Uses withService() (bypasses RLS) — safe for seed/admin scripts.
 * Safe to re-run: if the api_key already exists, prints the existing device ID.
 */

"use strict";

const { withService } = require("../src/db");

// ── Parse CLI arguments ────────────────────────────────────────────────────────
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i].startsWith("--")) {
    const key = process.argv[i].slice(2);
    const val = process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
      ? process.argv[++i]
      : "true";
    args[key] = val;
  }
}

const email     = args["patient-email"];
const deviceKey = args["device-key"];
const deviceId  = args["device-id"] || "WRIST_001";

if (!email || !deviceKey) {
  console.error(
    "Usage: node register-device.js " +
    "--patient-email <email> " +
    "--device-key <key> " +
    "[--device-id <label>]"
  );
  process.exit(1);
}

// ── Main ──────────────────────────────────────────────────────────────────────
(async () => {
  try {
    await withService(async (client) => {
      // 1. Find patient UUID from the user record
      const userResult = await client.query(
        "SELECT patient_id, email FROM users WHERE email = $1",
        [email.toLowerCase()],
      );

      if (userResult.rowCount === 0) {
        throw new Error(`No user found with email: ${email}`);
      }

      const patientId = userResult.rows[0].patient_id;

      if (!patientId) {
        throw new Error(
          `User ${email} has no associated patient record ` +
          "(they may be a doctor/admin, not a patient)."
        );
      }

      console.log(`Found patient ID: ${patientId}`);

      // 2. Check if device key already exists
      const existing = await client.query(
        "SELECT id, device_type FROM devices WHERE api_key = $1",
        [deviceKey],
      );

      if (existing.rowCount > 0) {
        const d = existing.rows[0];
        console.log(
          `Device already registered:\n` +
          `  Device UUID: ${d.id}\n` +
          `  Device type: ${d.device_type}\n` +
          `  API key:     ${deviceKey}\n` +
          `  (no changes made)`
        );
        return;
      }

      // 3. Insert the device
      const inserted = await client.query(
        `INSERT INTO devices (patient_id, device_type, api_key)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [patientId, deviceId, deviceKey],
      );

      const newId = inserted.rows[0].id;

      console.log(
        `\nDevice registered successfully!\n` +
        `  Device UUID:  ${newId}\n` +
        `  Device type:  ${deviceId}\n` +
        `  API key:      ${deviceKey}\n` +
        `  Patient ID:   ${patientId}\n` +
        `  Patient email:${email}\n\n` +
        `The ESP32-S3 can now POST to /ingest with header x-device-key: ${deviceKey}\n`
      );
    });

    process.exit(0);
  } catch (err) {
    console.error("Error:", err.message);
    process.exit(1);
  }
})();
