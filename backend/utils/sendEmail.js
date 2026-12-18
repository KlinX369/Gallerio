const nodemailer = require("nodemailer");
let transport;

function getSender() {
  const configured = process.env.MAIL_FROM || process.env.EMAIL;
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
  getSender();
  await getTransport().verify();
}

async function sendEmail({ to, subject, text }) {
  await getTransport().sendMail({ from: getSender(), to, subject, text });
}

module.exports = { sendEmail, verifyEmailDelivery };