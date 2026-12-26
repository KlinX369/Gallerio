const express = require("express");
const mongoose = require("mongoose");
const multer = require("multer");
const crypto = require("crypto");
const fs = require("fs");
const { requireAuth } = require("../middlewares/auth");
const { Album, AlbumMember, AlbumItem, AlbumComment, MediaAsset, AuditLog, ConsentRecord, Connection, Notification, User } = require("../src/models");
const { authorizeAlbumAction } = require("../src/services/mediaAuthorization");
const { deleteAlbumComments } = require("../src/services/albumVoiceComments");
const { resolveStorageKey, removeStoredFile } = require("../src/config/storage");
const { asyncRoute, httpError } = require("../utils/http");
const { notifyAlbumViewers } = require("../src/services/albumActivityNotifications");

const router = express.Router();
router.use(requireAuth);

const voiceMimeTypes = new Map([
  ["audio/webm", "webm"],
  ["audio/ogg", "ogg"],
  ["audio/mp4", "m4a"],
  ["audio/mpeg", "mp3"],
  ["audio/wav", "wav"],
  ["audio/x-wav", "wav"],
  ["audio/aac", "aac"]
]);
const voiceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter(req, file, callback) {
    if (voiceMimeTypes.has(file.mimetype.split(";")[0].toLowerCase())) return callback(null, true);
    callback(httpError(415, "Choose a supported audio recording"));
  }
});

function parseVoiceComment(req, res, next) {
  voiceUpload.single("audio")(req, res, error => {
    if (error instanceof multer.MulterError) {
      return next(httpError(error.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Voice comment upload rejected"));
    }
    if (error) return next(error);
    next();
  });
}

router.post("/", asyncRoute(async (req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name || name.length > 120) throw httpError(400, "A valid album name is required");
  let coverPhotoId = null;
  if (req.body.coverPhotoId) {
    if (!mongoose.isValidObjectId(req.body.coverPhotoId)) throw httpError(400, "A valid cover photograph is required");
    const cover = await MediaAsset.findOne({ _id: req.body.coverPhotoId, ownerId: req.user._id, deletedAt: null });
    if (!cover) throw httpError(400, "The album cover must be a photograph in your library");
    coverPhotoId = cover._id;
  }
  const album = await Album.create({ ownerId: req.user._id, name, description: String(req.body.description || "").slice(0, 1000), type: req.body.type === "collaborative" ? "collaborative" : "private", coverPhotoId });
  await AuditLog.create({ actorId: req.user._id, action: "album.created", resourceType: "Album", resourceId: album._id });
  res.status(201).json({ album: { id: String(album._id), name: album.name, description: album.description, type: album.type, coverPhotoId: album.coverPhotoId ? String(album.coverPhotoId) : null, createdAt: album.createdAt } });
}));

router.get("/", asyncRoute(async (req, res) => {
  const owned = await Album.find({ ownerId: req.user._id }).sort({ createdAt: -1 });
  const memberships = await AlbumMember.find({
    userId: req.user._id,
    status: "active",
    $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
  }).select("albumId permissions role expiresAt");
  const shared = await Album.find({ _id: { $in: memberships.map(m => m.albumId) } });
  const membershipByAlbum = new Map(memberships.map(member => [String(member.albumId), member]));
  res.json({
    owned: owned.map(album => ({ id: String(album._id), name: album.name, description: album.description, type: album.type, coverPhotoId: album.coverPhotoId ? String(album.coverPhotoId) : null })),
    shared: shared.map(album => {
      const membership = membershipByAlbum.get(String(album._id));
      return {
        id: String(album._id),
        name: album.name,
        description: album.description,
        type: album.type,
        coverPhotoId: album.coverPhotoId ? String(album.coverPhotoId) : null,
        role: membership.role,
        permissions: membership.permissions,
        expiresAt: membership.expiresAt
      };
    })
  });
}));

router.get("/:id", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Album not found");
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "view" });
  const album = await Album.findById(req.params.id);
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 24);
  if (!Number.isInteger(page) || page < 1 || page > 1000000) throw httpError(400, "A valid album page is required");
  if (!Number.isInteger(limit) || limit < 1 || limit > 48) throw httpError(400, "Album page size must be between 1 and 48");
  const [result] = await AlbumItem.aggregate([
    { $match: { albumId: album._id } },
    {
      $lookup: {
        from: MediaAsset.collection.name,
        localField: "assetId",
        foreignField: "_id",
        as: "asset"
      }
    },
    { $unwind: "$asset" },
    { $match: { "asset.deletedAt": null } },
    {
      $facet: {
        items: [
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 1,
              assetId: "$asset._id",
              ownerId: "$asset.ownerId",
              originalName: "$asset.originalName",
              size: "$asset.size",
              width: "$asset.width",
              height: "$asset.height",
              createdAt: "$createdAt"
            }
          }
        ],
        total: [{ $count: "count" }]
      }
    }
  ]);
  const total = result?.total[0]?.count || 0;
  const activeItems = result?.items || [];
  res.json({
    album: { id: String(album._id), name: album.name, description: album.description, type: album.type, coverPhotoId: album.coverPhotoId ? String(album.coverPhotoId) : null },
    page,
    limit,
    total,
    pages: Math.max(1, Math.ceil(total / limit)),
    items: activeItems.map(item => ({
      id: String(item._id),
      assetId: String(item.assetId),
      ownerId: String(item.ownerId),
      originalName: item.originalName,
      size: item.size,
      width: item.width,
      height: item.height,
      createdAt: item.createdAt
    }))
  });
}));

