/**
 * Email service (nodemailer).
 *
 * Stub mode: when SMTP_HOST is empty (the default in .env.example) we print
 * the rendered email to stdout instead of sending. This lets every developer
 * see the messages without configuring a relay. Production must set the SMTP
 * vars; the service then sends through any standard SMTP provider.
 */

const nodemailer = require("nodemailer");
const config = require("../config");

let transporter = null;
const stubMode = !config.smtp.host;

const buildTransporter = () => {
  if (transporter || stubMode) return transporter;
  transporter = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth:
      config.smtp.user || config.smtp.pass
        ? { user: config.smtp.user, pass: config.smtp.pass }
        : undefined,
  });
  return transporter;
};

const send = async ({ to, subject, html, text }) => {
  if (!to) return { skipped: true, reason: "no recipient" };
  const message = {
    from: config.smtp.fromAddress,
    to,
    subject,
    text: text || (html ? html.replace(/<[^>]+>/g, " ") : ""),
    html,
  };

  if (stubMode) {
    console.log("\n=== [email stub] ==========================");
    console.log(`to:      ${message.to}`);
    console.log(`from:    ${message.from}`);
    console.log(`subject: ${message.subject}`);
    console.log("---");
    console.log(message.text);
    console.log("===========================================\n");
    return { stub: true };
  }

  try {
    const info = await buildTransporter().sendMail(message);
    return { messageId: info.messageId };
  } catch (err) {
    // Log code + message so SMTP auth failures (EAUTH/535) are immediately visible.
    console.error("[email] send failed:", err.code || "", err.message);
    return { error: err.message };
  }
};

// ---- Templates ------------------------------------------------------------

const wrap = (title, body) => `<!doctype html>
<html><body style="font-family:system-ui,Arial,sans-serif;line-height:1.5;color:#222;max-width:560px;margin:0 auto;padding:24px;">
  <h2 style="color:#0f766e;margin:0 0 16px 0;">${title}</h2>
  ${body}
  <hr style="border:none;border-top:1px solid #eee;margin:24px 0;" />
  <p style="font-size:12px;color:#888;">Smart Health Monitor &mdash; do not reply.</p>
</body></html>`;

const welcome = ({ name, role, loginUrl }) => ({
  subject: `Welcome to Smart Health Monitor`,
  html: wrap(
    `Hello, ${name || "there"} 👋`,
    `<p>Your account has been created with the role <strong>${role}</strong>.</p>
     <p><a href="${loginUrl}" style="background:#0f766e;color:white;padding:10px 16px;text-decoration:none;border-radius:8px;display:inline-block;">Open dashboard</a></p>
     <p>If you did not request this account, please ignore this email or contact support.</p>`,
  ),
});

const loginAlert = ({ name, ip, ua, when }) => ({
  subject: `New sign-in to your Smart Health Monitor account`,
  html: wrap(
    `Hi ${name || "there"}`,
    `<p>We just saw a new sign-in to your account.</p>
     <ul>
       <li><strong>When:</strong> ${when}</li>
       <li><strong>From IP:</strong> ${ip || "unknown"}</li>
       <li><strong>Device:</strong> ${(ua || "unknown").slice(0, 200)}</li>
     </ul>
     <p>If this was you, no action is needed. If not, change your password immediately and contact your administrator.</p>`,
  ),
});

const caregiverInvite = ({ patientName, inviterName, acceptUrl, expiresAt }) => ({
  subject: `${inviterName || "A patient"} invited you as a caregiver`,
  html: wrap(
    `You have a caregiver invitation`,
    `<p><strong>${inviterName || "A patient"}</strong> has invited you to be a caregiver for
     <strong>${patientName || "their account"}</strong> on Smart Health Monitor.</p>
     <p>As a caregiver you receive a high-level summary of their condition and
     critical alerts. You do <em>not</em> see raw vitals or full medical history.</p>
     <p><a href="${acceptUrl}" style="background:#0f766e;color:white;padding:10px 16px;text-decoration:none;border-radius:8px;display:inline-block;">Accept invitation</a></p>
     <p style="font-size:12px;color:#666;">This invitation expires on ${expiresAt}.</p>`,
  ),
});

const criticalAlert = ({ patientName, severity, alerts, viewerKind }) => {
  // Caregivers see only severity + count — no medical details (privacy).
  // Patients see the full alert list.
  const isCaregiver = viewerKind === "caregiver";
  const alertCount = (alerts || []).length;
  const items = isCaregiver
    ? `<li><strong>${severity?.toUpperCase() || "HIGH"}</strong> &mdash; ${alertCount} alert${alertCount !== 1 ? "s" : ""} detected. Open the dashboard for details.</li>`
    : (alerts || [])
        .map((a) => `<li><strong>${a.severity?.toUpperCase()}</strong> &mdash; ${a.message}</li>`)
        .join("");
  const surface = isCaregiver
    ? `<p>You are receiving this because you are a registered caregiver for <strong>${patientName}</strong>.
       For privacy, full medical details are only visible on the dashboard.</p>`
    : `<p>This is a critical health alert for your account.</p>`;
  return {
    subject: `[${severity?.toUpperCase() || "HIGH"}] Critical health alert for ${patientName || "patient"}`,
    html: wrap(
      `Critical alert`,
      `${surface}
       <ul>${items}</ul>
       <p>Please review the dashboard now: <a href="${config.appBaseUrl}">${config.appBaseUrl}</a></p>`,
    ),
  };
};

module.exports = {
  send,
  templates: { welcome, loginAlert, caregiverInvite, criticalAlert },
  stubMode,
};
