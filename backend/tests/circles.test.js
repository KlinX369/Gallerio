const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const {
  AuditLog,
  Circle,
  CircleInvitation,
  CircleMember,
  Notification,
  Session,
  User
} = require("../src/models");
const {
  acceptCircleInvitation,
  findPendingCircleInvitation
} = require("../src/services/circleInvitations");
const authService = require("../utils/authService");

function authCookie(userId, secret) {
  const token = jwt.sign({ sub: userId, jti: "circle-session" }, secret, { issuer: "gallerio" });
  return `gallerio_session=${token}; gallerio_csrf=circle-csrf`;
}

test("circle invitation tokens are hashed, expire, and are bound to the invited email", async () => {
  const originalFindOne = CircleInvitation.findOne;
  const token = "b".repeat(64);
  const invitation = {
    recipientEmail: "person@example.com",
    expiresAt: new Date(Date.now() + 60_000)
  };
  let queriedHash;
  CircleInvitation.findOne = async query => {
    queriedHash = query.tokenHash;
    return invitation;
  };
  try {
    assert.equal(await findPendingCircleInvitation(token, "PERSON@example.com"), invitation);
    assert.equal(queriedHash, crypto.createHash("sha256").update(token).digest("hex"));
    await assert.rejects(
      findPendingCircleInvitation(token, "other@example.com"),
      error => error.status === 403
    );
    await assert.rejects(
      findPendingCircleInvitation("short", "person@example.com"),
      error => error.status === 400
    );
  } finally {
    CircleInvitation.findOne = originalFindOne;
  }
});

test("unverified accounts cannot join a circle with an invitation", async () => {
  const originalCircleFindById = Circle.findById;
  Circle.findById = () => {
    throw new Error("Circle lookup must not happen before email verification");
  };
  try {
    await assert.rejects(
      acceptCircleInvitation({}, { _id: "recipient", emailVerifiedAt: null }),
      error => error.status === 403 && /verify your email/i.test(error.message)
    );
  } finally {
    Circle.findById = originalCircleFindById;
  }
});

test("verified invitation acceptance activates membership and notifies the inviter", async () => {
  const originals = {
    circleFindById: Circle.findById,
    membershipFindOneAndUpdate: CircleMember.findOneAndUpdate,
    notificationCreate: Notification.create,
    auditCreate: AuditLog.create
  };
  const circle = { _id: "507f1f77bcf86cd799439018", name: "Family", ownerId: "507f1f77bcf86cd799439011" };
  const memberId = "507f1f77bcf86cd799439012";
  const invitation = {
    circleId: circle._id,
    inviterId: circle.ownerId,
    recipientEmail: "member@example.com",
    async save() { this.saved = true; }
  };
  let membershipUpdate;
  let notification;
  Circle.findById = () => ({ select: async () => circle });
  CircleMember.findOneAndUpdate = async (...args) => {
    membershipUpdate = args;
    return { _id: "membership", role: "member", status: "active" };
  };
  Notification.create = async value => { notification = value; return value; };
  AuditLog.create = async value => value;
  try {
    const result = await acceptCircleInvitation(invitation, {
      _id: "507f1f77bcf86cd799439012",
      emailVerifiedAt: new Date(),
      displayName: "Member"
    });
    assert.equal(result.circle, circle);
    assert.equal(invitation.status, "accepted");
    assert.equal(String(invitation.acceptedBy), memberId);
    assert.equal(invitation.saved, true);
    assert.equal(String(membershipUpdate[0].circleId), circle._id);
    assert.equal(String(membershipUpdate[0].userId), memberId);
    assert.equal(membershipUpdate[1].$set.role, "member");
    assert.equal(membershipUpdate[1].$set.status, "active");
    assert.ok(membershipUpdate[1].$set.joinedAt instanceof Date);
    assert.equal(notification.userId, invitation.inviterId);
    assert.equal(notification.resourceId, circle._id);
  } finally {
    Circle.findById = originals.circleFindById;
    CircleMember.findOneAndUpdate = originals.membershipFindOneAndUpdate;
    Notification.create = originals.notificationCreate;
    AuditLog.create = originals.auditCreate;
  }
});

