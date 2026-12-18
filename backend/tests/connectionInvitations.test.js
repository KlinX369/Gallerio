const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { Connection, Invitation, Notification, AuditLog } = require("../src/models");
const { acceptInvitation, findPendingInvitation } = require("../src/services/connectionInvitations");

test("invitation token is bound to the invited email", async () => {
  const originalFindOne = Invitation.findOne;
  const token = "a".repeat(64);
  const invitation = {
    recipientEmail: "person@example.com",
    expiresAt: new Date(Date.now() + 60_000)
  };
  let queriedHash;
  Invitation.findOne = async query => {
    queriedHash = query.tokenHash;
    return invitation;
  };
  try {
    assert.equal(await findPendingInvitation(token, "PERSON@example.com"), invitation);
    assert.equal(queriedHash, crypto.createHash("sha256").update(token).digest("hex"));
    await assert.rejects(
      findPendingInvitation(token, "other@example.com"),
      error => error.status === 403
    );
  } finally {
    Invitation.findOne = originalFindOne;
  }
});

test("unverified accounts cannot accept a trusted-contact invitation", async () => {
  await assert.rejects(
    acceptInvitation({}, { _id: "recipient", emailVerifiedAt: null }),
    error => error.status === 403 && /verify your email/i.test(error.message)
  );
});

test("verified recipients accept invitations and create a trusted connection", async () => {
  const originals = {
    find: Connection.find,
    findOne: Connection.findOne,
    findOneAndUpdate: Connection.findOneAndUpdate,
    notificationCreate: Notification.create,
    auditCreate: AuditLog.create
  };
  const invitation = {
    inviterId: "inviter",
    status: "pending",
    async save() { this.saved = true; }
  };
  let connectionQuery;
  Connection.findOne = async () => null;
  Connection.findOneAndUpdate = async query => {
    connectionQuery = query;
    return { _id: "connection", acceptedAt: new Date() };
  };
  Notification.create = async value => value;
  AuditLog.create = async value => value;
  try {
    const connection = await acceptInvitation(invitation, {
      _id: "recipient",
      emailVerifiedAt: new Date(),
      displayName: "Recipient"
    });
    assert.equal(String(connection._id), "connection");
    assert.equal(connectionQuery.userA, "inviter");
    assert.equal(connectionQuery.userB, "recipient");
    assert.equal(invitation.status, "accepted");
    assert.equal(invitation.saved, true);
  } finally {
    Connection.find = originals.find;
    Connection.findOne = originals.findOne;
    Connection.findOneAndUpdate = originals.findOneAndUpdate;
    Notification.create = originals.notificationCreate;
    AuditLog.create = originals.auditCreate;
  }
});
