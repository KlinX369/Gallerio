const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { MediaAsset, Session, User } = require("../src/models");

test("photo owners can update optional price metadata", async () => {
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
    price: "",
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

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { id: assetId, price: "$40.00" });
    assert.equal(filter.ownerId, userId);
    assert.equal(filter.deletedAt, null);
    assert.equal(asset.saved, true);
  } finally {
    MediaAsset.findOne = originals.mediaFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
