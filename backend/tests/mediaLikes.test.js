const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { MediaAsset, MediaLike, Session, User } = require("../src/models");

test("authorized users can like and unlike a photograph idempotently", async () => {
  const originals = {
    assetFindById: MediaAsset.findById,
    likeCount: MediaLike.countDocuments,
    likeDelete: MediaLike.deleteOne,
    likeExists: MediaLike.exists,
    likeUpdate: MediaLike.updateOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const assetId = "507f1f77bcf86cd799439012";
  let liked = true;
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  MediaAsset.findById = () => ({
    select: async () => ({ _id: assetId, ownerId: userId, deletedAt: null })
  });
  MediaLike.countDocuments = async () => liked ? 1 : 0;
  MediaLike.exists = async () => liked ? { _id: "like" } : null;
  MediaLike.updateOne = async () => { liked = true; return { upsertedCount: 1 }; };
  MediaLike.deleteOne = async () => { liked = false; return { deletedCount: 1 }; };

  try {
    const token = jwt.sign({ sub: userId, jti: "session" }, process.env.JWT_SECRET, { issuer: "gallerio" });
    const cookie = `gallerio_session=${token}; gallerio_csrf=test-csrf`;
    const getSummary = () => request(app)
      .get(`/api/media/${assetId}/likes`)
      .set("Cookie", cookie);

    const initial = await getSummary();
    assert.deepEqual(initial.body, { count: 1, liked: true });

    const removed = await request(app)
      .delete(`/api/media/${assetId}/like`)
      .set("Cookie", cookie)
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", "test-csrf");
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { count: 0, liked: false });

    const added = await request(app)
      .put(`/api/media/${assetId}/like`)
      .set("Cookie", cookie)
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", "test-csrf");
    assert.equal(added.status, 200);
    assert.deepEqual(added.body, { count: 1, liked: true });
  } finally {
    MediaAsset.findById = originals.assetFindById;
    MediaLike.countDocuments = originals.likeCount;
    MediaLike.deleteOne = originals.likeDelete;
    MediaLike.exists = originals.likeExists;
    MediaLike.updateOne = originals.likeUpdate;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
