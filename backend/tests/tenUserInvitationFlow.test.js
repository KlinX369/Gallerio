const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const request = require("supertest");

const originalEnv = {};
const testEnv = {
  JWT_SECRET: "gallerio-invitation-smoke-secret-long-enough",
  FRONTEND_ORIGINS: "http://localhost:5173",
  ADMIN_EMAIL: "user0@example.test",
  EMAIL: "smoke@example.test",
  EMAIL_APP_PASSWORD: "not-a-real-password",
  MAIL_FROM: "smoke@example.test"
};
for (const [key, value] of Object.entries(testEnv)) {
  originalEnv[key] = process.env[key];
  process.env[key] = value;
}

const sentMessages = [];
const originalCreateTransport = nodemailer.createTransport;
nodemailer.createTransport = () => ({
  sendMail: async message => {
    sentMessages.push(message);
    return { messageId: `mock-message-${sentMessages.length}` };
  },
  verify: async () => true
});

const app = require("../src/app");
const { AuditLog, Connection, Invitation, Notification, Session, User } = require("../src/models");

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
    { sub: String(user._id), jti: `invite-session-${user.index}` },
    testEnv.JWT_SECRET,
    { issuer: "gallerio", algorithm: "HS256" }
  );
  return request(app)[method](url)
    .set("Cookie", `gallerio_session=${token}; gallerio_csrf=invite-csrf`)
    .set("Origin", "http://localhost:5173")
    .set("X-CSRF-Token", "invite-csrf");
}

test("ten dummy accounts send and accept trusted-contact invitations with email delivery mocked", async () => {
  const originals = {
    userFindById: User.findById,
    userFindOne: User.findOne,
    userUpdateOne: User.updateOne,
    sessionFindOne: Session.findOne,
    invitationCreate: Invitation.create,
    invitationFindOne: Invitation.findOne,
    invitationFindById: Invitation.findById,
    connectionFindOne: Connection.findOne,
    connectionFindOneAndUpdate: Connection.findOneAndUpdate,
    notificationCreate: Notification.create,
    auditCreate: AuditLog.create
  };
  const users = Array.from({ length: 10 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    index,
    displayName: `Invite Test ${index + 1}`,
    email: `user${index}@example.test`,
    emailVerifiedAt: new Date(),
    accountStatus: "active",
    lastActiveAt: new Date()
  }));
  const usersById = new Map(users.map(user => [String(user._id), user]));
  const invitations = new Map();
  const connections = new Map();
  const userPair = (first, second) => [String(first), String(second)].sort().join(":");
  sentMessages.length = 0;

  const cleanup = () => {
    User.findById = originals.userFindById;
    User.findOne = originals.userFindOne;
    User.updateOne = originals.userUpdateOne;
    Session.findOne = originals.sessionFindOne;
    Invitation.create = originals.invitationCreate;
    Invitation.findOne = originals.invitationFindOne;
    Invitation.findById = originals.invitationFindById;
    Connection.findOne = originals.connectionFindOne;
    Connection.findOneAndUpdate = originals.connectionFindOneAndUpdate;
    Notification.create = originals.notificationCreate;
    AuditLog.create = originals.auditCreate;
    nodemailer.createTransport = originalCreateTransport;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };

  try {
    User.findById = id => modelQuery(usersById.get(String(id)) || null);
    User.findOne = query => modelQuery(users.find(user => user.email === query.email) || null);
    User.updateOne = async () => ({ matchedCount: 1 });
    Session.findOne = async query => ({ _id: query.tokenId, tokenId: query.tokenId });
    Invitation.findOne = async query => {
      if (!query.tokenHash) return null;
      return Array.from(invitations.values()).find(invitation => invitation.tokenHash === query.tokenHash && invitation.status === query.status) || null;
    };
    Invitation.create = async values => {
      const invitation = {
        _id: new mongoose.Types.ObjectId(),
        ...values,
        status: "pending",
        async save() { return this; }
      };
      invitations.set(String(invitation._id), invitation);
      return invitation;
    };
    Invitation.findById = async id => invitations.get(String(id)) || null;
    Connection.findOne = async query => connections.get(userPair(query.userA, query.userB)) || null;
    Connection.findOneAndUpdate = async (query, update) => {
      const key = userPair(query.userA, query.userB);
      const connection = {
        _id: new mongoose.Types.ObjectId(),
        userA: query.userA,
        userB: query.userB,
        ...update.$set
      };
      connections.set(key, connection);
      return connection;
    };
    Notification.create = async value => value;
    AuditLog.create = async value => value;

    for (const recipient of users.slice(1)) {
      const invitationResponse = await requestAs(users[0], "post", "/api/connections/invite")
        .send({ email: recipient.email });
      assert.equal(invitationResponse.status, 201, invitationResponse.body.error);
      const invitationId = invitationResponse.body.invitation.id;
      assert.equal(invitationResponse.body.invitation.recipientEmail, recipient.email);

      const acceptanceResponse = await requestAs(recipient, "post", `/api/connections/${invitationId}/accept`)
        .send({});
      assert.equal(acceptanceResponse.status, 200, acceptanceResponse.body.error);
      assert.ok(acceptanceResponse.body.connection.id);
      assert.equal(invitations.get(invitationId).status, "accepted");
    }

    assert.equal(sentMessages.length, 9);
    assert.equal(new Set(sentMessages.map(message => message.to)).size, 9);
    assert.ok(sentMessages.every(message => message.subject.includes("invited to Gallerio")));
    assert.equal(connections.size, 9);
  } finally {
    cleanup();
  }
});
