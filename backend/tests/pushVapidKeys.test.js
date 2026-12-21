const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  getVapidPublicKey,
  initializePushNotifications,
  isPushConfigured
} = require("../src/services/pushNotifications");

test("push keys are generated once and persist when environment keys are absent", async () => {
  const keys = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "UPLOAD_DIR"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const uploadDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "gallerio-vapid-"));
  for (const key of ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]) delete process.env[key];
  process.env.UPLOAD_DIR = uploadDir;

  try {
    const first = await initializePushNotifications();
    const second = await initializePushNotifications();
    const saved = JSON.parse(await fs.promises.readFile(path.join(uploadDir, ".vapid-keys.json"), "utf8"));
    assert.equal(first.publicKey, second.publicKey);
    assert.equal(first.publicKey, saved.publicKey);
    assert.equal(getVapidPublicKey(), saved.publicKey);
    assert.equal(isPushConfigured(), true);
    assert.equal(typeof saved.privateKey, "string");
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await fs.promises.rm(uploadDir, { recursive: true, force: true });
  }
});

test("partial VAPID environment configuration fails explicitly", async () => {
  const previous = {
    publicKey: process.env.VAPID_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY,
    subject: process.env.VAPID_SUBJECT
  };
  process.env.VAPID_PUBLIC_KEY = "incomplete";
  delete process.env.VAPID_PRIVATE_KEY;
  delete process.env.VAPID_SUBJECT;

  try {
    await assert.rejects(initializePushNotifications, /must be configured together/);
  } finally {
    for (const [key, envName] of [
      ["publicKey", "VAPID_PUBLIC_KEY"],
      ["privateKey", "VAPID_PRIVATE_KEY"],
      ["subject", "VAPID_SUBJECT"]
    ]) {
      if (previous[key] === undefined) delete process.env[envName];
      else process.env[envName] = previous[key];
    }
  }
});
