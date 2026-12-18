const crypto = require("crypto");
const { Connection, Invitation, Notification, AuditLog } = require("../models");
const { httpError } = require("../../utils/http");

function hashInvitationToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function findPendingInvitation(token, email) {
  if (typeof token !== "string" || token.length < 32 || token.length > 256) {
    throw httpError(400, "Invitation link is invalid or expired");
  }
  const invitation = await Invitation.findOne({ tokenHash: hashInvitationToken(token), status: "pending" });
  if (!invitation || invitation.expiresAt <= new Date()) throw httpError(400, "Invitation link is invalid or expired");
  if (invitation.recipientEmail !== String(email || "").trim().toLowerCase()) {
    throw httpError(403, "This invitation was sent to a different email address");
  }
  return invitation;
}

async function acceptInvitation(invitation, user) {
  if (!user.emailVerifiedAt) throw httpError(403, "Verify your email address before accepting this invitation");

  const [userA, userB] = [String(invitation.inviterId), String(user._id)].sort();
  const existing = await Connection.findOne({ userA, userB });
  if (existing?.status === "blocked") throw httpError(403, "This trusted-contact relationship is blocked");
  const connection = await Connection.findOneAndUpdate(
    { userA, userB },
    { $set: { initiatedBy: invitation.inviterId, status: "accepted", acceptedAt: new Date() } },
    { upsert: true, new: true }
  );
  invitation.status = "accepted";
  invitation.acceptedAt = new Date();
  await invitation.save();
  await Notification.create({
    userId: invitation.inviterId,
    type: "connection",
    title: "Trusted contact accepted",
    message: `${user.displayName} accepted your trusted-contact invitation.`,
    resourceType: "Connection",
    resourceId: connection._id
  });
  await AuditLog.create({
    actorId: user._id,
    action: "connection.accepted",
    resourceType: "Connection",
    resourceId: connection._id
  });
  return connection;
}

module.exports = { findPendingInvitation, acceptInvitation };
