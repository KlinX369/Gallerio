const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const {
  AuditLog,
  CircleMember,
  CircleMoment,
  CircleMomentReply,
  MediaAsset,
  Session,
  User
} = require("../src/models");

const userId = "507f1f77bcf86cd799439012";
const circleId = "507f1f77bcf86cd799439018";
const momentId = "507f1f77bcf86cd799439019";
const mediaId = "507f1f77bcf86cd799439020";
const replyId = "507f1f77bcf86cd799439023";

function authCookie(secret) {
  const token = jwt.sign({ sub: userId, jti: "moment-reply-session" }, secret, { issuer: "gallerio" });
  return `gallerio_session=${token}; gallerio_csrf=moment-reply-csrf`;
}

function setupAuth() {
  const originals = {
    userFindById: User.findById,
    sessionFindOne: Session.findOne,
    jwtSecret: process.env.JWT_SECRET
  };
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({
    _id: userId,
    email: "member@example.test",
    emailVerifiedAt: new Date(),
    displayName: "Circle Member",
    accountStatus: "active"
  });
  Session.findOne = async () => ({ _id: "moment-reply-session" });
  return () => {
    User.findById = originals.userFindById;
    Session.findOne = originals.sessionFindOne;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  };
}

function membershipQuery(value, role = "member") {
  return {
    populate: async () => value && ({
      role,
      circleId: { _id: circleId, name: "Family", description: "", ownerId: "owner", timeZone: "UTC" }
    })
  };
}

test("circle members can reply with text and their own photographs", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    memberFind: CircleMember.find,
    momentFindOne: CircleMoment.findOne,
    mediaFind: MediaAsset.find,
    replyCreate: CircleMomentReply.create,
    auditCreate: AuditLog.create
  };
  const asset = { _id: mediaId, originalName: "reply.webp", width: 900, height: 600, size: 42000 };
  let created;
  CircleMember.findOne = () => membershipQuery(true);
  CircleMember.find = () => ({ select: async () => [] });
  CircleMoment.findOne = () => ({ select: async () => ({ _id: momentId }) });
  MediaAsset.find = () => ({ select: async () => [asset] });
  CircleMomentReply.create = async value => {
    created = value;
    return { _id: replyId, ...value, createdAt: new Date("2026-01-02T03:04:05.000Z") };
  };
  AuditLog.create = async value => value;
  try {
    const response = await request(app)
      .post(`/api/circles/${circleId}/moments/${momentId}/replies`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(process.env.JWT_SECRET))
      .set("x-csrf-token", "moment-reply-csrf")
      .send({ text: "I remember this day!", mediaIds: [mediaId] });
    assert.equal(response.status, 201);
    assert.equal(response.body.reply.text, "I remember this day!");
    assert.equal(response.body.reply.author.displayName, "Circle Member");
    assert.equal(response.body.reply.media[0].originalName, "reply.webp");
    assert.equal(String(created.circleId), circleId);
    assert.equal(String(created.momentId), momentId);
    assert.deepEqual(created.mediaIds, [mediaId]);
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    CircleMember.find = originals.memberFind;
    CircleMoment.findOne = originals.momentFindOne;
    MediaAsset.find = originals.mediaFind;
    CircleMomentReply.create = originals.replyCreate;
    AuditLog.create = originals.auditCreate;
    restoreAuth();
  }
});

test("non-members cannot reply to a circle Moment", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    momentFindOne: CircleMoment.findOne,
    replyCreate: CircleMomentReply.create
  };
  CircleMember.findOne = () => membershipQuery(null);
  CircleMoment.findOne = async () => { throw new Error("Non-members must not look up Moments"); };
  CircleMomentReply.create = async () => { throw new Error("Non-members must not create replies"); };
  try {
    const response = await request(app)
      .post(`/api/circles/${circleId}/moments/${momentId}/replies`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(process.env.JWT_SECRET))
      .set("x-csrf-token", "moment-reply-csrf")
      .send({ text: "Not allowed" });
    assert.equal(response.status, 404);
    assert.equal(response.body.error, "Circle not found");
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    CircleMoment.findOne = originals.momentFindOne;
    CircleMomentReply.create = originals.replyCreate;
    restoreAuth();
  }
});

test("reply feed is scoped to an active Moment and returns safe author details", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    momentExists: CircleMoment.exists,
    replyFind: CircleMomentReply.find,
    replyCount: CircleMomentReply.countDocuments
  };
  const row = {
    _id: replyId,
    authorId: { _id: userId, displayName: "Circle Member", profilePhotoId: null },
    text: "A nice memory.",
    mediaIds: [],
    createdAt: new Date("2026-01-02T03:04:05.000Z")
  };
  CircleMember.findOne = () => membershipQuery(true);
  CircleMoment.exists = async filter => {
    assert.equal(String(filter._id), momentId);
    assert.equal(String(filter.circleId), circleId);
    assert.equal(filter.deletedAt, null);
    return true;
  };
  CircleMomentReply.countDocuments = async () => 1;
  CircleMomentReply.find = () => ({
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    populate() { return this; },
    then(resolve, reject) { return Promise.resolve([row]).then(resolve, reject); }
  });
  try {
    const response = await request(app)
      .get(`/api/circles/${circleId}/moments/${momentId}/replies?page=1&limit=10`)
      .set("Cookie", authCookie(process.env.JWT_SECRET));
    assert.equal(response.status, 200);
    assert.equal(response.body.total, 1);
    assert.deepEqual(response.body.replies[0].author, {
      userId,
      displayName: "Circle Member",
      profilePhotoId: null
    });
    assert.equal(response.body.replies[0].text, "A nice memory.");
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    CircleMoment.exists = originals.momentExists;
    CircleMomentReply.find = originals.replyFind;
    CircleMomentReply.countDocuments = originals.replyCount;
    restoreAuth();
  }
});

test("only reply authors or circle owners can delete a reply", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    replyFindOne: CircleMomentReply.findOne
  };
  CircleMember.findOne = () => membershipQuery(true);
  CircleMomentReply.findOne = async () => ({
    _id: replyId,
    authorId: "another-member",
    deletedAt: null,
    save: async () => {}
  });
  try {
    const response = await request(app)
      .delete(`/api/circles/${circleId}/moments/${momentId}/replies/${replyId}`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(process.env.JWT_SECRET))
      .set("x-csrf-token", "moment-reply-csrf");
    assert.equal(response.status, 404);
    assert.equal(response.body.error, "Reply not found");
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    CircleMomentReply.findOne = originals.replyFindOne;
    restoreAuth();
  }
});
