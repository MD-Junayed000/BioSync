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

const login = async (email, password) => {
  const res = await fetch(`${apiBase}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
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
      reject(new Error("WebSocket timed out"));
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
      } catch (err) {
        // ignore
      }
    };
    ws.onerror = (err) => {
      clearTimeout(timeout);
      ws.close();
      reject(err);
    };
  });

const run = async () => {
  const { patientId, deviceKey } = await getDemoIds();
  if (!patientId || !deviceKey) {
    throw new Error("Missing demo patient or device key (run npm run seed first)");
  }

  const patientToken = await login(
    "patient1@demo.local",
    "PatientDemo!2026",
  );
  const summary = await authedGet(
    `/patients/${patientId}/summary`,
    patientToken,
  );
  if (!summary.ok) throw new Error("Patient summary failed");

  // Admin is the system owner: should now succeed.
  const adminToken = await login("admin@demo.local", "AdminDemo!2026");
  const adminSummary = await authedGet(
    `/patients/${patientId}/summary`,
    adminToken,
  );
  if (!adminSummary.ok) {
    throw new Error(
      `Admin (owner) should access patient data, got ${adminSummary.status}`,
    );
  }

  // Caregiver should be allowed via patient_access.
  const caregiverToken = await login(
    "caregiver@demo.local",
    "CareDemo!2026",
  );
  const careSummary = await authedGet(
    `/patients/${patientId}/summary`,
    caregiverToken,
  );
  if (!careSummary.ok) throw new Error("Caregiver summary failed");

  await waitForVitals(patientId, deviceKey, patientToken);

  console.log("Smoke test passed.");
};

run()
  .then(() => pool.end())
  .catch((err) => {
    console.error(err);
    pool.end().finally(() => process.exit(1));
  });
