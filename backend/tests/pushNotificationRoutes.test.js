const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { PushSubscription, Session, User } = require("../src/models");

test("authenticated users can create and revoke supported browser push subscriptions", async () => {
  const originals = {
    subscriptionExists: PushSubscription.exists,
    subscriptionUpdate: PushSubscription.findOneAndUpdate,
    subscriptionDelete: PushSubscription.deleteOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET,
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY,
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY,
    vapidSubject: process.env.VAPID_SUBJECT
  };
  const userId = "507f1f77bcf86cd799439011";
  const secret = "push-subscription-test-secret-longer-than-thirty-two";
  const publicKey = "test-public-vapid-key";
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/test-endpoint",
    keys: { p256dh: "a".repeat(87), auth: "b".repeat(22) }
  };
  let saved;
  process.env.JWT_SECRET = secret;
  process.env.VAPID_PUBLIC_KEY = publicKey;
  process.env.VAPID_PRIVATE_KEY = "test-private-vapid-key";
  process.env.VAPID_SUBJECT = "mailto:push@example.test";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "push-subscription-session" });
  PushSubscription.exists = async filter => saved?.userId === String(filter.userId);
  PushSubscription.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter.endpoint, subscription.endpoint);
    saved = { ...update.$set, userId: String(update.$set.userId) };
    return saved;
  };
  PushSubscription.deleteOne = async filter => {
    if (saved?.endpoint === filter.endpoint && saved.userId === String(filter.userId)) saved = null;
    return { deletedCount: saved ? 0 : 1 };
  };

  const token = jwt.sign({ sub: userId, jti: "push-subscription-session" }, secret, { issuer: "gallerio" });
  const withAuth = (method, url) => request(app)[method](url)
    .set("Cookie", `gallerio_session=${token}; gallerio_csrf=push-csrf`)
    .set("Origin", "http://localhost:5173")
    .set("X-CSRF-Token", "push-csrf");

  try {
    const keyResponse = await withAuth("get", "/api/notifications/push/public-key");
    assert.equal(keyResponse.status, 200);
    assert.equal(keyResponse.body.publicKey, publicKey);

    const invalid = await withAuth("post", "/api/notifications/push/subscription")
      .send({ ...subscription, endpoint: "http://127.0.0.1/internal" });
    assert.equal(invalid.status, 400);

    const created = await withAuth("post", "/api/notifications/push/subscription").send(subscription);
    assert.equal(created.status, 201);
    const status = await withAuth("get", "/api/notifications/push/status");
    assert.deepEqual(status.body, { configured: true, subscribed: true });

    const removed = await withAuth("delete", "/api/notifications/push/subscription")
      .send({ endpoint: subscription.endpoint });
    assert.equal(removed.status, 204);
    assert.equal(saved, null);
  } finally {
    PushSubscription.exists = originals.subscriptionExists;
    PushSubscription.findOneAndUpdate = originals.subscriptionUpdate;
    PushSubscription.deleteOne = originals.subscriptionDelete;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    for (const [key, envName] of [
      ["jwtSecret", "JWT_SECRET"],
      ["vapidPublicKey", "VAPID_PUBLIC_KEY"],
      ["vapidPrivateKey", "VAPID_PRIVATE_KEY"],
      ["vapidSubject", "VAPID_SUBJECT"]
    ]) {
      if (originals[key] === undefined) delete process.env[envName];
      else process.env[envName] = originals[key];
    }
  }
});
