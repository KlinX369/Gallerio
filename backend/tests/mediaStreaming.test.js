const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { MediaAsset, Session, User } = require("../src/models");

function authCookie(userId, secret) {
  const token = jwt.sign({ sub: userId, jti: "session" }, secret, { issuer: "gallerio" });
  return `gallerio_session=${token}; gallerio_csrf=test-csrf`;
}

test("private image responses revalidate in the browser without resending image bytes", async () => {
  const originals = {
    mediaFindById: MediaAsset.findById,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    uploadDir: process.env.UPLOAD_DIR,
    frontendOrigins: process.env.FRONTEND_ORIGINS,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const assetId = "507f1f77bcf86cd799439012";
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "gallerio-media-cache-"));
  const thumbnailPath = path.join(uploadDir, "thumbnails", "asset.webp");
  fs.mkdirSync(path.dirname(thumbnailPath), { recursive: true });
  fs.writeFileSync(thumbnailPath, Buffer.from("private-image-bytes"));
  process.env.UPLOAD_DIR = uploadDir;
  process.env.FRONTEND_ORIGINS = "https://gallerio-rosy.vercel.app";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  MediaAsset.findById = () => ({
    select: async () => ({
      _id: assetId,
      ownerId: userId,
      deletedAt: null,
      storageKey: "originals/asset.webp",
      thumbnailKey: "thumbnails/asset.webp",
      processedKey: "originals/asset.webp",
      originalName: "asset.webp"
    })
  });

  try {
    const first = await request(app)
      .get(`/api/media/${assetId}/thumbnail`)
      .set("Origin", "https://gallerio-rosy.vercel.app")
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET));
    assert.equal(first.status, 200);
    assert.match(first.headers["cache-control"], /private/);
    assert.match(first.headers["cache-control"], /no-cache/);
    assert.equal(first.headers["access-control-allow-origin"], "https://gallerio-rosy.vercel.app");
    assert.equal(first.headers["access-control-allow-credentials"], "true");
    assert.ok(first.headers.etag);

    const second = await request(app)
      .get(`/api/media/${assetId}/thumbnail`)
      .set("Origin", "https://gallerio-rosy.vercel.app")
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET))
      .set("If-None-Match", first.headers.etag);
    assert.equal(second.status, 304);
  } finally {
    MediaAsset.findById = originals.mediaFindById;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.uploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = originals.uploadDir;
    if (originals.frontendOrigins === undefined) delete process.env.FRONTEND_ORIGINS;
    else process.env.FRONTEND_ORIGINS = originals.frontendOrigins;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    fs.rmSync(uploadDir, { recursive: true, force: true });
  }
});
