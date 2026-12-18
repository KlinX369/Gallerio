const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { MediaAsset, PhotoWrap, Session, User } = require("../src/models");

test("Photo Wrap routes scope data and seen updates to the signed-in user", async () => {
  const originals = {
    wrapFind: PhotoWrap.find,
    wrapUpdate: PhotoWrap.findOneAndUpdate,
    mediaFind: MediaAsset.find,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const secret = "photo-wrap-test-secret-longer-than-thirty-two-bytes";
  process.env.JWT_SECRET = secret;
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  PhotoWrap.find = query => {
    assert.equal(String(query.userId), userId);
    return {
      sort() { return this; },
      limit() { return this; },
      lean: async () => [{
        _id: "507f1f77bcf86cd799439013",
        period: "weekly",
        startsAt: new Date("2024-01-01T00:00:00.000Z"),
        endsAt: new Date("2024-01-08T00:00:00.000Z"),
        photoCount: 1,
        mediaIds: ["507f1f77bcf86cd799439014"],
        seenAt: null
      }]
    };
  };
  PhotoWrap.findOneAndUpdate = async filter => {
    assert.equal(String(filter.userId), userId);
    return null;
  };
  MediaAsset.find = query => {
    assert.equal(String(query.ownerId), userId);
    return { select() { return this; }, lean: async () => [{ _id: "507f1f77bcf86cd799439014" }] };
  };
  const token = jwt.sign({ sub: userId, jti: "session" }, secret, { issuer: "gallerio" });
  const cookie = `gallerio_session=${token}; gallerio_csrf=wrap-csrf`;

  try {
    const response = await request(app).get("/api/photo-wraps").set("Cookie", cookie);
    assert.equal(response.status, 200);
    assert.equal(response.body.wraps.length, 1);
    assert.deepEqual(response.body.wraps[0].mediaIds, ["507f1f77bcf86cd799439014"]);

    const unauthorized = await request(app)
      .patch("/api/photo-wraps/507f1f77bcf86cd799439013/seen")
      .set("Cookie", cookie)
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", "wrap-csrf")
      .send({});
    assert.equal(unauthorized.status, 404);
  } finally {
    PhotoWrap.find = originals.wrapFind;
    PhotoWrap.findOneAndUpdate = originals.wrapUpdate;
    MediaAsset.find = originals.mediaFind;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
