/**
 * Smoke test — runs against a LIVE backend + DB.
 *
 * Q: Will this affect my real data?
 * A: NO. The smoke test:
 *    - Only READS existing demo data (patients, vitals, alerts).
 *    - Writes ONE vitals row via /ingest using the demo device key.
 *    - Does NOT create or delete users, patients, or any other records.
 *    - Is safe to run at any time on the demo DB without side-effects.
 *
 * If you see "Login failed: 401", run:
 *   docker compose exec backend npm run seed:force
 * That resets ONLY the demo data (demo users + demo patients) to the
 * correct passwords. It does not touch any real user accounts.
 */

const dotenv = require("dotenv");
const { Pool } = require("pg");
const WebSocket = require("ws");

dotenv.config();

const apiBase = process.env.API_BASE_URL || "http://localhost:4000";
const wsBase = process.env.WS_BASE_URL || "ws://localhost:4000";

const pool = new Pool({
  host: process.env.DB_HOST || "localhost",
  port: parseInt(process.env.DB_PORT || "5432", 10),
  user: process.env.DB_USER || "app",
  password: process.env.DB_PASSWORD || "app",
  database: process.env.DB_NAME || "health",
});

const DEMO_CREDS = {
  patient:   { email: "patient1@demo.local",  password: "PatientDemo!2026" },
  admin:     { email: "admin@demo.local",      password: "AdminDemo!2026"   },
  caregiver: { email: "caregiver@demo.local",  password: "CareDemo!2026"    },
};

const setServiceContext = async (client) => {
  await client.query("SELECT set_config('app.role', 'service', true)");
  await client.query("SELECT set_config('app.user_id', '', true)");
  await client.query("SELECT set_config('app.patient_id', '', true)");
  await client.query("SELECT set_config('app.org_id', '', true)");
};

const getDemoIds = async () => {
  const client = await pool.connect();
  try {
    await setServiceContext(client);
    const patient = await client.query(
      "SELECT id FROM patients ORDER BY created_at LIMIT 1",
    );
    const device = await client.query(
      "SELECT api_key FROM devices ORDER BY created_at LIMIT 1",
    );
    return {
      patientId: patient.rows[0]?.id,
      deviceKey: device.rows[0]?.api_key,
    };
  } finally {
    client.release();
  }
};

const login = async (email, password, role) => {
  const res = await fetch(`${apiBase}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    console.error(`\n❌  Login failed for ${email} (${res.status}).`);
    console.error("    This usually means the DB has old passwords from a previous seed.");
    console.error("    Fix it with:");
    console.error("      docker compose exec backend npm run seed:force");
    console.error("    Then re-run the smoke test.\n");
    throw new Error(`Login failed for ${email}: ${res.status}`);
  }
  return (await res.json()).token;
};

const authedGet = (path, token) =>
  fetch(`${apiBase}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

const sendIngest = async (deviceKey) => {
  const payload = {
    ts: new Date().toISOString(),
    raw: { ppg: Math.random() },
    derived: {
      heart_rate: 72,
      spo2: 97,
      temperature_c: 36.8,
      motion: 0.12,
      steps: 12,
    },
  };
  const res = await fetch(`${apiBase}/ingest`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-device-key": deviceKey,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Ingest failed: ${res.status}`);
};

const waitForVitals = (patientId, deviceKey, token) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/?token=${encodeURIComponent(token)}`);
    const timeout = setTimeout(() => {
      ws.close();
      reject(new Error("WebSocket timed out waiting for vitals push"));
    }, 10000);

    ws.onopen = async () => {
      ws.send(JSON.stringify({ type: "subscribe", patientId }));
      try {
        await sendIngest(deviceKey);
      } catch (err) {
        clearTimeout(timeout);
        ws.close();
        reject(err);
      }
    };
    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === "vitals") {
          clearTimeout(timeout);
          ws.close();
          resolve(payload);
        }
      } catch (_err) {
        // ignore parse errors
      }
    };
    ws.onerror = (err) => {
      clearTimeout(timeout);
      ws.close();
      reject(err);
    };
  });

const run = async () => {
  // ── Pre-flight: check the backend is reachable ────────────────────────────
  try {
    const health = await fetch(`${apiBase}/health`);
    if (!health.ok) throw new Error(`/health returned ${health.status}`);
    const body = await health.json();
    console.log(`  backend: ${body.service} (${body.env}) ✓`);
  } catch (err) {
    console.error(`\n❌  Backend is not reachable at ${apiBase}`);
    console.error("    Make sure the containers are running:");
    console.error("      docker compose up --build\n");
    throw err;
  }

  // ── Pre-flight: demo data exists ─────────────────────────────────────────
  const { patientId, deviceKey } = await getDemoIds();
  if (!patientId || !deviceKey) {
    console.error("\n❌  Demo patient/device not found in the database.");
    console.error("    Seed the database first:");
    console.error("      docker compose exec backend npm run seed\n");
    throw new Error("Missing demo patient or device key");
  }
  console.log(`  demo patient: ${patientId} ✓`);
  console.log(`  demo device : ${deviceKey} ✓`);

  // ── Auth checks ───────────────────────────────────────────────────────────
  const patientToken = await login(
    DEMO_CREDS.patient.email, DEMO_CREDS.patient.password, "patient"
  );
  console.log("  patient login ✓");

  const adminToken = await login(
    DEMO_CREDS.admin.email, DEMO_CREDS.admin.password, "admin"
  );
  console.log("  admin login ✓");

  const caregiverToken = await login(
    DEMO_CREDS.caregiver.email, DEMO_CREDS.caregiver.password, "caregiver"
  );
  console.log("  caregiver login ✓");

  // ── RBAC checks ───────────────────────────────────────────────────────────
  const summary = await authedGet(`/patients/${patientId}/summary`, patientToken);
  if (!summary.ok) throw new Error(`Patient summary failed: ${summary.status}`);
  console.log("  patient can read own data ✓");

  const adminSummary = await authedGet(`/patients/${patientId}/summary`, adminToken);
  if (!adminSummary.ok) {
    throw new Error(`Admin (owner) should access patient data, got ${adminSummary.status}`);
  }
  console.log("  admin (owner) can read patient data ✓");

  const careSummary = await authedGet(`/patients/${patientId}/summary`, caregiverToken);
  if (!careSummary.ok) throw new Error(`Caregiver summary failed: ${careSummary.status}`);
  console.log("  caregiver can read assigned patient ✓");

  // ── Realtime vitals via WebSocket + ingest ────────────────────────────────
  await waitForVitals(patientId, deviceKey, patientToken);
  console.log("  realtime vitals push ✓");

  console.log("\n✅  Smoke test passed.\n");
};

run()
  .then(() => pool.end())
  .catch((err) => {
    console.error(err.message);
    pool.end().finally(() => process.exit(1));
  });