router.get("/:id/download", asyncRoute(async (req, res) => {
  const album = await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "download" });
  const { ZipArchive } = require("archiver");
  const items = await AlbumItem.find({ albumId: album._id }).select("assetId").lean();
  const assets = await MediaAsset.find({
    _id: { $in: items.map(item => item.assetId) },
    deletedAt: null
  }).select("originalName +storageKey").lean();
  const archive = new ZipArchive({ zlib: { level: 6 } });
  const usedNames = new Set();
  res.set({
    "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${album.name}.zip`)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff"
  });
  archive.on("error", error => {
    console.error("Could not create an album archive", error.name || "Error");
    res.destroy(error);
  });
  archive.pipe(res);
  assets.forEach((asset, index) => {
    const parsedName = String(asset.originalName || `photograph-${index + 1}.webp`)
      .split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, "_");
    const name = `${String(index + 1).padStart(4, "0")}-${parsedName}`;
    if (usedNames.has(name)) return;
    usedNames.add(name);
    archive.file(resolveStorageKey(asset.storageKey), { name });
  });
  void archive.finalize().catch(error => {
    console.error("Could not finalize an album archive", error.name || "Error");
    res.destroy(error);
  });
}));

router.patch("/:id", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "manage" });
  const album = await Album.findById(req.params.id);
  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim();
    if (!name || name.length > 120) throw httpError(400, "A valid album name is required");
    album.name = name;
  }
  if (req.body.description !== undefined) {
    const description = String(req.body.description);
    if (description.length > 1000) throw httpError(400, "Album description must be 1000 characters or fewer");
    album.description = description;
  }
  if (req.body.coverPhotoId !== undefined) {
    if (req.body.coverPhotoId === null || req.body.coverPhotoId === "") {
      album.coverPhotoId = null;
    } else {
      if (!mongoose.isValidObjectId(req.body.coverPhotoId)) throw httpError(400, "A valid cover photograph is required");
      const cover = await MediaAsset.findOne({ _id: req.body.coverPhotoId, ownerId: req.user._id, deletedAt: null });
      if (!cover) throw httpError(400, "The album cover must be a photograph in your library");
      album.coverPhotoId = cover._id;
    }
  }
  await album.save();
  res.json({ album: { id: String(album._id), name: album.name, description: album.description, type: album.type, coverPhotoId: album.coverPhotoId ? String(album.coverPhotoId) : null } });
}));

router.delete("/:id", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "manage" });
  await AlbumItem.deleteMany({ albumId: req.params.id });
  await deleteAlbumComments({ albumId: req.params.id });
  await AlbumMember.deleteMany({ albumId: req.params.id });
  await Album.findByIdAndDelete(req.params.id);
  await AuditLog.create({ actorId: req.user._id, action: "album.deleted", resourceType: "Album", resourceId: req.params.id });
  res.status(204).end();
}));

