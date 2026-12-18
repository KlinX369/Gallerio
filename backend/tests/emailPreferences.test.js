const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { Session, User } = require("../src/models");

test("email reminder preferences are readable and only allow supported booleans", async () => {
  const originals = {
    userFindById: User.findById,
    sessionFindOne: Session.findOne,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const secret = "email-preference-test-secret-longer-than-thirty-two";
  const user = {
    _id: userId,
    displayName: "Gallerio User",
    email: "user@example.test",
    accountStatus: "active",
    profilePhotoId: null,
    storageUsed: 0,
    storageQuota: 500,
    emailPreferences: { activityDigest: false, inactivityReminder: false },
    save: async () => {}
  };
  process.env.JWT_SECRET = secret;
  User.findById = async () => user;
  Session.findOne = async () => ({ _id: "session" });
  const token = jwt.sign({ sub: userId, jti: "session" }, secret, { issuer: "gallerio" });
  const cookie = `gallerio_session=${token}; gallerio_csrf=email-pref-csrf`;

  try {
    const profile = await request(app).get("/api/users/me").set("Cookie", cookie);
    assert.equal(profile.status, 200);
    assert.deepEqual(profile.body.emailPreferences, { activityDigest: false, inactivityReminder: false });

    const updated = await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", "email-pref-csrf")
      .send({ emailPreferences: { activityDigest: true } });
    assert.equal(updated.status, 200);
    assert.deepEqual(updated.body.emailPreferences, { activityDigest: true, inactivityReminder: false });

    const invalid = await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", "email-pref-csrf")
      .send({ emailPreferences: { promotionalMail: true } });
    assert.equal(invalid.status, 400);
  } finally {
    User.findById = originals.userFindById;
    Session.findOne = originals.sessionFindOne;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
