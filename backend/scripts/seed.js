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

// Passwords here meet the new 12-char / 3-class policy. They are intended for
// local development only; production deployments must rotate credentials.
const DEMO = {
  admin: { email: "admin@demo.local", password: "AdminDemo!2026" },
  doctor: { email: "doctor@demo.local", password: "DoctorDemo!2026" },
  caregiver: { email: "caregiver@demo.local", password: "CareDemo!2026" },
  patient: { email: "patient1@demo.local", password: "PatientDemo!2026" },
};

const run = async () => {
  const schemaPath = path.join(__dirname, "..", "sql", "schema.sql");
  const schema = await fs.readFile(schemaPath, "utf8");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(schema);
    await client.query("SELECT set_config('app.role', 'service', true)");

    // Idempotent: only seed if no users exist yet (unless --force is passed).
    const force = process.argv.includes("--force");
    const existing = await client.query("SELECT COUNT(*)::int AS c FROM users");
    if (existing.rows[0].c > 0 && !force) {
      console.log("Users already seeded; skipping demo seed.");
      console.log("Run with --force to drop and re-seed: npm run seed -- --force");
      await client.query("ROLLBACK");
      return;
    }

    if (force && existing.rows[0].c > 0) {
      console.log("--force: dropping existing data and re-seeding...");

      // Helper: delete only if the table exists (handles old DBs that were
      // created before a migration added a table).
      const safeDelete = async (table) => {
        try {
          await client.query(`DELETE FROM ${table}`);
        } catch (err) {
          if (err.code === "42P01") {
            // table does not exist yet — that's fine, skip it.
            console.log(`  skipping ${table} (table does not exist yet)`);
          } else {
            throw err;
          }
        }
      };

      // Delete in dependency order: children first, parents last.
      // RAG tables (added in the second batch of migrations):
      await safeDelete("rag_documents");
      await safeDelete("rag_chat_messages");
      await safeDelete("rag_chats");
      // Caregiver invites + notification prefs (added later):
      await safeDelete("caregiver_invites");
      await safeDelete("notification_prefs");
      // Original tables:
      await safeDelete("chat_embeddings");
      await safeDelete("chat_messages");
      await safeDelete("chat_sessions");
      await safeDelete("ai_insights");
      await safeDelete("alerts");
      await safeDelete("vitals_derived");
      await safeDelete("vitals_raw");
      await safeDelete("devices");
      await safeDelete("patient_access");
      await safeDelete("users");
      await safeDelete("patients");
      await safeDelete("orgs");
      await safeDelete("audit_logs");
    }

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

    const hash = (pw) => bcrypt.hash(pw, 12);

    const users = await client.query(
      `INSERT INTO users (org_id, email, password_hash, role, patient_id)
       VALUES
         ($1, $2, $3, 'admin', NULL),
         ($1, $4, $5, 'doctor', NULL),
         ($1, $6, $7, 'caregiver', NULL),
         ($1, $8, $9, 'patient', $10)
       RETURNING id, email, role`,
      [
        orgId,
        DEMO.admin.email,
        await hash(DEMO.admin.password),
        DEMO.doctor.email,
        await hash(DEMO.doctor.password),
        DEMO.caregiver.email,
        await hash(DEMO.caregiver.password),
        DEMO.patient.email,
        await hash(DEMO.patient.password),
        patient1,
      ],
    );

    const doctorId = users.rows.find((r) => r.email === DEMO.doctor.email).id;
    const caregiverId = users.rows.find(
      (r) => r.email === DEMO.caregiver.email,
    ).id;

    await client.query(
      `INSERT INTO patient_access (user_id, patient_id, access_level)
       VALUES ($1, $2, 'doctor'), ($3, $2, 'caregiver')`,
      [doctorId, patient1, caregiverId],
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
        `INSERT INTO vitals_derived
           (patient_id, device_id, ts, heart_rate, spo2, temperature_c, motion, steps)
         VALUES
           ($1, (SELECT id FROM devices WHERE patient_id = $1 LIMIT 1),
            $2, $3, $4, $5, $6, $7)`,
        [patient1, ts, hr, spo2, temp, Math.random(), 100 + i],
      );
    }

    await client.query(
      "INSERT INTO alerts (patient_id, ts, severity, message, source) VALUES ($1, $2, $3, $4, $5)",
      [patient1, now, "info", "Baseline normal range", "seed"],
    );

    await client.query(
      "INSERT INTO ai_insights (patient_id, ts, summary, model, tags) VALUES ($1, $2, $3, $4, $5)",
      [patient1, now, "Vitals stable over last 10 minutes.", "seed", '["trend"]'],
    );

    const session = await client.query(
      "INSERT INTO chat_sessions (patient_id) VALUES ($1) RETURNING id",
      [patient1],
    );
    const sessionId = session.rows[0].id;

    await client.query(
      `INSERT INTO chat_messages (session_id, patient_id, role, content)
       VALUES
         ($1, $2, 'user', $3),
         ($1, $2, 'assistant', $4)`,
      [
        sessionId,
        patient1,
        "How are my vitals today?",
        "Your vitals are stable and within normal range.",
      ],
    );

    await client.query("COMMIT");

    console.log("Seed complete.");
    console.log("Patient 1 ID:", patient1);
    console.log("Patient 2 ID:", patient2);
    console.log("Device key:", deviceKey);
    console.log("Demo credentials:");
    Object.entries(DEMO).forEach(([role, c]) => {
      console.log(`  ${role.padEnd(9)} ${c.email}  /  ${c.password}`);
    });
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
