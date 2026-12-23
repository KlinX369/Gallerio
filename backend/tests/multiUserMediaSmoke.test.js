const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const request = require("supertest");
const sharp = require("sharp");

const storageDir = path.join(os.tmpdir(), `gallerio-smoke-${crypto.randomUUID()}`);
const originalEnv = {
  uploadDir: process.env.UPLOAD_DIR,
  jwtSecret: process.env.JWT_SECRET,
  frontendOrigins: process.env.FRONTEND_ORIGINS,
  adminEmail: process.env.ADMIN_EMAIL
};
const jwtSecret = "gallerio-multi-user-smoke-secret-long-enough";
process.env.UPLOAD_DIR = storageDir;
process.env.JWT_SECRET = jwtSecret;
process.env.FRONTEND_ORIGINS = "http://localhost:5173";
process.env.ADMIN_EMAIL = "user0@example.test";

const app = require("../src/app");
const { Album, AlbumComment, AlbumItem, AuditLog, MediaAsset, MediaLike, PhotoWrap, Session, User } = require("../src/models");

function modelQuery(value) {
  return {
    select: async () => value,
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    }
  };
}

function requestAs(user, method, url) {
  const token = jwt.sign(
    { sub: String(user._id), jti: `session-${user.index}` },
    jwtSecret,
    { issuer: "gallerio", algorithm: "HS256" }
  );
  return request(app)[method](url)
    .set("Cookie", `gallerio_session=${token}; gallerio_csrf=smoke-csrf`)
    .set("Origin", "http://localhost:5173")
    .set("X-CSRF-Token", "smoke-csrf");
}

function matchesAsset(asset, filter = {}) {
  if (filter._id && String(asset._id) !== String(filter._id)) return false;
  if (filter.ownerId && String(asset.ownerId) !== String(filter.ownerId)) return false;
  if (filter.deletedAt === null && asset.deletedAt !== null) return false;
  if (filter.deletedAt?.$ne === null && !asset.deletedAt) return false;
  if (filter.purgeAt?.$gt && !(asset.purgeAt > filter.purgeAt.$gt)) return false;
  return true;
}

