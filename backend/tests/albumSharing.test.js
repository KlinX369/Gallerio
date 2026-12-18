const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { Album, AlbumMember, AuditLog, Connection, ConsentRecord, Notification, Session, User } = require("../src/models");

const ownerId = "507f1f77bcf86cd799439011";
const contactId = "507f1f77bcf86cd799439012";
const albumId = "507f1f77bcf86cd799439013";

function query(value) {
  return {
    select: async () => value,
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  };
}

function setupAuth() {
  const originals = {
    albumFindById: Album.findById,
    memberFindOne: AlbumMember.findOne,
    memberUpdate: AlbumMember.findOneAndUpdate,
    connectionFindOne: Connection.findOne,
    consentCreate: ConsentRecord.create,
    notificationCreate: Notification.create,
    auditCreate: AuditLog.create,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const secret = "album-sharing-test-secret-longer-than-thirty-two-bytes";
  process.env.JWT_SECRET = secret;
  const actor = { _id: ownerId, displayName: "Album Owner", accountStatus: "active" };
  let userLookups = 0;
  User.findById = () => {
    userLookups += 1;
    return userLookups === 1 ? Promise.resolve(actor) : query(actor);
  };
  Session.findOne = async () => ({ _id: "album-share-session" });
  Album.findById = () => query({ _id: albumId, ownerId, name: "Family album", description: "", type: "private" });
  AlbumMember.findOne = async () => null;
  const token = jwt.sign({ sub: ownerId, jti: "album-share-session" }, secret, { issuer: "gallerio" });
  const cookie = `gallerio_session=${token}; gallerio_csrf=album-share-csrf`;
  const restore = () => {
    Album.findById = originals.albumFindById;
    AlbumMember.findOne = originals.memberFindOne;
    AlbumMember.findOneAndUpdate = originals.memberUpdate;
    Connection.findOne = originals.connectionFindOne;
    ConsentRecord.create = originals.consentCreate;
    Notification.create = originals.notificationCreate;
    AuditLog.create = originals.auditCreate;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  };
  return { cookie, restore };
}

test("album access can be granted only to an accepted trusted contact", async () => {
  const { cookie, restore } = setupAuth();
  const originals = {
    memberUpdate: AlbumMember.findOneAndUpdate,
    connectionFindOne: Connection.findOne,
    consentCreate: ConsentRecord.create,
    notificationCreate: Notification.create,
    auditCreate: AuditLog.create
  };
  let savedMember;
  AlbumMember.findOneAndUpdate = async (filter, update) => {
    savedMember = { filter, update };
    return { _id: "member-1", userId: contactId, role: "contributor", permissions: update.$set.permissions, expiresAt: null };
  };
  Connection.findOne = async queryValue => {
    assert.equal(queryValue.status, "accepted");
    return { _id: "connection-1" };
  };
  ConsentRecord.create = async value => value;
  Notification.create = async value => value;
  AuditLog.create = async value => value;

  try {
    const response = await request(app)
      .post(`/api/albums/${albumId}/share`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", "album-share-csrf")
      .send({ userId: contactId, role: "contributor", permissions: { upload: true, download: false, comment: true } });
    assert.equal(response.status, 201);
    assert.equal(String(savedMember.filter.userId), contactId);
    assert.equal(savedMember.update.$set.permissions.view, true);
    assert.equal(savedMember.update.$set.permissions.upload, true);
    assert.equal(savedMember.update.$set.permissions.download, false);
  } finally {
    AlbumMember.findOneAndUpdate = originals.memberUpdate;
    Connection.findOne = originals.connectionFindOne;
    ConsentRecord.create = originals.consentCreate;
    Notification.create = originals.notificationCreate;
    AuditLog.create = originals.auditCreate;
    restore();
  }
});

test("untrusted accounts cannot receive album access", async () => {
  const { cookie, restore } = setupAuth();
  const originals = {
    memberUpdate: AlbumMember.findOneAndUpdate,
    connectionFindOne: Connection.findOne
  };
  Connection.findOne = async () => null;
  AlbumMember.findOneAndUpdate = async () => { throw new Error("Untrusted users must not receive album access"); };
  try {
    const response = await request(app)
      .post(`/api/albums/${albumId}/share`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", "album-share-csrf")
      .send({ userId: contactId });
    assert.equal(response.status, 403);
  } finally {
    AlbumMember.findOneAndUpdate = originals.memberUpdate;
    Connection.findOne = originals.connectionFindOne;
    restore();
  }
});
