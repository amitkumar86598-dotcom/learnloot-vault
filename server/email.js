const nodemailer = require("nodemailer");

let transporter = null;
function getTransporter() {
  if (transporter) return transporter;
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) {
    console.warn("[email] SMTP env not set - emails will be logged only (dev mode)");
    transporter = nodemailer.createTransport({ jsonTransport: true });
    return transporter;
  }
  transporter = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: { user, pass },
  });
  return transporter;
}

async function sendDownloadEmail({ to, name, orderRef, items, appUrl }) {
  const lines = items.map((it) => {
    const link = `${appUrl}/api/downloads/${it.token}`;
    return `<div style="border:1px dashed #ffb703;border-radius:10px;padding:12px;margin:10px 0">
      <div style="font-weight:700">${it.emoji || ""} ${it.name}</div>
      <div style="margin-top:6px"><a href="${link}" style="color:#4cc9f0;word-break:break-all">${link}</a></div>
      <div style="color:#888;font-size:12px;margin-top:4px">This link never expires. Order: ${orderRef}</div>
    </div>`;
  }).join("");

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;background:#0f1115;color:#f1f3f8;padding:24px;border-radius:16px">
    <h2 style="margin:0 0 6px">LearnLoot Vault</h2>
    <p style="color:#9aa3b5;margin:0 0 14px">Hi ${name || "there"}, your payment is confirmed. Your download links:</p>
    ${lines}
    <p style="color:#888;font-size:13px;margin-top:16px">If a link does not work, just reply — we will send a fresh one right away.<br>Order ref: <b>${orderRef}</b></p>
  </div>`;

  const from = process.env.MAIL_FROM || "LearnLoot Vault <no-reply@example.com>";
  const info = await getTransporter().sendMail({
    from,
    to,
    subject: `Your downloads are ready — Order ${orderRef}`,
    html,
  });
  const preview = nodemailer.getTestMessageUrl ? nodemailer.getTestMessageUrl(info) : null;
  return { id: info.messageId, preview };
}

module.exports = { sendDownloadEmail, getTransporter };
