const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const {
  AuditLog,
  CircleMember,
  CircleMoment,
  MediaAsset,
  Session,
  User
} = require("../src/models");

const userId = "507f1f77bcf86cd799439012";
const circleId = "507f1f77bcf86cd799439018";
const momentId = "507f1f77bcf86cd799439019";
const mediaId = "507f1f77bcf86cd799439020";

function authCookie(secret) {
  const token = jwt.sign({ sub: userId, jti: "moment-session" }, secret, { issuer: "gallerio" });
  return `gallerio_session=${token}; gallerio_csrf=moment-csrf`;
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
  Session.findOne = async () => ({ _id: "moment-session" });
  return () => {
    User.findById = originals.userFindById;
    Session.findOne = originals.sessionFindOne;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  };
}

function activeMembership() {
  return {
    role: "member",
    circleId: { _id: circleId, name: "Family", description: "", ownerId: "owner", timeZone: "UTC" }
  };
}

function membershipQuery(value) {
  return { populate: async () => value };
}

test("circle members can share text and owned photographs as private Moments", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    memberFind: CircleMember.find,
    mediaFind: MediaAsset.find,
    momentCreate: CircleMoment.create,
    auditCreate: AuditLog.create
  };
  const asset = {
    _id: mediaId,
    originalName: "family.webp",
    width: 1200,
    height: 800,
    size: 54000
  };
  let created;
  CircleMember.findOne = () => membershipQuery(activeMembership());
  CircleMember.find = () => ({ select: async () => [] });
  MediaAsset.find = () => ({ select: async () => [asset] });
  CircleMoment.create = async value => {
    created = value;
    return { _id: momentId, ...value, createdAt: new Date("2026-01-02T03:04:05.000Z") };
  };
  AuditLog.create = async value => value;
  try {
    const response = await request(app)
      .post(`/api/circles/${circleId}/moments`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(process.env.JWT_SECRET))
      .set("x-csrf-token", "moment-csrf")
      .send({ text: "A favorite day", mediaIds: [mediaId] });
    assert.equal(response.status, 201);
    assert.equal(response.body.moment.text, "A favorite day");
    assert.equal(response.body.moment.author.displayName, "Circle Member");
    assert.deepEqual(response.body.moment.media, [{
      id: mediaId,
      originalName: "family.webp",
      width: 1200,
      height: 800,
      size: 54000
    }]);
    assert.equal(String(created.circleId), circleId);
    assert.equal(String(created.authorId), userId);
    assert.deepEqual(created.mediaIds, [mediaId]);
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    CircleMember.find = originals.memberFind;
    MediaAsset.find = originals.mediaFind;
    CircleMoment.create = originals.momentCreate;
    AuditLog.create = originals.auditCreate;
    restoreAuth();
  }
});

test("non-members cannot create circle Moments", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    momentCreate: CircleMoment.create
  };
  CircleMember.findOne = () => membershipQuery(null);
  CircleMoment.create = async () => { throw new Error("Non-members must not create Moments"); };
  try {
    const response = await request(app)
      .post(`/api/circles/${circleId}/moments`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(process.env.JWT_SECRET))
      .set("x-csrf-token", "moment-csrf")
      .send({ text: "Private" });
    assert.equal(response.status, 404);
    assert.equal(response.body.error, "Circle not found");
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    CircleMoment.create = originals.momentCreate;
    restoreAuth();
  }
});

test("Moments cannot attach photographs outside the author's active library", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    mediaFind: MediaAsset.find,
    momentCreate: CircleMoment.create
  };
  CircleMember.findOne = () => membershipQuery(activeMembership());
  MediaAsset.find = () => ({ select: async () => [] });
  CircleMoment.create = async () => { throw new Error("Foreign photographs must not be attached"); };
  try {
    const response = await request(app)
      .post(`/api/circles/${circleId}/moments`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(process.env.JWT_SECRET))
      .set("x-csrf-token", "moment-csrf")
      .send({ mediaIds: [mediaId] });
    assert.equal(response.status, 400);
    assert.match(response.body.error, /active library/i);
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    MediaAsset.find = originals.mediaFind;
    CircleMoment.create = originals.momentCreate;
    restoreAuth();
  }
});

test("circle Moment feed is paginated and returns only safe author and image metadata", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    momentFind: CircleMoment.find,
    momentCount: CircleMoment.countDocuments
  };
  const createdAt = new Date("2026-01-02T03:04:05.000Z");
  const row = {
    _id: momentId,
    authorId: { _id: userId, displayName: "Circle Member", profilePhotoId: null },
    text: "A favorite day",
    mediaIds: [{ _id: mediaId, originalName: "family.webp", width: 1200, height: 800, size: 54000 }],
    createdAt
  };
  CircleMember.findOne = () => membershipQuery(activeMembership());
  CircleMoment.countDocuments = async () => 1;
  CircleMoment.find = () => ({
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    populate() { return this; },
    then(resolve, reject) { return Promise.resolve([row]).then(resolve, reject); }
  });
  try {
    const response = await request(app)
      .get(`/api/circles/${circleId}/moments?page=1&limit=10`)
      .set("Cookie", authCookie(process.env.JWT_SECRET));
    assert.equal(response.status, 200);
    assert.equal(response.body.total, 1);
    assert.equal(response.body.page, 1);
    assert.deepEqual(response.body.moments[0].author, {
      userId,
      displayName: "Circle Member",
      profilePhotoId: null
    });
    assert.deepEqual(response.body.moments[0].media[0], {
      id: mediaId,
      originalName: "family.webp",
      width: 1200,
      height: 800,
      size: 54000
    });
    assert.equal("storageKey" in response.body.moments[0].media[0], false);
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    CircleMoment.find = originals.momentFind;
    CircleMoment.countDocuments = originals.momentCount;
    restoreAuth();
  }
});
