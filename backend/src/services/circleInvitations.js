const crypto = require("crypto");
const { Circle, CircleInvitation, CircleMember, Notification, AuditLog } = require("../models");
const { httpError } = require("../../utils/http");

function hashCircleInvitationToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function findPendingCircleInvitation(token, email) {
  if (typeof token !== "string" || token.length !== 64) {
    throw httpError(400, "Circle invitation link is invalid or expired");
  }
  const invitation = await CircleInvitation.findOne({
    tokenHash: hashCircleInvitationToken(token),
    status: "pending",
    expiresAt: { $gt: new Date() }
  });
  if (!invitation) throw httpError(400, "Circle invitation link is invalid or expired");
  if (invitation.recipientEmail !== String(email || "").trim().toLowerCase()) {
    throw httpError(403, "This circle invitation was sent to a different email address");
  }
  return invitation;
}

async function acceptCircleInvitation(invitation, user) {
  if (!user.emailVerifiedAt) throw httpError(403, "Verify your email address before joining this circle");
  const circle = await Circle.findById(invitation.circleId)
    .select("_id name description ownerId timeZone createdAt");
  if (!circle) throw httpError(404, "Circle invitation is no longer available");

  const membership = await CircleMember.findOneAndUpdate(
    { circleId: circle._id, userId: user._id },
    {
      $set: {
        role: "member",
        status: "active",
        invitedBy: invitation.inviterId,
        joinedAt: new Date(),
        removedAt: null
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  invitation.status = "accepted";
  invitation.acceptedBy = user._id;
  invitation.acceptedAt = new Date();
  await invitation.save();

  await Notification.create({
    userId: invitation.inviterId,
    type: "circle",
    title: "Circle invitation accepted",
    message: `${user.displayName} joined ${circle.name}.`,
    resourceType: "Circle",
    resourceId: circle._id
  });
  await AuditLog.create({
    actorId: user._id,
    action: "circle.invitation.accepted",
    resourceType: "Circle",
    resourceId: circle._id
  });

  return { circle, membership };
}

module.exports = {
  hashCircleInvitationToken,
  findPendingCircleInvitation,
  acceptCircleInvitation
};