router.delete("/:id/leave", asyncRoute(async (req, res) => {
  const member = await AlbumMember.findOneAndUpdate(
    { albumId: req.params.id, userId: req.user._id, status: "active" },
    { $set: { status: "revoked", revokedAt: new Date() } },
    { new: true }
  );
  if (!member) throw httpError(404, "Shared album access not found");
  await ConsentRecord.updateMany(
    { resourceType: "Album", resourceId: req.params.id, userId: member.invitedBy, recipientId: req.user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  await AuditLog.create({ actorId: req.user._id, action: "album.access.left", resourceType: "AlbumMember", resourceId: member._id });
  res.status(204).end();
}));

router.post("/:id/share", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "manage" });
  if (!mongoose.isValidObjectId(req.body.userId)) throw httpError(400, "A valid contact is required");
  if (String(req.body.userId) === String(req.user._id)) throw httpError(400, "You already own this album");
  const connection = await Connection.findOne({
    status: "accepted",
    $or: [
      { userA: req.user._id, userB: req.body.userId },
      { userA: req.body.userId, userB: req.user._id }
    ]
  });
  if (!connection) throw httpError(403, "Albums can only be shared with a trusted contact");
  const permission = {
    view: true,
    upload: Boolean(req.body.permissions?.upload),
    download: Boolean(req.body.permissions?.download),
    comment: Boolean(req.body.permissions?.comment),
    invite: false,
    manage: false
  };
  const expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;
  if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date())) throw httpError(400, "Expiration must be a future date");
  const member = await AlbumMember.findOneAndUpdate(
    { albumId: req.params.id, userId: req.body.userId },
    { $set: { role: req.body.role === "contributor" ? "contributor" : "viewer", permissions: permission, status: "active", invitedBy: req.user._id, grantedAt: new Date(), expiresAt, revokedAt: null } },
    { upsert: true, new: true, runValidators: true }
  );
  const album = await Album.findById(req.params.id).select("name");
  const owner = await User.findById(req.user._id).select("displayName");
  await Notification.create({
    userId: req.body.userId,
    type: "album_shared",
    title: "An album was shared with you",
    message: `${owner.displayName} shared “${album.name}” with you.`,
    resourceType: "Album",
    resourceId: req.params.id
  });
  await ConsentRecord.create({ userId: req.user._id, resourceType: "Album", resourceId: req.params.id, recipientId: req.body.userId, purpose: "album_share", permissions: permission });
  await AuditLog.create({ actorId: req.user._id, action: "album.shared", resourceType: "Album", resourceId: req.params.id, metadata: { recipientId: req.body.userId } });
  res.status(201).json({ member: { id: String(member._id), userId: String(member.userId), role: member.role, permissions: member.permissions, expiresAt: member.expiresAt } });
}));

router.get("/:id/members", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "manage" });
  const members = await AlbumMember.find({ albumId: req.params.id }).populate("userId", "displayName email profilePhotoId");
  res.json({ members: members.map(member => ({ id: String(member._id), userId: String(member.userId._id), displayName: member.userId.displayName, profilePhotoId: member.userId.profilePhotoId ? String(member.userId.profilePhotoId) : null, role: member.role, permissions: member.permissions, status: member.status, expiresAt: member.expiresAt })) });
}));

router.patch("/:id/members/:memberId", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "manage" });
  if (!mongoose.isValidObjectId(req.params.memberId)) throw httpError(404, "Member not found");
  const member = await AlbumMember.findOne({ _id: req.params.memberId, albumId: req.params.id });
  if (!member) throw httpError(404, "Member not found");
  if (req.body.permissions !== undefined) {
    if (!req.body.permissions || typeof req.body.permissions !== "object" || Array.isArray(req.body.permissions)) {
      throw httpError(400, "Invalid album permissions");
    }
    for (const key of ["view", "upload", "download", "comment"]) {
      if (req.body.permissions[key] === undefined) continue;
      if (typeof req.body.permissions[key] !== "boolean") throw httpError(400, "Album permissions must be boolean values");
      if (key === "view" && !req.body.permissions.view) throw httpError(400, "View permission is required for album access");
      member.set(`permissions.${key}`, req.body.permissions[key]);
    }
    member.set("permissions.invite", false);
    member.set("permissions.manage", false);
  }
  if (req.body.role !== undefined) {
    if (!["viewer", "contributor"].includes(req.body.role)) throw httpError(400, "Invalid album member role");
    member.role = req.body.role;
  }
  if (req.body.status && ["active", "revoked", "expired"].includes(req.body.status)) member.status = req.body.status;
  if (req.body.expiresAt !== undefined) {
    const expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;
    if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date())) throw httpError(400, "Expiration must be a future date");
    member.expiresAt = expiresAt;
  }
  if (member.status === "active" && member.expiresAt && member.expiresAt <= new Date()) {
    throw httpError(400, "An expired album permission cannot be reactivated");
  }
  if (member.status === "revoked") member.revokedAt = new Date();
  await member.save();
  await AuditLog.create({ actorId: req.user._id, action: "album.permissions.changed", resourceType: "AlbumMember", resourceId: member._id });
  res.json({ member: { id: String(member._id), permissions: member.permissions, status: member.status, expiresAt: member.expiresAt } });
}));

