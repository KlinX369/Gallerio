const express = require("express");
const crypto = require("crypto");
const mongoose = require("mongoose");
const rateLimit = require("express-rate-limit");
const { requireAuth } = require("../middlewares/auth");
const { Connection, Invitation, User, AlbumMember, ConsentRecord, AuditLog } = require("../src/models");
const { sendEmail } = require("../utils/sendEmail");
const { getFrontendUrl } = require("../utils/urls");
const { findPendingInvitation, acceptInvitation } = require("../src/services/connectionInvitations");
const { asyncRoute, httpError } = require("../utils/http");

const router = express.Router();
router.use(requireAuth);
const inviteLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true });

function pair(a, b) {
  const ids = [String(a), String(b)].sort();
  return { userA: ids[0], userB: ids[1] };
}

async function revokeSharedAlbumsBetween(userA, userB) {
  const grants = await AlbumMember.find({
    status: "active",
    $or: [
      { invitedBy: userA, userId: userB },
      { invitedBy: userB, userId: userA }
    ]
  }).select("_id albumId userId invitedBy");
  if (!grants.length) return;
  const revokedAt = new Date();
  await AlbumMember.updateMany(
    { _id: { $in: grants.map(grant => grant._id) } },
    { $set: { status: "revoked", revokedAt } }
  );
  await Promise.all(grants.map(grant => ConsentRecord.updateMany({
    resourceType: "Album",
    resourceId: grant.albumId,
    userId: grant.invitedBy,
    recipientId: grant.userId,
    revokedAt: null
  }, { $set: { revokedAt } })));
}

router.get("/", asyncRoute(async (req, res) => {
  const connections = await Connection.find({
    $or: [{ userA: req.user._id }, { userB: req.user._id }],
    status: "accepted"
  }).populate("userA userB", "displayName email profilePhotoId");
  res.json({
    connections: connections.map(connection => {
      const other = String(connection.userA._id) === String(req.user._id) ? connection.userB : connection.userA;
      return {
        id: String(connection._id),
        userId: String(other._id),
        displayName: other.displayName,
        email: other.email,
        profilePhotoId: other.profilePhotoId ? String(other.profilePhotoId) : null,
        acceptedAt: connection.acceptedAt
      };
    })
  });
}));

router.get("/sent", asyncRoute(async (req, res) => {
  const invitations = await Invitation.find({
    inviterId: req.user._id,
    status: "pending",
    expiresAt: { $gt: new Date() }
  }).sort({ createdAt: -1 });
  res.json({
    invitations: invitations.map(invitation => ({
      id: String(invitation._id),
      recipientEmail: invitation.recipientEmail,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt
    }))
  });
}));

router.post("/invite", inviteLimiter, asyncRoute(async (req, res) => {
  const recipientEmail = String(req.body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail) || recipientEmail.length > 254) {
    throw httpError(400, "A valid recipient email is required");
  }
  if (recipientEmail === String(req.user.email).toLowerCase()) throw httpError(400, "You cannot invite yourself");

  const recipient = await User.findOne({ email: recipientEmail }).select("_id");
  if (recipient) {
    const existing = await Connection.findOne(pair(req.user._id, recipient._id));
    if (existing?.status === "blocked") throw httpError(403, "This trusted-contact relationship is blocked");
    if (existing && existing.status !== "removed") throw httpError(409, "A trusted contact relationship already exists or is pending");
  }
  const pendingInvitation = await Invitation.findOne({
    inviterId: req.user._id,
    recipientEmail,
    status: "pending",
    expiresAt: { $gt: new Date() }
  });
  if (pendingInvitation) throw httpError(409, "An invitation to this email is already pending");

  const token = crypto.randomBytes(32).toString("hex");
  const invitation = await Invitation.create({
    inviterId: req.user._id,
    recipientEmail,
    tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  });
  const invitationPath = recipient
    ? `#invite=${encodeURIComponent(token)}`
    : `#register?invite=${encodeURIComponent(token)}`;
  const invitationUrl = `${getFrontendUrl(req.get("origin"))}/${invitationPath}`;

  try {
    await sendEmail({
      to: recipientEmail,
      subject: "You have been invited to Gallerio",
      text: `${req.user.displayName} invited you to become a trusted contact on Gallerio.\n\nOpen this link to sign in or create an account with this email address: ${invitationUrl}\n\nYou must verify your email before the invitation can be accepted. This invitation expires in 7 days.`
    });
  } catch (error) {
    await Invitation.deleteOne({ _id: invitation._id });
    throw httpError(503, "The invitation email could not be sent. Check email delivery settings and try again.");
  }

  await AuditLog.create({
    actorId: req.user._id,
    action: "connection.invitation.created",
    resourceType: "Invitation",
    resourceId: invitation._id
  });
  res.status(201).json({
    invitation: {
      id: String(invitation._id),
      recipientEmail: invitation.recipientEmail,
      expiresAt: invitation.expiresAt
    }
  });
}));

