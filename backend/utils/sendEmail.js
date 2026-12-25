const nodemailer = require("nodemailer");
let transport;

function getSender() {
  const configured = process.env.BREVO_SENDER_EMAIL || process.env.MAIL_FROM || process.env.EMAIL;
  if (!configured) {
    const error = new Error("Email delivery is not configured");
    error.status = 503;
    throw error;
  }
  const address = (configured.match(/<([^<>]+)>/)?.[1] || configured).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    const error = new Error("MAIL_FROM must contain a valid email address");
    error.status = 503;
    throw error;
  }
  return { name: "Gallerio", address };
}

function getBrevoConfig() {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  if (!apiKey && !senderEmail) return null;
  if (!apiKey || !senderEmail) {
    const error = new Error("BREVO_API_KEY and BREVO_SENDER_EMAIL must both be configured");
    error.status = 503;
    throw error;
  }
  const sender = getSender();
  return { apiKey, sender };
}

function getTransport() {
  const smtpUser = process.env.SMTP_USER || process.env.EMAIL;
  const smtpPassword = process.env.SMTP_PASSWORD || process.env.EMAIL_APP_PASSWORD;
  if (!smtpUser || !smtpPassword) {
    const error = new Error("Email delivery is not configured");
    error.status = 503;
    throw error;
  }
  if (!transport) {
    const port = Number(process.env.SMTP_PORT || 465);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("SMTP_PORT must be a valid port number");
    }
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
      auth: { user: smtpUser, pass: smtpPassword }
    });
  }
  return transport;
}

async function verifyEmailDelivery() {
  const brevo = getBrevoConfig();
  if (brevo) {
    const response = await fetch("https://api.brevo.com/v3/account", {
      headers: { "api-key": brevo.apiKey }
    });
    if (!response.ok) throw new Error(`Brevo email configuration check failed (HTTP ${response.status})`);
    return;
  }
  getSender();
  await getTransport().verify();
}

function gallerioEmailTemplate({ subject, text, otp, actionUrl, actionLabel }) {
  const code = otp ? `<div style="margin:18px auto 8px;text-align:center"><div style="display:inline-block;padding:14px 18px;border:1px solid #d8deea;border-radius:10px;background:#f7f9fd;font-size:28px;font-weight:800;letter-spacing:.22em;color:#17203a">${String(otp).replace(/[^0-9]/g, "")}</div></div>` : "";
  const action = actionUrl ? `<div style="text-align:center;margin:22px 0"><a href="${actionUrl}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#315bd2;color:#fff;text-decoration:none;font-weight:bold">${actionLabel || "Continue"}</a></div>` : "";
  return `<!doctype html><html><body style="margin:0;background:#f3f5f8;font-family:Arial,sans-serif;color:#17203a"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:32px 14px"><table role="presentation" width="100%" style="max-width:560px;background:#fff;border:1px solid #e3e7ef;border-radius:12px;overflow:hidden"><tr><td style="padding:22px 26px;border-bottom:1px solid #edf0f5"><img src="cid:gallerio-logo" alt="Gallerio" width="46" height="46" style="vertical-align:middle;border-radius:10px"><span style="margin-left:10px;font-family:Georgia,serif;font-size:24px;font-weight:bold;vertical-align:middle">Gallerio</span></td></tr><tr><td style="padding:28px 26px"><h1 style="margin:0 0 8px;font-family:Georgia,serif;font-size:28px">${subject}</h1><p style="margin:0 0 14px;color:#69748a;line-height:1.55">${String(text).replace(/\n/g,"<br>")}</p>${code}${action}<p style="margin-top:22px;font-size:12px;color:#8790a2">This message was sent by Gallerio. If you did not request it, you can ignore it.</p></td></tr></table></td></tr></table></body></html>`;
}

async function sendEmail({ to, subject, text, otp, actionUrl, actionLabel }) {
  const html = gallerioEmailTemplate({ subject, text, otp, actionUrl, actionLabel });
  const brevo = getBrevoConfig();
  if (brevo) {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": brevo.apiKey,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        sender: { name: brevo.sender.name, email: brevo.sender.address },
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html
      })
    });
    if (!response.ok) {
      const error = new Error(`Brevo email delivery failed (HTTP ${response.status})`);
      error.status = 503;
      throw error;
    }
    return;
  }
  await getTransport().sendMail({ from: getSender(), to, subject, text, html, attachments: [{ filename: "gallerio-logo.png", path: require("path").resolve(__dirname, "../../frontend/public/gallerio-logo.png"), cid: "gallerio-logo" }] });
}

module.exports = { sendEmail, verifyEmailDelivery };