router.delete("/:id/members/:memberId", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "manage" });
  if (!mongoose.isValidObjectId(req.params.memberId)) throw httpError(404, "Member not found");
  const member = await AlbumMember.findOneAndUpdate({ _id: req.params.memberId, albumId: req.params.id }, { $set: { status: "revoked", revokedAt: new Date() } }, { new: true });
  if (!member) throw httpError(404, "Member not found");
  await AuditLog.create({ actorId: req.user._id, action: "album.access.revoked", resourceType: "AlbumMember", resourceId: member._id });
  res.status(204).end();
}));

router.post("/:id/items", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "upload" });
  if (!mongoose.isValidObjectId(req.body.assetId)) throw httpError(400, "Valid asset id required");
  const asset = await MediaAsset.findById(req.body.assetId);
  if (!asset) throw httpError(404, "Media not found");
  if (String(asset.ownerId) !== String(req.user._id)) throw httpError(403, "Media does not belong to you");
  const alreadyAdded = await AlbumItem.exists({ albumId: req.params.id, assetId: asset._id });
  const item = await AlbumItem.findOneAndUpdate({ albumId: req.params.id, assetId: asset._id }, { $setOnInsert: { addedBy: req.user._id, caption: String(req.body.caption || "").slice(0, 1000) } }, { upsert: true, new: true });
  if (!alreadyAdded) {
    await notifyAlbumViewers({
      albumId: req.params.id,
      actorId: req.user._id,
      type: "album_photo_added",
      title: "A new photograph was added",
      message: "A trusted contact added a photograph",
      resourceType: "Album",
      resourceId: req.params.id
    });
  }
  res.status(201).json({ item: { id: String(item._id), assetId: String(asset._id) } });
}));

router.get("/:id/items", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "view" });
  const items = await AlbumItem.find({ albumId: req.params.id }).sort({ createdAt: -1 }).limit(100).populate({ path: "assetId", match: { deletedAt: null } });
  res.json({
    items: items.filter(item => item.assetId).map(item => ({
      id: String(item._id),
      assetId: String(item.assetId._id),
      ownerId: String(item.assetId.ownerId),
      originalName: item.assetId.originalName,
      size: item.assetId.size,
      width: item.assetId.width,
      height: item.assetId.height,
      createdAt: item.createdAt
    }))
  });
}));

router.get("/:id/comments", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "view" });
  if (!mongoose.isValidObjectId(req.query.assetId)) throw httpError(400, "A valid photograph id is required");
  const item = await AlbumItem.findOne({ albumId: req.params.id, assetId: req.query.assetId })
    .populate({ path: "assetId", match: { deletedAt: null } });
  if (!item?.assetId) throw httpError(404, "Photograph not found in this album");
  const comments = await AlbumComment.find({ albumId: req.params.id, assetId: req.query.assetId })
    .sort({ createdAt: 1 })
    .populate("authorId", "displayName profilePhotoId");
  res.json({
    comments: comments.map(comment => ({
      id: String(comment._id),
      authorId: String(comment.authorId._id),
      authorName: comment.authorId.displayName,
      authorPhotoId: comment.authorId.profilePhotoId ? String(comment.authorId.profilePhotoId) : null,
      body: comment.body,
      audioMimeType: comment.audioMimeType || null,
      audioUrl: comment.audioMimeType ? `/api/albums/${req.params.id}/comments/${comment._id}/audio` : null,
      createdAt: comment.createdAt
    }))
  });
}));

