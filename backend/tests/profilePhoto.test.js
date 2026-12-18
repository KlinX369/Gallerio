const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { Connection, MediaAsset, Session, User } = require("../src/models");

test("profile photographs are hidden from users who are not trusted contacts", async () => {
  const originals = {
    connectionExists: Connection.exists,
    mediaFindOne: MediaAsset.findOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const otherUserId = "507f1f77bcf86cd799439012";
  let photoLookupCalled = false;
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = id => String(id) === userId
    ? Promise.resolve({ _id: userId, accountStatus: "active" })
    : {
      select: async () => ({ _id: otherUserId, accountStatus: "active", profilePhotoId: "507f1f77bcf86cd799439013" })
    };
  Session.findOne = async () => ({ _id: "session" });
  Connection.exists = async () => null;
  MediaAsset.findOne = () => {
    photoLookupCalled = true;
    throw new Error("Private profile photo must not be loaded");
  };

  try {
    const token = jwt.sign({ sub: userId, jti: "session" }, process.env.JWT_SECRET, { issuer: "gallerio" });
    const response = await request(app)
      .get(`/api/users/${otherUserId}/profile-photo`)
      .set("Cookie", `gallerio_session=${token}`);

    assert.equal(response.status, 404);
    assert.equal(photoLookupCalled, false);
  } finally {
    Connection.exists = originals.connectionExists;
    MediaAsset.findOne = originals.mediaFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
