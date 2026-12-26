const express = require("express");
const mongoose = require("mongoose");
const { requireAuth } = require("../middlewares/auth");
const { User, AuditLog, MediaAsset, Connection } = require("../src/models");
const { resolveStorageKey } = require("../src/config/storage");
const { asyncRoute, httpError } = require("../utils/http");
const { redirectAuthorizedAsset } = require("../src/services/cloudinaryMediaStorage");

const router = express.Router();
router.use(requireAuth);

router.get("/me", asyncRoute(async (req, res) => {
  res.json({
    id: String(req.user._id),
    displayName: req.user.displayName,
    email: req.user.email,
    profilePhotoId: req.user.profilePhotoId ? String(req.user.profilePhotoId) : null,
    storageUsed: req.user.storageUsed,
    storageQuota: req.user.storageQuota,
    emailPreferences: req.user.emailPreferences
  });
}));

router.patch("/me", asyncRoute(async (req, res) => {
  if (req.body.displayName !== undefined) {
    const displayName = String(req.body.displayName).trim();
    if (!displayName || displayName.length > 80) throw httpError(400, "A valid display name is required");
    req.user.displayName = displayName;
  }
  if (Object.prototype.hasOwnProperty.call(req.body, "profilePhotoId")) {
    if (req.body.profilePhotoId === null) {
      req.user.profilePhotoId = null;
    } else {
      if (!mongoose.isValidObjectId(req.body.profilePhotoId)) throw httpError(400, "A valid profile photograph is required");
      const photo = await MediaAsset.findOne({
        _id: req.body.profilePhotoId,
        ownerId: req.user._id,
        deletedAt: null
      }).select("_id");
      if (!photo) throw httpError(404, "Profile photograph not found");
      req.user.profilePhotoId = photo._id;
    }
  }
  if (req.body.emailPreferences !== undefined) {
    const preferences = req.body.emailPreferences;
    if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) {
      throw httpError(400, "Email preferences must be an object");
    }
    for (const key of Object.keys(preferences)) {
      if (!["activityDigest", "inactivityReminder"].includes(key) || typeof preferences[key] !== "boolean") {
        throw httpError(400, "Email preferences contain an unsupported setting");
      }
      req.user.emailPreferences[key] = preferences[key];
    }
  }
  await req.user.save();
  if (mongoose.connection.readyState === 1) {
    await AuditLog.create({
      actorId: req.user._id,
      action: "account.profile.update",
      resourceType: "User",
      resourceId: req.user._id,
      metadata: {
        displayNameUpdated: req.body.displayName !== undefined,
        profilePhotoUpdated: Object.prototype.hasOwnProperty.call(req.body, "profilePhotoId"),
        emailPreferencesUpdated: req.body.emailPreferences !== undefined
      }
    }).catch(error => console.error("Could not record profile update audit event", error.message));
  }
  res.json({
    id: String(req.user._id),
    displayName: req.user.displayName,
    email: req.user.email,
    profilePhotoId: req.user.profilePhotoId ? String(req.user.profilePhotoId) : null,
    emailPreferences: req.user.emailPreferences
  });
}));

router.post("/me/onboarding-tour/complete", asyncRoute(async (req, res) => {
  await User.updateOne(
    { _id: req.user._id, onboardingTourPending: true },
    { $set: { onboardingTourPending: false } }
  );
  res.json({ completed: true });
}));

router.get("/:id/profile-photo", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Profile photograph not found");
  const isSelf = String(req.user._id) === req.params.id;
  const profileUser = await User.findById(req.params.id).select("profilePhotoId accountStatus");
  if (!profileUser || profileUser.accountStatus !== "active" || !profileUser.profilePhotoId) {
    throw httpError(404, "Profile photograph not found");
  }
  if (!isSelf) {
    const connection = await Connection.exists({
      status: "accepted",
      $or: [
        { userA: req.user._id, userB: profileUser._id },
        { userA: profileUser._id, userB: req.user._id }
      ]
    });
    if (!connection) throw httpError(404, "Profile photograph not found");
  }
  const photo = await MediaAsset.findOne({
    _id: profileUser.profilePhotoId,
    ownerId: profileUser._id,
    deletedAt: null
  }).select("+thumbnailKey +cloudinaryPublicId storageProvider");
  if (!photo) throw httpError(404, "Profile photograph not found");
  if (redirectAuthorizedAsset(res, photo, "thumbnail")) return;
  const file = resolveStorageKey(photo.thumbnailKey);
  res.set({
    "Content-Type": "image/webp",
    "Cache-Control": "private, no-cache, max-age=0, must-revalidate",
    "X-Content-Type-Options": "nosniff"
  });
  res.sendFile(file);
}));

router.delete("/me", asyncRoute(async (req, res) => {
  req.user.accountStatus = "suspended";
  await req.user.save();
  await AuditLog.create({ actorId: req.user._id, action: "account.deletion_requested", resourceType: "User", resourceId: req.user._id });
  res.status(204).end();
}));

module.exports = router;