router.post("/:id/comments", parseVoiceComment, asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "comment" });
  if (!mongoose.isValidObjectId(req.body.assetId)) throw httpError(400, "A valid photograph id is required");
  const body = String(req.body.body || "").trim();
  if ((!body && !req.file) || body.length > 1000) throw httpError(400, "Add text or a voice recording to your comment");
  const item = await AlbumItem.findOne({ albumId: req.params.id, assetId: req.body.assetId })
    .populate({ path: "assetId", match: { deletedAt: null } });
  if (!item?.assetId) throw httpError(404, "Photograph not found in this album");
  let audioKey = null;
  let audioMimeType = null;
  if (req.file) {
    audioMimeType = req.file.mimetype.split(";")[0].toLowerCase();
    audioKey = `voice-comments/${crypto.randomUUID()}.${voiceMimeTypes.get(audioMimeType)}`;
    await fs.promises.writeFile(resolveStorageKey(audioKey), req.file.buffer, { mode: 0o600 });
  }
  let comment;
  try {
    comment = await AlbumComment.create({
      albumId: req.params.id,
      assetId: req.body.assetId,
      authorId: req.user._id,
      body,
      audioKey,
      audioMimeType,
      audioSize: req.file?.size || null
    });
  } catch (error) {
    if (audioKey) {
      try {
        await removeStoredFile(audioKey);
      } catch (cleanupError) {
        console.error("Could not clean up an incomplete voice comment", cleanupError.name || "Error");
      }
    }
    throw error;
  }
  await notifyAlbumViewers({
    albumId: req.params.id,
    actorId: req.user._id,
    type: "album_comment",
    title: "New album comment",
    message: "A trusted contact commented on a photograph",
    resourceType: "AlbumComment",
    resourceId: comment._id
  });
  await comment.populate("authorId", "displayName profilePhotoId");
  res.status(201).json({
    comment: {
      id: String(comment._id),
      authorId: String(comment.authorId._id),
      authorName: comment.authorId.displayName,
      authorPhotoId: comment.authorId.profilePhotoId ? String(comment.authorId.profilePhotoId) : null,
      body: comment.body,
      audioMimeType: comment.audioMimeType || null,
      audioUrl: comment.audioMimeType ? `/api/albums/${req.params.id}/comments/${comment._id}/audio` : null,
      createdAt: comment.createdAt
    }
  });
}));

router.get("/:id/comments/:commentId/audio", asyncRoute(async (req, res, next) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "view" });
  if (!mongoose.isValidObjectId(req.params.commentId)) throw httpError(404, "Voice comment not found");
  const query = AlbumComment.findOne({ _id: req.params.commentId, albumId: req.params.id });
  const comment = await (typeof query.select === "function" ? query.select("+audioKey") : query);
  if (!comment?.audioKey || !comment.audioMimeType) throw httpError(404, "Voice comment not found");
  res.set({
    "Content-Type": comment.audioMimeType,
    "Content-Disposition": "inline",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.sendFile(resolveStorageKey(comment.audioKey), error => {
    if (error) next(error);
  });
}));

router.delete("/:id/comments/:commentId", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "view" });
  if (!mongoose.isValidObjectId(req.params.commentId)) throw httpError(404, "Comment not found");
  const query = AlbumComment.findOne({ _id: req.params.commentId, albumId: req.params.id });
  const comment = await (typeof query.select === "function" ? query.select("+audioKey") : query);
  if (!comment) throw httpError(404, "Comment not found");
  const album = await Album.findById(req.params.id).select("ownerId");
  if (String(comment.authorId) !== String(req.user._id) && String(album.ownerId) !== String(req.user._id)) {
    throw httpError(403, "Only the author or album owner may delete this comment");
  }
  await comment.deleteOne();
  if (comment.audioKey) await removeStoredFile(comment.audioKey);
  res.status(204).end();
}));

router.delete("/:id/items/:itemId", asyncRoute(async (req, res) => {
  await authorizeAlbumAction({ userId: req.user._id, albumId: req.params.id, permission: "manage" });
  if (!mongoose.isValidObjectId(req.params.itemId)) throw httpError(404, "Album item not found");
  const item = await AlbumItem.findOneAndDelete({ _id: req.params.itemId, albumId: req.params.id });
  if (!item) throw httpError(404, "Album item not found");
  await deleteAlbumComments({ albumId: req.params.id, assetId: item.assetId });
  await AuditLog.create({ actorId: req.user._id, action: "album.item.removed", resourceType: "AlbumItem", resourceId: item._id });
  res.status(204).end();
}));

module.exports = router;
