const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { Call, Connection, Notification, Session, User } = require("../src/models");

const userId = "507f1f77bcf86cd799439011";
const contactId = "507f1f77bcf86cd799439012";
const callId = "507f1f77bcf86cd799439013";
const jwtSecret = "test-jwt-secret-longer-than-thirty-two-bytes";

function cookieFor(id) {
  const token = jwt.sign({ sub: id, jti: "call-test-session" }, jwtSecret, { issuer: "gallerio" });
  return `gallerio_session=${token}; gallerio_csrf=call-test-csrf`;
}

test("authenticated callers can start a call only with a trusted contact", async () => {
  const originals = {
    connectionFindOne: Connection.findOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    userFindOneAndUpdate: User.findOneAndUpdate,
    userUpdateMany: User.updateMany,
    callCreate: Call.create,
    callDeleteOne: Call.deleteOne,
    notificationCreate: Notification.create,
    jwtSecret: process.env.JWT_SECRET,
    frontendOrigins: process.env.FRONTEND_ORIGINS
  };
  const currentUser = { _id: userId, displayName: "Caller", email: "caller@example.com", accountStatus: "active" };
  const contact = { _id: contactId, displayName: "Contact", profilePhotoId: null, accountStatus: "active" };
  const call = {
    _id: callId,
    callerId: userId,
    calleeId: contactId,
    kind: "video",
    status: "setup",
    createdAt: new Date(),
    offer: { type: "offer", sdp: "valid offer" },
    async save() { this.status = "ringing"; }
  };
  process.env.JWT_SECRET = jwtSecret;
  process.env.FRONTEND_ORIGINS = "http://localhost:5173";
  User.findById = id => String(id) === userId
    ? Promise.resolve(currentUser)
    : { select: async () => contact };
  Session.findOne = async () => ({ _id: "call-test-session" });
  Connection.findOne = async () => ({ _id: "accepted-connection" });
  User.findOneAndUpdate = async ({ _id }) => ({ _id });
  User.updateMany = async () => ({ modifiedCount: 1 });
  Call.create = async () => call;
  Call.deleteOne = async () => ({ deletedCount: 1 });
  Notification.create = async () => ({});

  try {
    const response = await request(app)
      .post("/api/calls")
      .set("Cookie", cookieFor(userId))
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", "call-test-csrf")
      .send({ contactId, kind: "video", offer: { type: "offer", sdp: "valid offer" } });

    assert.equal(response.status, 201, response.body.error);
    assert.equal(response.body.call.id, callId);
    assert.equal(response.body.call.direction, "outgoing");
    assert.equal(response.body.call.peer.displayName, "Contact");
    assert.equal(response.body.call.offer, null);
    assert.equal(response.body.call.status, "ringing");
  } finally {
    Connection.findOne = originals.connectionFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    User.findOneAndUpdate = originals.userFindOneAndUpdate;
    User.updateMany = originals.userUpdateMany;
    Call.create = originals.callCreate;
    Call.deleteOne = originals.callDeleteOne;
    Notification.create = originals.notificationCreate;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    if (originals.frontendOrigins === undefined) delete process.env.FRONTEND_ORIGINS;
    else process.env.FRONTEND_ORIGINS = originals.frontendOrigins;
  }
});

test("calls cannot be created for non-trusted contacts", async () => {
  const originals = {
    connectionFindOne: Connection.findOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    callCreate: Call.create,
    jwtSecret: process.env.JWT_SECRET,
    frontendOrigins: process.env.FRONTEND_ORIGINS
  };
  process.env.JWT_SECRET = jwtSecret;
  process.env.FRONTEND_ORIGINS = "http://localhost:5173";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "call-test-session" });
  Connection.findOne = async () => null;
  Call.create = async () => { throw new Error("Untrusted call must not be persisted"); };

  try {
    const response = await request(app)
      .post("/api/calls")
      .set("Cookie", cookieFor(userId))
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", "call-test-csrf")
      .send({ contactId, kind: "audio", offer: { type: "offer", sdp: "valid offer" } });

    assert.equal(response.status, 403);
    assert.match(response.body.error, /trusted contacts/i);
  } finally {
    Connection.findOne = originals.connectionFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    Call.create = originals.callCreate;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
    if (originals.frontendOrigins === undefined) delete process.env.FRONTEND_ORIGINS;
    else process.env.FRONTEND_ORIGINS = originals.frontendOrigins;
  }
});

test("ICE configuration uses short-lived TURN credentials when shared-secret TURN is configured", async () => {
  const originals = {
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET,
    frontendOrigins: process.env.FRONTEND_ORIGINS,
    stunUrls: process.env.STUN_URLS,
    turnUrls: process.env.TURN_URLS,
    turnSecret: process.env.TURN_SHARED_SECRET
  };
  process.env.JWT_SECRET = jwtSecret;
  process.env.FRONTEND_ORIGINS = "http://localhost:5173";
  process.env.STUN_URLS = "stun:stun.example.test:3478";
  process.env.TURN_URLS = "turn:turn.example.test:3478?transport=udp";
  process.env.TURN_SHARED_SECRET = "test-turn-shared-secret";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "call-test-session" });

  try {
    const response = await request(app)
      .get("/api/calls/ice-servers")
      .set("Cookie", cookieFor(userId));

    assert.equal(response.status, 200);
    assert.equal(response.body.iceServers.length, 2);
    assert.equal(response.body.iceServers[0].urls[0], "stun:stun.example.test:3478");
    assert.match(response.body.iceServers[1].username, /^\d+:507f1f77bcf86cd799439011$/);
    assert.ok(response.body.iceServers[1].credential);
  } finally {
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    for (const [name, value] of Object.entries({
      JWT_SECRET: originals.jwtSecret,
      FRONTEND_ORIGINS: originals.frontendOrigins,
      STUN_URLS: originals.stunUrls,
      TURN_URLS: originals.turnUrls,
      TURN_SHARED_SECRET: originals.turnSecret
    })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
