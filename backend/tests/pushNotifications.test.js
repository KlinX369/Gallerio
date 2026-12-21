const test = require("node:test");
const assert = require("node:assert/strict");
const webPush = require("web-push");
const { PushSubscription } = require("../src/models");
const webPushModulePath = require.resolve("web-push");
const originalWebPushExports = require.cache[webPushModulePath].exports;
const sent = [];
const removed = [];
const vapidDetails = [];
require.cache[webPushModulePath].exports = {
  ...originalWebPushExports,
  setVapidDetails: (...details) => vapidDetails.push(details),
  sendNotification: async (subscription, payload) => {
    sent.push(subscription.endpoint);
    assert.equal(JSON.parse(payload).title, "Album shared");
    if (subscription.endpoint.endsWith("/expired")) {
      throw Object.assign(new Error("Subscription expired"), { statusCode: 410 });
    }
  }
};
const { deliverNotificationPush } = require("../src/services/pushNotifications");
require.cache[webPushModulePath].exports = originalWebPushExports;

test("push notifications reach active subscriptions and expired endpoints are removed", async () => {
  const originals = {
    find: PushSubscription.find,
    deleteOne: PushSubscription.deleteOne,
    publicKey: process.env.VAPID_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY,
    subject: process.env.VAPID_SUBJECT
  };
  const userId = "507f1f77bcf86cd799439011";
  const subscriptions = [
    { _id: "active-subscription", endpoint: "https://fcm.googleapis.com/fcm/send/active", keys: { p256dh: "public", auth: "auth" } },
    { _id: "expired-subscription", endpoint: "https://fcm.googleapis.com/fcm/send/expired", keys: { p256dh: "public", auth: "auth" } }
  ];
  let lookup;
  process.env.VAPID_PUBLIC_KEY = "test-public-key";
  process.env.VAPID_PRIVATE_KEY = "test-private-key";
  process.env.VAPID_SUBJECT = "mailto:push@example.test";
  PushSubscription.find = filter => {
    lookup = filter;
    return { lean: async () => subscriptions };
  };
  PushSubscription.deleteOne = async filter => {
    removed.push(filter._id);
  };

  try {
    await deliverNotificationPush({
      userId,
      title: "Album shared",
      message: "A private album is ready."
    });
    assert.equal(String(lookup.userId), userId);
    assert.deepEqual(sent, subscriptions.map(subscription => subscription.endpoint));
    assert.deepEqual(removed, ["expired-subscription"]);
    assert.deepEqual(vapidDetails, [[
      "mailto:push@example.test",
      "test-public-key",
      "test-private-key"
    ]]);
  } finally {
    PushSubscription.find = originals.find;
    PushSubscription.deleteOne = originals.deleteOne;
    for (const [key, envName] of [
      ["publicKey", "VAPID_PUBLIC_KEY"],
      ["privateKey", "VAPID_PRIVATE_KEY"],
      ["subject", "VAPID_SUBJECT"]
    ]) {
      if (originals[key] === undefined) delete process.env[envName];
      else process.env[envName] = originals[key];
    }
  }
});
