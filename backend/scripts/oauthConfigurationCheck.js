require("dotenv").config();
const { hydrateSecretFiles } = require("../src/config/runtimeSecrets");
hydrateSecretFiles();

const required = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "BACKEND_URL"];
const missing = required.filter(key => !process.env[key]);
const callback = process.env.BACKEND_URL ? `${process.env.BACKEND_URL.replace(/\/$/, "")}/api/auth/google/callback` : null;

if (missing.length) {
  console.error(`Google OAuth configuration incomplete; missing: ${missing.join(", ")}`);
  process.exit(1);
}
const localCallback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/api\/auth\/google\/callback$/.test(callback);
if (process.env.NODE_ENV === "production" && !/^https:/.test(callback) && !localCallback) {
  console.error("Production Google OAuth callback must use HTTPS.");
  process.exit(1);
}
console.log(`Google OAuth callback: ${callback}`);
console.log("Google OAuth secrets are present (values not displayed).");
