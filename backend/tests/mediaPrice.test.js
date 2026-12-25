const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { MediaAsset, Session, User } = require("../src/models");

test("photo owners cannot add removed price metadata", async () => {
  const originals = {
    mediaFindOne: MediaAsset.findOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const assetId = "507f1f77bcf86cd799439012";
  const asset = {
    _id: assetId,
    async save() { this.saved = true; }
  };
  let filter;
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  MediaAsset.findOne = async query => {
    filter = query;
    return asset;
  };

  try {
    const token = jwt.sign({ sub: userId, jti: "session" }, process.env.JWT_SECRET, { issuer: "gallerio" });
    const response = await request(app)
      .patch(`/api/media/${assetId}`)
      .set("Cookie", `gallerio_session=${token}; gallerio_csrf=test-csrf`)
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", "test-csrf")
      .send({ price: "  $40.00  " });

    assert.equal(response.status, 400);
    assert.equal(response.body.error, "Price metadata is no longer supported");
    assert.equal(asset.saved, undefined);
  } finally {
    MediaAsset.findOne = originals.mediaFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
