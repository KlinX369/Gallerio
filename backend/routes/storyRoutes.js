const express = require("express");
const mongoose = require("mongoose");
const rateLimit = require("express-rate-limit");
const { requireAuth } = require("../middlewares/auth");
const { AuditLog, Connection, MediaAsset, Story } = require("../src/models");
const { resolveStorageKey } = require("../src/config/storage");
const { asyncRoute, httpError } = require("../utils/http");
const { redirectAuthorizedAsset } = require("../src/services/cloudinaryMediaStorage");

const router = express.Router();
router.use(requireAuth);

const storyCreationLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: true });
const storyLifetimeMs = 24 * 60 * 60 * 1000;

function isViewedBy(story, userId) {
  return story.viewedBy.some(viewerId => String(viewerId) === String(userId));
}

function serializeStory(story, media, viewerId, isOwner) {
  const owner = story.ownerId;
  return {
    id: String(story._id),
    ownerId: String(owner._id || owner),
    ownerName: owner.displayName || "",
    ownerPhotoId: owner.profilePhotoId ? String(owner.profilePhotoId) : null,
    title: media.originalName,
    mediaId: String(media._id),
    caption: story.caption,
    createdAt: story.createdAt,
    expiresAt: story.expiresAt,
    isOwner,
    hasViewed: isOwner || isViewedBy(story, viewerId)
  };
}

async function findVisibleStory(storyId, userId) {
  if (!mongoose.isValidObjectId(storyId)) throw httpError(404, "Story not found");
  const story = await Story.findOne({ _id: storyId, expiresAt: { $gt: new Date() } })
    .populate("ownerId", "displayName profilePhotoId accountStatus");
  if (!story || !story.ownerId || story.ownerId.accountStatus !== "active") throw httpError(404, "Story not found");

  const ownerId = story.ownerId._id;
  const isOwner = String(ownerId) === String(userId);
  if (!isOwner) {
    const included = story.audienceIds.some(audienceId => String(audienceId) === String(userId));
    if (!included) throw httpError(404, "Story not found");
    const connection = await Connection.exists({
      status: "accepted",
      $or: [
        { userA: userId, userB: ownerId },
        { userA: ownerId, userB: userId }
      ]
    });
    if (!connection) throw httpError(404, "Story not found");
  }

  const media = await MediaAsset.findOne({
    _id: story.mediaId,
    ownerId,
    deletedAt: null
  }).select("+storageKey +thumbnailKey +cloudinaryPublicId storageProvider originalName");
  if (!media) throw httpError(404, "Story not found");
  return { story, media, isOwner };
}

router.get("/", asyncRoute(async (req, res) => {
  const connections = await Connection.find({
    $or: [{ userA: req.user._id }, { userB: req.user._id }],
    status: "accepted"
  }).select("userA userB");
  const trustedIds = connections.map(connection => (
    String(connection.userA) === String(req.user._id) ? connection.userB : connection.userA
  ));
  const stories = await Story.find({
    expiresAt: { $gt: new Date() },
    $or: [
      { ownerId: req.user._id },
      ...(trustedIds.length ? [{ ownerId: { $in: trustedIds }, audienceIds: req.user._id }] : [])
    ]
  }).sort({ createdAt: 1 })
    .populate("ownerId", "displayName profilePhotoId accountStatus")
    .populate({ path: "mediaId", match: { deletedAt: null }, select: "originalName" });

  res.json({
    stories: stories
      .filter(story => story.ownerId?.accountStatus === "active" && story.mediaId)
      .map(story => serializeStory(
        story,
        story.mediaId,
        req.user._id,
        String(story.ownerId._id) === String(req.user._id)
      ))
  });
}));

router.post("/", storyCreationLimiter, asyncRoute(async (req, res) => {
  const mediaId = req.body.mediaId;
  if (!mongoose.isValidObjectId(mediaId)) throw httpError(400, "A valid story photograph is required");
  if (!Array.isArray(req.body.audienceIds) || req.body.audienceIds.length === 0) {
    throw httpError(400, "Choose at least one trusted contact for this story");
  }
  if (req.body.audienceIds.length > 500 || req.body.audienceIds.some(id => !mongoose.isValidObjectId(id))) {
    throw httpError(400, "Choose a valid story audience");
  }
  const audienceIds = [...new Set(req.body.audienceIds.map(String))];
  if (audienceIds.some(id => id === String(req.user._id))) {
    throw httpError(400, "Stories can only be shared with trusted contacts");
  }
  const caption = String(req.body.caption || "").trim();
  if (caption.length > 1000) throw httpError(400, "Story captions must be 1000 characters or fewer");

  const [connections, media] = await Promise.all([
    Connection.find({
      $or: [{ userA: req.user._id }, { userB: req.user._id }],
      status: "accepted"
    }).select("userA userB"),
    MediaAsset.findOne({ _id: mediaId, ownerId: req.user._id, deletedAt: null }).select("_id")
  ]);
  if (!media) throw httpError(404, "Story photograph not found in your library");
  const trustedIds = new Set(connections.map(connection => (
    String(connection.userA) === String(req.user._id) ? String(connection.userB) : String(connection.userA)
  )));
  if (audienceIds.some(id => !trustedIds.has(id))) {
    throw httpError(403, "Stories can only be shared with accepted trusted contacts");
  }

  const story = await Story.create({
    ownerId: req.user._id,
    mediaId,
    caption,
    audienceIds,
    expiresAt: new Date(Date.now() + storyLifetimeMs)
  });
  await AuditLog.create({
    actorId: req.user._id,
    action: "story.created",
    resourceType: "Story",
    resourceId: story._id
  });
  res.status(201).json({ story: { id: String(story._id), expiresAt: story.expiresAt } });
}));

router.get("/:id/image", asyncRoute(async (req, res) => {
  const { story, media } = await findVisibleStory(req.params.id, req.user._id);
  const thumbnail = req.query.variant === "thumbnail";
  if (redirectAuthorizedAsset(res, media, thumbnail ? "thumbnail" : "content")) return;
  const file = resolveStorageKey(thumbnail ? media.thumbnailKey : media.storageKey);
  res.set({
    "Content-Type": "image/webp",
    "Cache-Control": "private, no-cache, max-age=0, must-revalidate",
    "X-Content-Type-Options": "nosniff"
  });
  res.sendFile(file);
}));

router.get("/:id", asyncRoute(async (req, res) => {
  const { story, media, isOwner } = await findVisibleStory(req.params.id, req.user._id);
  if (!isOwner) {
    await Story.updateOne(
      { _id: story._id, expiresAt: { $gt: new Date() } },
      { $addToSet: { viewedBy: req.user._id } }
    );
    story.viewedBy.push(req.user._id);
  }
  res.json({ story: serializeStory(story, media, req.user._id, isOwner) });
}));

router.delete("/:id", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Story not found");
  const story = await Story.findOneAndDelete({
    _id: req.params.id,
    ownerId: req.user._id,
    expiresAt: { $gt: new Date() }
  });
  if (!story) throw httpError(404, "Story not found");
  await AuditLog.create({
    actorId: req.user._id,
    action: "story.deleted",
    resourceType: "Story",
    resourceId: story._id
  });
  res.status(204).end();
}));

module.exports = router;
