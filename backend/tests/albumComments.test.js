const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const request = require("supertest");
const app = require("../src/app");
const { Album, AlbumComment, AlbumItem, AlbumMember, Session, User } = require("../src/models");
const { ensureStorageDirectories } = require("../src/config/storage");

test("album comment APIs create, list and delete text comments for an authorized photo", async () => {
  const originals = {
    albumFindById: Album.findById,
    itemFindOne: AlbumItem.findOne,
    memberFind: AlbumMember.find,
    commentCreate: AlbumComment.create,
    commentFind: AlbumComment.find,
    commentFindOne: AlbumComment.findOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const originalUploadDir = process.env.UPLOAD_DIR;
  const voiceStorageDir = path.join(os.tmpdir(), `gallerio-voice-comments-${new mongoose.Types.ObjectId()}`);
  process.env.UPLOAD_DIR = voiceStorageDir;
  ensureStorageDirectories();
  const userId = new mongoose.Types.ObjectId();
  const albumId = new mongoose.Types.ObjectId();
  const assetId = new mongoose.Types.ObjectId();
  const commentId = new mongoose.Types.ObjectId();
  const secret = "gallerio-album-comment-test-secret-long";
  const user = { _id: userId, displayName: "Comment Author", email: "commenter@example.test", accountStatus: "active", lastActiveAt: new Date() };
  const album = { _id: albumId, ownerId: userId, name: "Test album" };
  let savedComment;
  process.env.JWT_SECRET = secret;
  User.findById = async id => String(id) === String(userId) ? user : null;
  Session.findOne = async () => ({ _id: "comment-session" });
  Album.findById = id => ({
    select: async () => album,
    then(resolve, reject) { return Promise.resolve(album).then(resolve, reject); }
  });
  AlbumItem.findOne = () => ({
    populate: async () => ({ _id: new mongoose.Types.ObjectId(), albumId, assetId: { _id: assetId, deletedAt: null } })
  });
  AlbumMember.find = () => ({ select: async () => [] });
  AlbumComment.create = async value => {
    savedComment = {
      _id: commentId,
      ...value,
      createdAt: new Date(),
      async populate() { this.authorId = user; return this; },
      async deleteOne() { savedComment = null; }
    };
    return savedComment;
  };
  AlbumComment.find = () => ({
    sort() { return this; },
    populate: async () => savedComment ? [savedComment] : []
  });
  AlbumComment.findOne = async filter => String(filter._id) === String(commentId) ? savedComment : null;

  const token = jwt.sign({ sub: String(userId), jti: "comment-session" }, secret, { issuer: "gallerio", algorithm: "HS256" });
  const requestWithAuth = (method, url) => request(app)[method](url)
    .set("Cookie", `gallerio_session=${token}; gallerio_csrf=comment-csrf`)
    .set("Origin", "http://localhost:5173")
    .set("X-CSRF-Token", "comment-csrf");

  try {
    const invalid = await requestWithAuth("post", `/api/albums/${albumId}/comments`).send({ assetId, body: " " });
    assert.equal(invalid.status, 400);

    const created = await requestWithAuth("post", `/api/albums/${albumId}/comments`)
      .send({ assetId, body: "A private note about this photograph." });
    assert.equal(created.status, 201);
    assert.equal(created.body.comment.body, "A private note about this photograph.");
    assert.equal(created.body.comment.authorId, String(userId));

    const listed = await requestWithAuth("get", `/api/albums/${albumId}/comments?assetId=${assetId}`);
    assert.equal(listed.status, 200);
    assert.equal(listed.body.comments.length, 1);
    assert.equal(listed.body.comments[0].id, String(commentId));

    const deleted = await requestWithAuth("delete", `/api/albums/${albumId}/comments/${commentId}`);
    assert.equal(deleted.status, 204);
    assert.equal(savedComment, null);

    const voice = await requestWithAuth("post", `/api/albums/${albumId}/comments`)
      .field("assetId", String(assetId))
      .field("body", "Listen to this moment.")
      .attach("audio", Buffer.from("voice sample"), { filename: "voice.webm", contentType: "audio/webm" });
    assert.equal(voice.status, 201);
    assert.equal(voice.body.comment.audioMimeType, "audio/webm");
    assert.ok(voice.body.comment.audioUrl);
    const audio = await requestWithAuth("get", voice.body.comment.audioUrl);
    assert.equal(audio.status, 200);
    assert.equal(audio.headers["content-type"], "audio/webm");
    assert.equal(audio.body.toString(), "voice sample");
    const deletedVoice = await requestWithAuth("delete", `/api/albums/${albumId}/comments/${commentId}`);
    assert.equal(deletedVoice.status, 204);
    assert.equal(savedComment, null);
  } finally {
    Album.findById = originals.albumFindById;
    AlbumItem.findOne = originals.itemFindOne;
    AlbumMember.find = originals.memberFind;
    AlbumComment.create = originals.commentCreate;
    AlbumComment.find = originals.commentFind;
    AlbumComment.findOne = originals.commentFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    if (originalUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = originalUploadDir;
    await fs.promises.rm(voiceStorageDir, { recursive: true, force: true });
  }
});
