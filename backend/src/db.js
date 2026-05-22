const { Pool } = require("pg");
const config = require("./config");

const pool = new Pool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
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