test("email verification accepts its separately scoped circle invitation token", async () => {
  const originals = {
    userFindOne: User.findOne,
    circleInvitationFindOne: CircleInvitation.findOne,
    circleFindById: Circle.findById,
    membershipFindOneAndUpdate: CircleMember.findOneAndUpdate,
    notificationCreate: Notification.create,
    auditCreate: AuditLog.create
  };
  const verificationToken = "c".repeat(64);
  const circleToken = "d".repeat(64);
  const user = {
    _id: "507f1f77bcf86cd799439012",
    email: "member@example.com",
    displayName: "Member",
    emailVerifiedAt: null,
    async save() {}
  };
  const circle = { _id: "507f1f77bcf86cd799439018", name: "Family" };
  const invitation = {
    circleId: circle._id,
    inviterId: "507f1f77bcf86cd799439011",
    recipientEmail: user.email,
    async save() { this.saved = true; }
  };
  User.findOne = () => ({ select: async () => user });
  CircleInvitation.findOne = async () => invitation;
  Circle.findById = () => ({ select: async () => circle });
  CircleMember.findOneAndUpdate = async () => ({ role: "member", status: "active" });
  Notification.create = async value => value;
  AuditLog.create = async value => value;
  try {
    const result = await authService.verifyEmail(verificationToken, null, circleToken);
    assert.equal(result.verified, true);
    assert.equal(result.circleInvitationAccepted, true);
    assert.ok(user.emailVerifiedAt instanceof Date);
    assert.equal(invitation.status, "accepted");
  } finally {
    User.findOne = originals.userFindOne;
    CircleInvitation.findOne = originals.circleInvitationFindOne;
    Circle.findById = originals.circleFindById;
    CircleMember.findOneAndUpdate = originals.membershipFindOneAndUpdate;
    Notification.create = originals.notificationCreate;
    AuditLog.create = originals.auditCreate;
  }
});

test("creating a circle records its owner membership and chosen time zone", async () => {
  const originals = {
    circleCreate: Circle.create,
    circleDeleteOne: Circle.deleteOne,
    memberCreate: CircleMember.create,
    auditCreate: AuditLog.create,
    userFindById: User.findById,
    sessionFindOne: Session.findOne,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, email: "owner@example.com", emailVerifiedAt: new Date(), accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  const circle = {
    _id: "507f1f77bcf86cd799439018",
    ownerId: userId,
    name: "Family",
    description: "Our private moments",
    timeZone: "America/New_York",
    createdAt: new Date()
  };
  let ownerMembership;
  Circle.create = async values => ({ ...circle, ...values });
  CircleMember.create = async values => { ownerMembership = values; return values; };
  Circle.deleteOne = async () => ({ deletedCount: 1 });
  AuditLog.create = async value => value;
  try {
    const response = await request(app)
      .post("/api/circles")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET))
      .set("x-csrf-token", "circle-csrf")
      .send({ name: "Family", description: "Our private moments", timeZone: "America/New_York" });
    assert.equal(response.status, 201);
    assert.equal(response.body.circle.name, "Family");
    assert.equal(response.body.circle.timeZone, "America/New_York");
    assert.equal(ownerMembership.role, "owner");
    assert.equal(String(ownerMembership.userId), userId);
  } finally {
    Circle.create = originals.circleCreate;
    Circle.deleteOne = originals.circleDeleteOne;
    CircleMember.create = originals.memberCreate;
    AuditLog.create = originals.auditCreate;
    User.findById = originals.userFindById;
    Session.findOne = originals.sessionFindOne;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});

test("invalid circle time zones are rejected before creating a circle", async () => {
  const originals = {
    circleCreate: Circle.create,
    userFindById: User.findById,
    sessionFindOne: Session.findOne,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, emailVerifiedAt: new Date(), accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  Circle.create = async () => { throw new Error("A circle must not be created for an invalid time zone"); };
  try {
    const response = await request(app)
      .post("/api/circles")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET))
      .set("x-csrf-token", "circle-csrf")
      .send({ name: "Family", timeZone: "Not/A_Timezone" });
    assert.equal(response.status, 400);
    assert.match(response.body.error, /time zone/i);
  } finally {
    Circle.create = originals.circleCreate;
    User.findById = originals.userFindById;
    Session.findOne = originals.sessionFindOne;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});

