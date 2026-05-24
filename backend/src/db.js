const { Pool } = require("pg");
const config = require("./config");

const pool = new Pool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  // Bound how long we wait to acquire a connection. Without this, a sick
  // database can cause requests to pile up and exhaust event loop memory.
  connectionTimeoutMillis: 5000,
  // Bound how long an idle client stays in the pool before being recycled.
  idleTimeoutMillis: 30000,
  // Cap pool size so a runaway request burst can't open hundreds of
  // connections to Postgres.
  max: 20,
});

pool.on("error", (err) => {
  // Idle clients can emit errors (e.g., DB restart). Log so it's visible
  // and let the next request reconnect.
  // eslint-disable-next-line no-console
  console.error("pg pool idle client error:", err.message);
});

const query = (text, params) => pool.query(text, params);

const setContext = async (client, context) => {
  const role = context.role || "";
  const userId = context.userId || "";
  const patientId = context.patientId || "";
  const orgId = context.orgId || "";

  await client.query("SELECT set_config('app.role', $1, true)", [role]);
  await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
  await client.query("SELECT set_config('app.patient_id', $1, true)", [
    patientId,
  ]);
  await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
};

const withContext = async (context, work) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await setContext(client, context);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

const withUser = (user, work) =>
  withContext(
    {
      role: user.role,
      userId: user.id,
      patientId: user.patientId || "",
      orgId: user.orgId || "",
    },
    work,
  );

const withService = (work) =>
  withContext({ role: "service", userId: "", patientId: "", orgId: "" }, work);

// Insert a notification_prefs row with all defaults for a new user.
// Uses ON CONFLICT DO NOTHING so it is safe to call on existing users.
const ensureNotifPrefs = (userId) =>
  query(
    `INSERT INTO notification_prefs (user_id)
     VALUES ($1)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );

// Return the boolean pref for a given user and preference key.
// Defaults to true (send) when no row exists so pre-existing accounts
// are unaffected until they explicitly opt out.
const NOTIF_PREF_KEYS = ["send_welcome", "send_login_alert", "send_critical_alert"];
const getNotifPref = async (userId, key) => {
  if (!userId || !NOTIF_PREF_KEYS.includes(key)) return true;
  const r = await query(
    `SELECT send_welcome, send_login_alert, send_critical_alert
       FROM notification_prefs WHERE user_id = $1`,
    [userId],
  );
  if (!r.rows[0]) return true; // no row → default to send
  return r.rows[0][key] ?? true;
};

module.exports = {
  pool,
  query,
  withContext,
  withUser,
  withService,
  ensureNotifPrefs,
  getNotifPref,
};
