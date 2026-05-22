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

module.exports = {
  pool,
  query,
  withContext,
  withUser,
  withService,
};
