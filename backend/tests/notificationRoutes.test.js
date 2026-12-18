const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { Notification, Session, User } = require("../src/models");

test("notification feed includes the safe resource reference needed for navigation", async () => {
  const originals = {
    notificationFind: Notification.find,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const secret = "notification-test-secret-longer-than-thirty-two";
  process.env.JWT_SECRET = secret;
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "notification-session" });
  Notification.find = filter => {
    assert.equal(String(filter.userId), userId);
    return {
      sort() { return this; },
      limit: async () => [{
        _id: "507f1f77bcf86cd799439012",
        type: "photo_wrap",
        title: "Your weekly Photo Wrap is ready",
        message: "A new wrap is available.",
        readAt: null,
        resourceType: "PhotoWrap",
        resourceId: "507f1f77bcf86cd799439013",
        createdAt: new Date("2026-01-01T00:00:00.000Z")
      }]
    };
  };
  const token = jwt.sign({ sub: userId, jti: "notification-session" }, secret, { issuer: "gallerio" });
  try {
    const response = await request(app)
      .get("/api/notifications")
      .set("Cookie", `gallerio_session=${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.notifications[0].resourceType, "PhotoWrap");
    assert.equal(response.body.notifications[0].resourceId, "507f1f77bcf86cd799439013");
  } finally {
    Notification.find = originals.notificationFind;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