test("ten dummy accounts upload images, use reactions, recover media and exercise admin status controls", async () => {
  const originals = {
    userFindById: User.findById,
    userFind: User.find,
    userCountDocuments: User.countDocuments,
    userUpdateOne: User.updateOne,
    mediaCreate: MediaAsset.create,
    mediaFind: MediaAsset.find,
    mediaFindById: MediaAsset.findById,
    mediaFindOne: MediaAsset.findOne,
    mediaCountDocuments: MediaAsset.countDocuments,
    mediaDeleteOne: MediaAsset.deleteOne,
    likeCountDocuments: MediaLike.countDocuments,
    likeExists: MediaLike.exists,
    likeUpdateOne: MediaLike.updateOne,
    likeDeleteOne: MediaLike.deleteOne,
    likeDeleteMany: MediaLike.deleteMany,
    sessionFindOne: Session.findOne,
    sessionUpdateMany: Session.updateMany,
    auditCreate: AuditLog.create,
    albumCountDocuments: Album.countDocuments,
    albumItemDeleteMany: AlbumItem.deleteMany,
    albumCommentFind: AlbumComment.find,
    albumCommentDeleteMany: AlbumComment.deleteMany,
    photoWrapUpdateMany: PhotoWrap.updateMany
  };

  const users = Array.from({ length: 10 }, (_, index) => {
    const user = {
      _id: new mongoose.Types.ObjectId(),
      index,
      displayName: `Dummy User ${index + 1}`,
      email: `user${index}@example.test`,
      role: index === 0 ? "admin" : "member",
      accountStatus: "active",
      emailVerifiedAt: new Date(),
      lastActiveAt: new Date(),
      storageUsed: 0,
      storageQuota: 50 * 1024 * 1024,
      async save() { return this; }
    };
    return user;
  });
  const usersById = new Map(users.map(user => [String(user._id), user]));
  const assets = new Map();
  const likes = new Set();
  const cleanup = async () => {
    Object.assign(User, {
      findById: originals.userFindById,
      find: originals.userFind,
      countDocuments: originals.userCountDocuments,
      updateOne: originals.userUpdateOne
    });
    Object.assign(MediaAsset, {
      create: originals.mediaCreate,
      find: originals.mediaFind,
      findById: originals.mediaFindById,
      findOne: originals.mediaFindOne,
      countDocuments: originals.mediaCountDocuments,
      deleteOne: originals.mediaDeleteOne
    });
    Object.assign(MediaLike, {
      countDocuments: originals.likeCountDocuments,
      exists: originals.likeExists,
      updateOne: originals.likeUpdateOne,
      deleteOne: originals.likeDeleteOne,
      deleteMany: originals.likeDeleteMany
    });
    Session.findOne = originals.sessionFindOne;
    Session.updateMany = originals.sessionUpdateMany;
    AuditLog.create = originals.auditCreate;
    Album.countDocuments = originals.albumCountDocuments;
    AlbumItem.deleteMany = originals.albumItemDeleteMany;
    AlbumComment.find = originals.albumCommentFind;
    AlbumComment.deleteMany = originals.albumCommentDeleteMany;
    PhotoWrap.updateMany = originals.photoWrapUpdateMany;
    await fs.promises.rm(storageDir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(originalEnv)) {
      const envKey = { uploadDir: "UPLOAD_DIR", jwtSecret: "JWT_SECRET", frontendOrigins: "FRONTEND_ORIGINS", adminEmail: "ADMIN_EMAIL" }[key];
      if (value === undefined) delete process.env[envKey];
      else process.env[envKey] = value;
    }
  };

  try {
    User.findById = id => modelQuery(usersById.get(String(id)) || null);
    User.find = () => {
      const chain = {
        sort() { return this; },
        skip() { return this; },
        limit() { return this; },
        select: async () => users
      };
      return chain;
    };
    User.countDocuments = async () => users.length;
    User.updateOne = async (filter, update) => {
      const user = usersById.get(String(filter._id))
        || users.find(candidate => String(candidate.profilePhotoId) === String(filter.profilePhotoId));
      if (!user) return { matchedCount: 0 };
      for (const [key, value] of Object.entries(update.$inc || {})) user[key] = (user[key] || 0) + value;
      Object.assign(user, update.$set || {});
      return { matchedCount: 1 };
    };
    Session.findOne = async query => ({ _id: `session-${query.userId}`, tokenId: query.tokenId });
    Session.updateMany = async () => ({ modifiedCount: 1 });
    MediaAsset.create = async value => {
      const asset = {
        _id: new mongoose.Types.ObjectId(),
        ...value,
        deletedAt: null,
        purgeAt: null,
        createdAt: new Date(),
        async save() { assets.set(String(this._id), this); return this; }
      };
      assets.set(String(asset._id), asset);
      return asset;
    };
    MediaAsset.find = filter => {
      const result = Array.from(assets.values()).filter(asset => matchesAsset(asset, filter));
      const chain = {
        sort() { return this; },
        skip() { return this; },
        limit: async () => result
      };
      return chain;
    };
    MediaAsset.findById = id => modelQuery(assets.get(String(id)) || null);
    MediaAsset.findOne = filter => modelQuery(Array.from(assets.values()).find(asset => matchesAsset(asset, filter)) || null);
    MediaAsset.countDocuments = async filter => Array.from(assets.values()).filter(asset => matchesAsset(asset, filter)).length;
    MediaAsset.deleteOne = async filter => {
      const asset = Array.from(assets.values()).find(item => matchesAsset(item, filter));
      if (!asset) return { deletedCount: 0 };
      assets.delete(String(asset._id));
      return { deletedCount: 1 };
    };
    MediaLike.countDocuments = async filter => Array.from(likes)
      .filter(key => key.startsWith(`${filter.assetId}:`)).length;
    MediaLike.exists = async filter => likes.has(`${filter.assetId}:${filter.userId}`);
    MediaLike.updateOne = async filter => { likes.add(`${filter.assetId}:${filter.userId}`); return { acknowledged: true }; };
    MediaLike.deleteOne = async filter => { likes.delete(`${filter.assetId}:${filter.userId}`); return { deletedCount: 1 }; };
    MediaLike.deleteMany = async () => ({ deletedCount: 0 });
    Album.countDocuments = async () => 0;
    AlbumItem.deleteMany = async () => ({ deletedCount: 0 });
    AlbumComment.find = () => ({
      select() { return this; },
      lean: async () => []
    });
    AlbumComment.deleteMany = async () => ({ deletedCount: 0 });
    PhotoWrap.updateMany = async () => ({ modifiedCount: 0 });
    AuditLog.create = async value => value;

    const imageIds = [];
    for (const [index, user] of users.entries()) {
      const image = await sharp({
        create: {
          width: 40 + index,
          height: 24 + index,
          channels: 3,
          background: { r: 30 + index * 15, g: 100, b: 170 - index * 10 }
        }
      }).png().toBuffer();
      const response = await requestAs(user, "post", "/api/media/upload")
        .attach("files", image, { filename: `dummy-${index + 1}.png`, contentType: "image/png" });
      assert.equal(response.status, 201, response.body.error);
      assert.equal(response.body.media.length, 1);
      assert.equal(response.body.media[0].ownerId, String(user._id));
      assert.equal(response.body.media[0].width, 40 + index);
      assert.equal(response.body.media[0].height, 24 + index);
      imageIds.push(response.body.media[0].id);

      const likeResponse = await requestAs(user, "put", `/api/media/${imageIds[index]}/like`);
      assert.equal(likeResponse.status, 200);
      assert.deepEqual(likeResponse.body, { count: 1, liked: true });
      const unlikeResponse = await requestAs(user, "delete", `/api/media/${imageIds[index]}/like`);
      assert.equal(unlikeResponse.status, 200);
      assert.deepEqual(unlikeResponse.body, { count: 0, liked: false });
    }

    const adminList = await requestAs(users[0], "get", "/api/admin/users");
    assert.equal(adminList.status, 200);
    assert.equal(adminList.body.total, 10);
    assert.equal(adminList.body.users.length, 10);

    const unauthorizedDelete = await requestAs(users[0], "delete", `/api/media/${imageIds[1]}`);
    assert.equal(unauthorizedDelete.status, 403);

    const trashed = await requestAs(users[1], "delete", `/api/media/${imageIds[1]}`);
    assert.equal(trashed.status, 200);
    assert.ok(trashed.body.purgeAt);
    const trashList = await requestAs(users[1], "get", "/api/media/trash");
    assert.equal(trashList.status, 200);
    assert.equal(trashList.body.media.length, 1);

    const restored = await requestAs(users[1], "post", `/api/media/${imageIds[1]}/restore`);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.restored, true);

    const toDelete = await requestAs(users[2], "delete", `/api/media/${imageIds[2]}`);
    assert.equal(toDelete.status, 200);
    const permanentlyDeleted = await requestAs(users[2], "delete", `/api/media/${imageIds[2]}/permanent`);
    assert.equal(permanentlyDeleted.status, 204);
    assert.equal(assets.has(imageIds[2]), false);

    const suspended = await requestAs(users[0], "patch", `/api/admin/users/${users[9]._id}/status`)
      .send({ status: "suspended" });
    assert.equal(suspended.status, 200);
    assert.equal(suspended.body.user.accountStatus, "suspended");
    const reactivated = await requestAs(users[0], "patch", `/api/admin/users/${users[9]._id}/status`)
      .send({ status: "active" });
    assert.equal(reactivated.status, 200);
    assert.equal(reactivated.body.user.accountStatus, "active");
  } finally {
    await cleanup();
  }
});
