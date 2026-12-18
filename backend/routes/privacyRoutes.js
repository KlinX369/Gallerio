const express = require("express");
const mongoose = require("mongoose");
const { requireAuth } = require("../middlewares/auth");
const { ConsentRecord, AuditLog, AlbumMember } = require("../src/models");
const { asyncRoute, httpError } = require("../utils/http");

const router = express.Router();
router.use(requireAuth);

router.get("/overview", asyncRoute(async (req, res) => {
  const activeMembership = {
    status: "active",
    $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
  };
  const [consents, activeShares, sharedWithMe] = await Promise.all([
    ConsentRecord.countDocuments({ userId: req.user._id, revokedAt: null }),
    AlbumMember.countDocuments({ ...activeMembership, invitedBy: req.user._id }),
    AlbumMember.countDocuments({ ...activeMembership, userId: req.user._id })
  ]);
  res.json({ overview: { activeShares, sharedWithMe, recordedConsents: consents, metadataPolicy: "location_removed" } });
}));

router.get("/access-history", asyncRoute(async (req, res) => {
  const events = await AuditLog.find({
    $or: [
      { actorId: req.user._id },
      { "metadata.recipientId": req.user._id }
    ]
  }).sort({ createdAt: -1 }).limit(100);
  res.json({ events: events.map(event => ({ id: String(event._id), action: event.action, resourceType: event.resourceType, createdAt: event.createdAt })) });
}));

router.get("/permissions", asyncRoute(async (req, res) => {
  const consents = await ConsentRecord.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(100);
  const permissions = await Promise.all(consents.map(async consent => {
    const member = consent.resourceType === "Album" && consent.recipientId
      ? await AlbumMember.findOne({
        albumId: consent.resourceId,
        userId: consent.recipientId,
        invitedBy: req.user._id
      }).select("_id")
      : null;
    return {
      id: String(consent._id),
      resourceType: consent.resourceType,
      resourceId: consent.resourceId ? String(consent.resourceId) : null,
      recipientId: consent.recipientId ? String(consent.recipientId) : null,
      memberId: member ? String(member._id) : null,
      purpose: consent.purpose,
      permissions: consent.permissions,
      grantedAt: consent.grantedAt,
      revokedAt: consent.revokedAt
    };
  }));
  res.json({ permissions });
}));

router.post("/revoke-access", asyncRoute(async (req, res) => {
  const memberId = req.body.memberId;
  if (!mongoose.isValidObjectId(memberId)) throw httpError(400, "A valid member id is required");
  const member = await AlbumMember.findOne({ _id: memberId });
  if (!member) throw httpError(404, "Sharing permission not found");
  const album = await require("../src/models").Album.findById(member.albumId);
  if (!album || String(album.ownerId) !== String(req.user._id)) throw httpError(403, "Permission denied");
  member.status = "revoked";
  member.revokedAt = new Date();
  await member.save();
  await ConsentRecord.updateMany({ resourceType: "Album", resourceId: album._id, recipientId: member.userId }, { $set: { revokedAt: new Date() } });
  await AuditLog.create({ actorId: req.user._id, action: "album.access.revoked", resourceType: "AlbumMember", resourceId: member._id });
  res.status(204).end();
}));

module.exports = router;
