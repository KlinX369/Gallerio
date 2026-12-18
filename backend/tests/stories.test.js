const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { AuditLog, Connection, MediaAsset, Session, Story, User } = require("../src/models");

function authCookie(userId, secret) {
  const token = jwt.sign({ sub: userId, jti: "session" }, secret, { issuer: "gallerio" });
  return `gallerio_session=${token}; gallerio_csrf=test-csrf`;
}

function csrfRequest(requestBuilder, userId, secret) {
  return requestBuilder
    .set("Cookie", authCookie(userId, secret))
    .set("Origin", "http://localhost:5173")
    .set("X-CSRF-Token", "test-csrf");
}

test("story creation requires an explicit audience", async () => {
  const originals = {
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  try {
    const response = await csrfRequest(
      request(app).post("/api/stories").send({ mediaId: "507f1f77bcf86cd799439013" }),
      userId,
      process.env.JWT_SECRET
    );
    assert.equal(response.status, 400);
    assert.match(response.body.error, /at least one trusted contact/i);
  } finally {
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});

test("stories are created only for accepted trusted contacts and expire after 24 hours", async () => {
  const originals = {
    auditCreate: AuditLog.create,
    connectionFind: Connection.find,
    mediaFindOne: MediaAsset.findOne,
    sessionFindOne: Session.findOne,
    storyCreate: Story.create,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const contactId = "507f1f77bcf86cd799439012";
  const mediaId = "507f1f77bcf86cd799439013";
  const storyId = "507f1f77bcf86cd799439014";
  let createdStory;
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  Connection.find = () => ({
    select: async () => [{ userA: userId, userB: contactId }]
  });
  MediaAsset.findOne = () => ({
    select: async () => ({ _id: mediaId })
  });
  Story.create = async values => {
    createdStory = values;
    return { _id: storyId, expiresAt: values.expiresAt };
  };
  AuditLog.create = async () => ({});

  try {
    const before = Date.now();
    const response = await csrfRequest(
      request(app).post("/api/stories").send({
        mediaId,
        caption: "A private moment",
        audienceIds: [contactId]
      }),
      userId,
      process.env.JWT_SECRET
    );

    assert.equal(response.status, 201);
    assert.equal(String(createdStory.ownerId), userId);
    assert.deepEqual(createdStory.audienceIds, [contactId]);
    assert.equal(createdStory.caption, "A private moment");
    const expiresAt = new Date(createdStory.expiresAt).getTime();
    assert.ok(expiresAt >= before + 24 * 60 * 60 * 1000);
    assert.ok(expiresAt <= Date.now() + 24 * 60 * 60 * 1000);
  } finally {
    AuditLog.create = originals.auditCreate;
    Connection.find = originals.connectionFind;
    MediaAsset.findOne = originals.mediaFindOne;
    Session.findOne = originals.sessionFindOne;
    Story.create = originals.storyCreate;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});

test("a story cannot be retrieved by someone outside its audience", async () => {
  const originals = {
    connectionExists: Connection.exists,
    mediaFindOne: MediaAsset.findOne,
    sessionFindOne: Session.findOne,
    storyFindOne: Story.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const ownerId = "507f1f77bcf86cd799439012";
  const storyId = "507f1f77bcf86cd799439014";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  Connection.exists = async () => {
    throw new Error("Audience check must happen before the trusted-contact lookup");
  };
  MediaAsset.findOne = () => {
    throw new Error("Audience check must happen before reading story media");
  };
  Story.findOne = () => {
    const story = {
      _id: storyId,
      ownerId: { _id: ownerId, displayName: "Story owner", accountStatus: "active" },
      audienceIds: ["507f1f77bcf86cd799439015"]
    };
    return { populate: async () => story };
  };

  try {
    const response = await request(app)
      .get(`/api/stories/${storyId}`)
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET));
    assert.equal(response.status, 404);
    assert.equal(response.body.error, "Story not found");
  } finally {
    Connection.exists = originals.connectionExists;
    MediaAsset.findOne = originals.mediaFindOne;
    Session.findOne = originals.sessionFindOne;
    Story.findOne = originals.storyFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
