const fs = require("fs/promises");
const path = require("path");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const dotenv = require("dotenv");

dotenv.config();

const pool = new Pool({
  host: process.env.DB_HOST || "localhost",
  port: parseInt(process.env.DB_PORT || "5432", 10),
  user: process.env.DB_USER || "app",
  password: process.env.DB_PASSWORD || "app",
  database: process.env.DB_NAME || "health",
});

const run = async () => {
  const schemaPath = path.join(__dirname, "..", "sql", "schema.sql");
  const schema = await fs.readFile(schemaPath, "utf8");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(schema);
    await client.query("SELECT set_config('app.role', 'service', true)");

    const org = await client.query(
      "INSERT INTO orgs (name) VALUES ($1) RETURNING id",
      ["Demo Org"],
    );
    const orgId = org.rows[0].id;

    const patients = await client.query(
      "INSERT INTO patients (org_id, display_name) VALUES ($1, $2), ($1, $3) RETURNING id",
      [orgId, "Patient One", "Patient Two"],
    );

    const patient1 = patients.rows[0].id;
    const patient2 = patients.rows[1].id;

    const adminHash = await bcrypt.hash("admin123", 10);
    const doctorHash = await bcrypt.hash("doctor123", 10);
    const caregiverHash = await bcrypt.hash("care123", 10);
    const patientHash = await bcrypt.hash("patient123", 10);

    const users = await client.query(
      "INSERT INTO users (org_id, email, password_hash, role, patient_id) VALUES ($1, $2, $3, $4, $5), ($1, $6, $7, $8, $9), ($1, $10, $11, $12, $13), ($1, $14, $15, $16, $17) RETURNING id, email",
      [
        orgId,
        "admin@demo.local",
        adminHash,
        "admin",
        null,
        "doctor@demo.local",
        doctorHash,
        "doctor",
        null,
        "caregiver@demo.local",
        caregiverHash,
        "caregiver",
        null,
        "patient1@demo.local",
        patientHash,
        "patient",
        patient1,
      ],
    );

    const doctorId = users.rows.find(
      (row) => row.email === "doctor@demo.local",
    ).id;
    const caregiverId = users.rows.find(
      (row) => row.email === "caregiver@demo.local",
    ).id;

    await client.query(
      "INSERT INTO patient_access (user_id, patient_id, access_level) VALUES ($1, $2, $3), ($4, $2, $5)",
      [doctorId, patient1, "doctor", caregiverId, "caregiver"],
    );

    const deviceKey = process.env.DEMO_DEVICE_KEY || "demo-device-key";
    await client.query(
      "INSERT INTO devices (patient_id, device_type, api_key) VALUES ($1, $2, $3)",
      [patient1, "wrist", deviceKey],
    );

    const now = new Date();
    for (let i = 9; i >= 0; i -= 1) {
      const ts = new Date(now.getTime() - i * 60000);
      const hr = 70 + Math.floor(Math.random() * 10);
      const spo2 = 96 + Math.floor(Math.random() * 3);
      const temp = 36.6 + Math.random() * 0.4;
      await client.query(
        "INSERT INTO vitals_derived (patient_id, device_id, ts, heart_rate, spo2, temperature_c, motion, steps) VALUES ($1, (SELECT id FROM devices WHERE patient_id = $1 LIMIT 1), $2, $3, $4, $5, $6, $7)",
        [patient1, ts, hr, spo2, temp, Math.random(), 100 + i],
      );
    }

    await client.query(
      "INSERT INTO alerts (patient_id, ts, severity, message, source) VALUES ($1, $2, $3, $4, $5)",
      [patient1, now, "info", "Baseline normal range", "seed"],
    );

    await client.query(
      "INSERT INTO ai_insights (patient_id, ts, summary, model, tags) VALUES ($1, $2, $3, $4, $5)",
      [
        patient1,
        now,
        "Vitals stable over last 10 minutes.",
        "seed",
        '["trend"]',
      ],
    );

    const session = await client.query(
      "INSERT INTO chat_sessions (patient_id) VALUES ($1) RETURNING id",
      [patient1],
    );

    const sessionId = session.rows[0].id;

    await client.query(
      "INSERT INTO chat_messages (session_id, patient_id, role, content) VALUES ($1, $2, $3, $4), ($1, $2, $5, $6)",
      [
        sessionId,
        patient1,
        "user",
        "How are my vitals today?",
        "assistant",
        "Your vitals are stable and within normal range.",
      ],
    );

    await client.query("COMMIT");

    console.log("Seed complete.");
    console.log("Patient 1 ID:", patient1);
    console.log("Patient 2 ID:", patient2);
    console.log("Device key:", deviceKey);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
