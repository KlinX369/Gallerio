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

async function sendEmail({ to, subject, text }) {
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
        textContent: text
      })
    });
    if (!response.ok) {
      const error = new Error(`Brevo email delivery failed (HTTP ${response.status})`);
      error.status = 503;
      throw error;
    }
    return;
  }
  await getTransport().sendMail({ from: getSender(), to, subject, text });
}

module.exports = { sendEmail, verifyEmailDelivery };