test("circle invite email contains a single-use token bound to the exact recipient", async () => {
  const nodemailer = require("nodemailer");
  const envKeys = ["JWT_SECRET", "SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM"];
  const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  const originals = {
    transportCreate: nodemailer.createTransport,
    circleFindOne: Circle.findOne,
    invitationExists: CircleInvitation.exists,
    invitationCreate: CircleInvitation.create,
    memberExists: CircleMember.exists,
    userFindById: User.findById,
    userFindOne: User.findOne,
    sessionFindOne: Session.findOne,
    auditCreate: AuditLog.create
  };
  const userId = "507f1f77bcf86cd799439011";
  const circleId = "507f1f77bcf86cd799439018";
  const circle = { _id: circleId, ownerId: userId, name: "Family" };
  let invitationValues;
  let sentMessage;
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  process.env.SMTP_HOST = "smtp.example.test";
  process.env.SMTP_PORT = "587";
  process.env.SMTP_SECURE = "false";
  process.env.SMTP_USER = "sender@example.test";
  process.env.SMTP_PASSWORD = "test-password";
  process.env.MAIL_FROM = "Gallerio <sender@example.test>";
  nodemailer.createTransport = () => ({
    sendMail: async message => { sentMessage = message; },
    verify: async () => true
  });
  Circle.findOne = async () => circle;
  User.findById = async () => ({ _id: userId, displayName: "Owner", email: "owner@example.test", emailVerifiedAt: new Date(), accountStatus: "active" });
  User.findOne = () => ({ select: async () => null });
  CircleMember.exists = async () => false;
  CircleInvitation.exists = async () => false;
  Session.findOne = async () => ({ _id: "session" });
  CircleInvitation.create = async values => {
    invitationValues = values;
    return { _id: "507f1f77bcf86cd799439019", ...values };
  };
  AuditLog.create = async value => value;
  try {
    const response = await request(app)
      .post(`/api/circles/${circleId}/invitations`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET))
      .set("x-csrf-token", "circle-csrf")
      .send({ email: "Person@example.test" });
    assert.equal(response.status, 201);
    assert.equal(sentMessage.to, "person@example.test");
    const linkText = sentMessage.text.match(/https?:\/\/\S+/)?.[0];
    assert.ok(linkText);
    const link = new URL(linkText);
    const token = new URLSearchParams(link.hash.slice(1).split("?")[1]).get("circleInvite");
    assert.equal(token.length, 64);
    assert.equal(invitationValues.recipientEmail, "person@example.test");
    assert.equal(invitationValues.tokenHash, crypto.createHash("sha256").update(token).digest("hex"));
    assert.equal("token" in response.body.invitation, false);
  } finally {
    nodemailer.createTransport = originals.transportCreate;
    Circle.findOne = originals.circleFindOne;
    CircleInvitation.exists = originals.invitationExists;
    CircleInvitation.create = originals.invitationCreate;
    CircleMember.exists = originals.memberExists;
    User.findById = originals.userFindById;
    User.findOne = originals.userFindOne;
    Session.findOne = originals.sessionFindOne;
    AuditLog.create = originals.auditCreate;
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  }
});

test("only the circle owner can create member invitations", async () => {
  const originals = {
    circleFindOne: Circle.findOne,
    invitationCreate: CircleInvitation.create,
    userFindById: User.findById,
    sessionFindOne: Session.findOne,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439012";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, email: "member@example.test", emailVerifiedAt: new Date(), accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  Circle.findOne = async () => null;
  CircleInvitation.create = async () => { throw new Error("Non-owners must not create invitations"); };
  try {
    const response = await request(app)
      .post("/api/circles/507f1f77bcf86cd799439018/invitations")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET))
      .set("x-csrf-token", "circle-csrf")
      .send({ email: "person@example.test" });
    assert.equal(response.status, 404);
    assert.equal(response.body.error, "Circle not found");
  } finally {
    Circle.findOne = originals.circleFindOne;
    CircleInvitation.create = originals.invitationCreate;
    User.findById = originals.userFindById;
    Session.findOne = originals.sessionFindOne;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});

test("non-members cannot discover circle details", async () => {
  const originals = {
    membershipFindOne: CircleMember.findOne,
    userFindById: User.findById,
    sessionFindOne: Session.findOne,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  CircleMember.findOne = () => ({ populate: async () => null });
  try {
    const response = await request(app)
      .get("/api/circles/507f1f77bcf86cd799439018")
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET));
    assert.equal(response.status, 404);
    assert.equal(response.body.error, "Circle not found");
  } finally {
    CircleMember.findOne = originals.membershipFindOne;
    User.findById = originals.userFindById;
    Session.findOne = originals.sessionFindOne;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
