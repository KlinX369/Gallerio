const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { Album, AlbumItem, AlbumMember, MediaAsset, Session, User } = require("../src/models");
const { ensureStorageDirectories } = require("../src/config/storage");

function query(value) {
  return {
    select() { return this; },
    lean: async () => value,
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  };
}

function parseArchive(response, callback) {
  const chunks = [];
  response.on("data", chunk => chunks.push(chunk));
  response.on("end", () => callback(null, Buffer.concat(chunks)));
}

test("album ZIP downloads include accessible photographs and reject non-members", async () => {
  const originals = {
    albumFindById: Album.findById,
    albumItemFind: AlbumItem.find,
    albumMemberFindOne: AlbumMember.findOne,
    mediaFind: MediaAsset.find,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET,
    uploadDir: process.env.UPLOAD_DIR
  };
  const userId = new mongoose.Types.ObjectId();
  const albumId = new mongoose.Types.ObjectId();
  const assetId = new mongoose.Types.ObjectId();
  const secret = "album-download-test-secret-longer-than-thirty-two";
  const storageDir = path.join(os.tmpdir(), `gallerio-album-download-${crypto.randomUUID()}`);
  const imageKey = "originals/test-image.webp";
  const asset = {
    _id: assetId,
    originalName: "family-photo.webp",
    storageKey: imageKey
  };
  let album = { _id: albumId, ownerId: userId, name: "Family memories" };
  process.env.JWT_SECRET = secret;
  process.env.UPLOAD_DIR = storageDir;
  ensureStorageDirectories();
  await fs.promises.writeFile(path.join(storageDir, imageKey), Buffer.from("sample-image"));
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "album-download-session" });
  Album.findById = () => query(album);
  AlbumItem.find = () => query([{ assetId }]);
  AlbumMember.findOne = async () => null;
  MediaAsset.find = () => query([asset]);
  const token = jwt.sign({ sub: String(userId), jti: "album-download-session" }, secret, { issuer: "gallerio" });
  const authorized = () => request(app).get(`/api/albums/${albumId}/download`)
    .set("Cookie", `gallerio_session=${token}`)
    .buffer(true)
    .parse(parseArchive);

  try {
    const downloaded = await authorized();
    assert.equal(downloaded.status, 200);
    assert.match(downloaded.headers["content-type"], /application\/zip/);
    assert.equal(downloaded.body.subarray(0, 2).toString(), "PK");
    assert.ok(downloaded.body.includes(Buffer.from("0001-family-photo.webp")));

    album = { ...album, ownerId: new mongoose.Types.ObjectId() };
    const denied = await authorized();
    assert.equal(denied.status, 403);
  } finally {
    Album.findById = originals.albumFindById;
    AlbumItem.find = originals.albumItemFind;
    AlbumMember.findOne = originals.albumMemberFindOne;
    MediaAsset.find = originals.mediaFind;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    if (originals.uploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = originals.uploadDir;
    await fs.promises.rm(storageDir, { recursive: true, force: true });
  }
});
