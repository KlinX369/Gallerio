const webPush = require("web-push");
const fs = require("fs");
const path = require("path");
const { PushSubscription } = require("../models");
const { getUploadDir } = require("../config/storage");

let persistedVapidKeys = null;

function getVapidConfig() {
  const configured = {
    publicKey: process.env.VAPID_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY,
    subject: process.env.VAPID_SUBJECT
  };
  const present = Object.values(configured).filter(Boolean).length;
  if (present > 0 && present < 3) {
    throw new Error("VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT must be configured together");
  }
  if (present === 3) return configured;
  return persistedVapidKeys;
}

async function loadPersistedVapidKeys(filePath) {
  const saved = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
  if (!saved || typeof saved.publicKey !== "string" || typeof saved.privateKey !== "string") {
    throw new Error("Persisted VAPID keys are invalid");
  }
  return saved;
}

async function initializePushNotifications() {
  const configured = getVapidConfig();
  if (configured) return { publicKey: configured.publicKey };

  const filePath = path.join(getUploadDir(), ".vapid-keys.json");
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  try {
    persistedVapidKeys = await loadPersistedVapidKeys(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const generated = webPush.generateVAPIDKeys();
    try {
      await fs.promises.writeFile(filePath, JSON.stringify(generated), { flag: "wx", mode: 0o600 });
      persistedVapidKeys = generated;
    } catch (writeError) {
      if (writeError.code !== "EEXIST") throw writeError;
      persistedVapidKeys = await loadPersistedVapidKeys(filePath);
    }
  }
  return { publicKey: persistedVapidKeys.publicKey };
}

function isPushConfigured() {
  return Boolean(getVapidConfig());
}

function getVapidPublicKey() {
  return getVapidConfig()?.publicKey || null;
}

async function deliverNotificationPush(notification) {
  const vapid = getVapidConfig();
  if (!vapid) return;

  webPush.setVapidDetails(
    vapid.subject,
    vapid.publicKey,
    vapid.privateKey
  );
  const subscriptions = await PushSubscription.find({ userId: notification.userId }).lean();
  await Promise.all(subscriptions.map(async subscription => {
    try {
      await webPush.sendNotification({
        endpoint: subscription.endpoint,
        keys: subscription.keys
      }, JSON.stringify({
        title: notification.title,
        body: notification.message,
        url: notification.resourceType === "Call" ? "/#conversations" : "/#notifications"
      }));
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await PushSubscription.deleteOne({ _id: subscription._id });
      } else {
        console.error("Push notification delivery failed", error.statusCode || error.name || "Error");
      }
    }
  }));
}

module.exports = {
  deliverNotificationPush,
  getVapidPublicKey,
  initializePushNotifications,
  isPushConfigured
};