router.get("/pending", asyncRoute(async (req, res) => {
  const invitations = await Invitation.find({
    recipientEmail: String(req.user.email).toLowerCase(),
    status: "pending",
    expiresAt: { $gt: new Date() }
  }).populate("inviterId", "displayName email");
  res.json({
    invitations: invitations.map(invitation => ({
      id: String(invitation._id),
      inviterName: invitation.inviterId.displayName,
      inviterEmail: invitation.inviterId.email,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt
    }))
  });
}));

router.post("/accept-token", asyncRoute(async (req, res) => {
  const invitation = await findPendingInvitation(req.body.token, req.user.email);
  const connection = await acceptInvitation(invitation, req.user);
  res.json({ connection: { id: String(connection._id), acceptedAt: connection.acceptedAt } });
}));

router.post("/:id/accept", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Invitation not found");
  const invitation = await Invitation.findById(req.params.id);
  if (!invitation || invitation.status !== "pending" || invitation.expiresAt <= new Date()) {
    throw httpError(404, "Invitation not found or expired");
  }
  if (invitation.recipientEmail !== String(req.user.email).toLowerCase()) throw httpError(403, "Invitation is for another account");
  const connection = await acceptInvitation(invitation, req.user);
  res.json({ connection: { id: String(connection._id), acceptedAt: connection.acceptedAt } });
}));

router.post("/:id/decline", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Invitation not found");
  const invitation = await Invitation.findOneAndUpdate({
    _id: req.params.id,
    recipientEmail: String(req.user.email).toLowerCase(),
    status: "pending"
  }, { $set: { status: "declined" } }, { new: true });
  if (!invitation) throw httpError(404, "Invitation not found");
  await AuditLog.create({ actorId: req.user._id, action: "connection.invitation.declined", resourceType: "Invitation", resourceId: invitation._id });
  res.status(204).end();
}));

router.delete("/invitations/:id", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Pending invitation not found");
  const invitation = await Invitation.findOneAndUpdate({
    _id: req.params.id,
    inviterId: req.user._id,
    status: "pending"
  }, { $set: { status: "cancelled" } }, { new: true });
  if (!invitation) throw httpError(404, "Pending invitation not found");
  await AuditLog.create({ actorId: req.user._id, action: "connection.invitation.cancelled", resourceType: "Invitation", resourceId: invitation._id });
  res.status(204).end();
}));

router.delete("/:id", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Connection not found");
  const connection = await Connection.findOne({
    _id: req.params.id,
    $or: [{ userA: req.user._id }, { userB: req.user._id }]
  });
  if (!connection) throw httpError(404, "Connection not found");
  connection.status = "removed";
  await connection.save();
  await revokeSharedAlbumsBetween(connection.userA, connection.userB);
  await AuditLog.create({ actorId: req.user._id, action: "connection.removed", resourceType: "Connection", resourceId: connection._id });
  res.status(204).end();
}));

router.post("/:id/block", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Connection not found");
  const connection = await Connection.findOne({
    _id: req.params.id,
    $or: [{ userA: req.user._id }, { userB: req.user._id }]
  });
  if (!connection) throw httpError(404, "Connection not found");
  connection.status = "blocked";
  await connection.save();
  await revokeSharedAlbumsBetween(connection.userA, connection.userB);
  await AuditLog.create({ actorId: req.user._id, action: "connection.blocked", resourceType: "Connection", resourceId: connection._id });
  res.status(204).end();
}));

module.exports = router;
