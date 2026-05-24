/**
 * Per-patient AI monitor.
 *
 * On a cron schedule (default every 5 min) we ask the worker to /analyze
 * each patient's most recent vitals. The worker writes alerts directly to
 * the DB. This module:
 *   1. discovers patients that have vitals in the last 24h,
 *   2. calls worker /analyze for each (with patient_id),
 *   3. when the response contains a 'high' severity alert, fetches the
 *      patient's email + assigned caregiver emails and sends a notification.
 *
 * Stays best-effort: any one patient failing must not stop the loop.
 */

const cron = require("node-cron");
const config = require("../config");
const { withService, getNotifPref } = require("../db");
const { fetchWithTimeout } = require("./http");
const email = require("./email");

const recentlyEmailed = new Map(); // patient_id -> last emailed alert ts (ms)
const COOLDOWN_MS = 30 * 60 * 1000; // don't email the same person more than once per 30 min

const getActivePatients = async () =>
  withService(async (client) => {
    const r = await client.query(
      `SELECT DISTINCT v.patient_id
         FROM vitals_derived v
        WHERE v.ts > now() - interval '24 hours'`,
    );
    return r.rows.map((row) => row.patient_id);
  });

const getPatientContacts = async (patientId) =>
  withService(async (client) => {
    const patient = await client.query(
      "SELECT id, display_name FROM patients WHERE id = $1",
      [patientId],
    );
    const patientUser = await client.query(
      `SELECT u.email, u.id AS user_id
         FROM users u
        WHERE u.patient_id = $1 AND u.role = 'patient'
        LIMIT 1`,
      [patientId],
    );
    const caregivers = await client.query(
      `SELECT u.email, u.id AS user_id
         FROM users u
         JOIN patient_access pa ON pa.user_id = u.id
        WHERE pa.patient_id = $1 AND u.role = 'caregiver'`,
      [patientId],
    );
    return {
      patient: patient.rows[0] || null,
      patientUser: patientUser.rows[0] || null,
      caregivers: caregivers.rows,
    };
  });

const analyzeOne = async (patientId) => {
  let resp;
  try {
    resp = await fetchWithTimeout(
      `${config.aiWorkerUrl}/analyze`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patient_id: patientId }),
      },
      15000,
    );
  } catch (err) {
    console.warn(`[ai-monitor] analyze ${patientId} failed: ${err.message}`);
    return;
  }
  if (!resp.ok) return;

  const data = await resp.json().catch(() => ({}));
  const high = (data.alerts || []).filter((a) => a.severity === "high");
  if (!high.length) return;

  const last = recentlyEmailed.get(patientId) || 0;
  if (Date.now() - last < COOLDOWN_MS) return;

  const { patient, patientUser, caregivers } = await getPatientContacts(
    patientId,
  );
  if (!patient) return;
  recentlyEmailed.set(patientId, Date.now());

  // 1. Email the patient (full detail) — check their send_critical_alert pref.
  if (patientUser?.email) {
    const canEmail = await getNotifPref(patientUser.user_id, "send_critical_alert");
    if (canEmail) {
      const tpl = email.templates.criticalAlert({
        patientName: patient.display_name,
        severity: "high",
        alerts: high,
        viewerKind: "patient",
      });
      const result = await email.send({ to: patientUser.email, ...tpl });
      if (result.error) {
        console.error(`[ai-monitor] patient alert email failed for ${patientId}: ${result.error}`);
      }
    }
  }

  // 2. Email assigned caregivers (high-level, no medical details).
  for (const c of caregivers) {
    // eslint-disable-next-line no-await-in-loop
    const canEmail = await getNotifPref(c.user_id, "send_critical_alert");
    if (!canEmail) continue;
    const tpl = email.templates.criticalAlert({
      patientName: patient.display_name,
      severity: "high",
      alerts: high,
      viewerKind: "caregiver",
    });
    // eslint-disable-next-line no-await-in-loop
    const result = await email.send({ to: c.email, ...tpl });
    if (result.error) {
      console.error(`[ai-monitor] caregiver alert email failed (${c.email}): ${result.error}`);
    }
  }
};

const tick = async () => {
  try {
    const patients = await getActivePatients();
    for (const id of patients) {
      // Sequential — keeps load on the worker bounded.
      // eslint-disable-next-line no-await-in-loop
      await analyzeOne(id);
    }
  } catch (err) {
    console.warn(`[ai-monitor] tick failed: ${err.message}`);
  }
};

const start = () => {
  if (!config.aiMonitor.enabled) {
    console.log("[ai-monitor] disabled by AI_MONITOR_ENABLED=false");
    return;
  }
  if (!cron.validate(config.aiMonitor.cron)) {
    console.warn(
      `[ai-monitor] invalid cron '${config.aiMonitor.cron}', monitor disabled`,
    );
    return;
  }
  cron.schedule(config.aiMonitor.cron, tick, { scheduled: true });
  console.log(`[ai-monitor] scheduled '${config.aiMonitor.cron}'`);
};

module.exports = { start, tick };
