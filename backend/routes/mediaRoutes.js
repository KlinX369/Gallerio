const express = require("express");
const mongoose = require("mongoose");
const multer = require("multer");
const sharp = require("sharp");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { requireAuth } = require("../middlewares/auth");
const { MediaAsset, AlbumItem, AlbumComment, MediaLike, PhotoWrap, User, AuditLog } = require("../src/models");
const { authorizeMediaAccess, authorizeAlbumAction } = require("../src/services/mediaAuthorization");
const { deleteAlbumComments } = require("../src/services/albumVoiceComments");
const { notifyAlbumViewers } = require("../src/services/albumActivityNotifications");
const { normalizeImage } = require("../src/services/mediaProcessing");
const { uploadBuffer, deliveryUrl, configured: cloudinaryConfigured } = require("../src/services/cloudinaryMediaStorage");
const { getUploadDir, resolveStorageKey, removeStoredFile, ensureStorageDirectories } = require("../src/config/storage");
const { asyncRoute, httpError } = require("../utils/http");

const router = express.Router();
router.use(requireAuth);

const maxUploadBytes = Number(process.env.MAX_UPLOAD_BYTES) || 25 * 1024 * 1024;
const upload = multer({
  dest: path.join(ensureStorageDirectories(), "temp"),
  limits: { fileSize: maxUploadBytes, files: 20 },
  fileFilter(req, file, callback) {
    if (["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) return callback(null, true);
    callback(httpError(415, "Only JPEG, PNG, and WebP photographs are supported"));
  }
});

function escapedRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function removeTemporaryFile(filePath) {
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function removeCreatedFiles(keys) {
  for (const key of keys) {
    try {
      await removeStoredFile(key);
    } catch (error) {
      console.error("Could not clean up an incomplete media upload", error.name || "Error");
    }
  }
}

async function saveUploadedFile(file, userId, albumId, caption, setAsProfilePhoto = false) {
  const id = crypto.randomUUID();
  const originalKey = `originals/${id}.webp`;
  const legacyThumbnailKey = `thumbnails/${id}.webp`;
  const createdKeys = [];
  let asset;
  let usageUpdated = false;

  try {
    const data = await fs.promises.readFile(file.path);
    const { data: processed, width, height } = await normalizeImage(data);
    const user = await User.findById(userId);
    if (!user) throw httpError(404, "Account not found");
    if (user.storageUsed + processed.length > user.storageQuota) throw httpError(413, "Storage quota exceeded");

    let cloudinaryPublicId = null;
    let cloudinaryOriginalUrl = null;
    let cloudinaryThumbnailUrl = null;
    let storageProvider = "cloudinary";
    let storageKey = `cloudinary:${id}`;
    let thumbnailKey = `cloudinary:${id}`;
    let processedKey = `cloudinary:${id}`;
    if (cloudinaryConfigured()) {
      const cloudinaryUpload = await uploadBuffer(processed, {
        folder: "gallerio/media",
        publicId: id
      });
      cloudinaryPublicId = cloudinaryUpload.public_id;
      cloudinaryOriginalUrl = deliveryUrl(cloudinaryPublicId);
      cloudinaryThumbnailUrl = deliveryUrl(cloudinaryPublicId, { thumbnail: true });
      storageKey = `cloudinary:${cloudinaryPublicId}`;
      thumbnailKey = `cloudinary:${cloudinaryPublicId}`;
      processedKey = `cloudinary:${cloudinaryPublicId}`;
    } else if (process.env.NODE_ENV === "test") {
      const root = ensureStorageDirectories();
      await fs.promises.writeFile(path.join(root, originalKey), processed, { mode: 0o600 });
      createdKeys.push(originalKey);
      const thumbnail = await sharp(processed).resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
      await fs.promises.writeFile(path.join(root, legacyThumbnailKey), thumbnail, { mode: 0o600 });
      createdKeys.push(legacyThumbnailKey);
      storageProvider = "local";
      storageKey = originalKey;
      thumbnailKey = legacyThumbnailKey;
      processedKey = originalKey;
    } else {
      throw httpError(503, "Cloudinary media storage is not configured");
    }

    asset = await MediaAsset.create({
      ownerId: userId,
      originalName: String(file.originalname || "photograph").replace(/[\r\n]/g, "").slice(0, 255),
      storageKey,
      thumbnailKey,
      processedKey,
      storageProvider,
      cloudinaryPublicId,
      cloudinaryOriginalUrl,
      cloudinaryThumbnailUrl,
      mimeType: "image/webp",
      size: processed.length,
      width,
      height,
      checksum: crypto.createHash("sha256").update(processed).digest("hex"),
      processingStatus: "completed",
      metadataPolicy: "location_removed"
    });

    if (albumId) {
      await AlbumItem.create({ albumId, assetId: asset._id, addedBy: userId, caption });
      await notifyAlbumViewers({
        albumId,
        actorId: userId,
        type: "album_photo_added",
        title: "A new photograph was added",
        message: "A trusted contact added a photograph",
        resourceType: "Album",
        resourceId: albumId
      });
    }
    await User.updateOne({ _id: userId }, { $inc: { storageUsed: processed.length } });
    usageUpdated = true;
    await AuditLog.create({ actorId: userId, action: "media.uploaded", resourceType: "MediaAsset", resourceId: asset._id });
    if (setAsProfilePhoto) {
      const profileUpdate = await User.updateOne({ _id: userId }, { $set: { profilePhotoId: asset._id } });
      if (!profileUpdate.matchedCount) throw httpError(404, "Account not found");
    }
    return {
      id: String(asset._id),
      ownerId: String(asset.ownerId),
      originalName: asset.originalName,
      width: asset.width,
      height: asset.height,
      size: asset.size,
      createdAt: asset.createdAt
    };
  } catch (error) {
    if (asset) {
      await AlbumItem.deleteMany({ assetId: asset._id });
      await deleteAlbumComments({ assetId: asset._id });
      await MediaLike.deleteMany({ assetId: asset._id });
      await MediaAsset.deleteOne({ _id: asset._id });
    }
    if (usageUpdated) await User.updateOne({ _id: userId }, { $inc: { storageUsed: -asset.size } });
    await removeCreatedFiles(createdKeys);
    throw error;
  } finally {
    await removeTemporaryFile(file.path);
  }
}

router.get("/", asyncRoute(async (req, res) => {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 30));
  const search = String(req.query.search || "").trim().slice(0, 100);
  const query = { ownerId: req.user._id, deletedAt: null };
  if (search) query.originalName = { $regex: escapedRegex(search), $options: "i" };
  const [assets, total] = await Promise.all([
    MediaAsset.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    MediaAsset.countDocuments(query)
  ]);
  res.json({
    media: assets.map(asset => ({
      id: String(asset._id),
      ownerId: String(asset.ownerId),
      originalName: asset.originalName,
      mimeType: asset.mimeType,
      size: asset.size,
      width: asset.width,
      height: asset.height,
      createdAt: asset.createdAt
    })),
    page,
    pages: Math.ceil(total / limit),
    total
  });
}));

router.get("/trash", asyncRoute(async (req, res) => {
  const assets = await MediaAsset.find({
    ownerId: req.user._id,
    deletedAt: { $ne: null },
    purgeAt: { $gt: new Date() }
  }).sort({ deletedAt: -1 }).limit(100);
  res.json({
    media: assets.map(asset => ({
      id: String(asset._id),
      ownerId: String(asset.ownerId),
      originalName: asset.originalName,
      size: asset.size,
      deletedAt: asset.deletedAt,
      purgeAt: asset.purgeAt
    }))
  });
}));

router.post("/upload", upload.array("files", 20), asyncRoute(async (req, res) => {
  if (!req.files?.length) throw httpError(400, "At least one supported photograph is required");
  const albumId = req.body.albumId;
  if (albumId) {
    if (!mongoose.isValidObjectId(albumId)) throw httpError(400, "Invalid album id");
    await authorizeAlbumAction({ userId: req.user._id, albumId, permission: "upload" });
  }

  const caption = String(req.body.caption || "").slice(0, 1000);
  const media = [];
  const failures = [];
  for (const file of req.files) {
    try {
      media.push(await saveUploadedFile(file, req.user._id, albumId, caption));
    } catch (error) {
      failures.push({
        originalName: String(file.originalname || "photograph").replace(/[\r\n]/g, "").slice(0, 255),
        error: error.status && error.status < 500 ? error.message : "This photograph could not be uploaded"
      });
    }
  }
  if (!media.length) throw httpError(400, failures[0]?.error || "No photographs were uploaded");
  res.status(failures.length ? 207 : 201).json({ media, failures });
}));

router.post("/profile-photo", upload.single("file"), asyncRoute(async (req, res) => {
  if (!req.file) throw httpError(400, "A profile photograph is required");
  const photo = await saveUploadedFile(req.file, req.user._id, null, "", true);
  res.status(201).json({ profilePhotoId: photo.id });
}));

router.post("/:id/restore", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Photograph not found");
  const asset = await MediaAsset.findOne({ _id: req.params.id, ownerId: req.user._id }).select("+storageKey +thumbnailKey +processedKey");
  if (!asset || !asset.deletedAt) throw httpError(404, "Photograph is not in the trash");
  if (asset.purgeAt && asset.purgeAt <= new Date()) throw httpError(410, "The 30-day recovery period has expired");
  await Promise.all([asset.storageKey, asset.thumbnailKey].filter(Boolean).map(key => fs.promises.access(resolveStorageKey(key), fs.constants.R_OK)));
  asset.deletedAt = null;
  asset.purgeAt = null;
  await asset.save();
  await AuditLog.create({ actorId: req.user._id, action: "media.restored", resourceType: "MediaAsset", resourceId: asset._id });
  res.json({ id: String(asset._id), restored: true });
}));

router.delete("/:id/permanent", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Photograph not found");
  const asset = await MediaAsset.findOne({ _id: req.params.id, ownerId: req.user._id }).select("+storageKey +thumbnailKey +processedKey");
  if (!asset || !asset.deletedAt) throw httpError(404, "Photograph is not in the trash");
  const keys = new Set([asset.storageKey, asset.thumbnailKey, asset.processedKey].filter(Boolean));
  for (const key of keys) await removeStoredFile(key);
  await AlbumItem.deleteMany({ assetId: asset._id });
  await deleteAlbumComments({ assetId: asset._id });
  await PhotoWrap.updateMany({ mediaIds: asset._id }, { $pull: { mediaIds: asset._id } });
  const deleted = await MediaAsset.deleteOne({ _id: asset._id, deletedAt: { $ne: null } });
  if (!deleted.deletedCount) return res.status(204).end();
  await User.updateOne({ profilePhotoId: asset._id }, { $set: { profilePhotoId: null } });
  await User.updateOne({ _id: req.user._id }, { $inc: { storageUsed: -asset.size } });
  await AuditLog.create({ actorId: req.user._id, action: "media.permanently_deleted", resourceType: "MediaAsset", resourceId: asset._id });
  res.status(204).end();
}));

router.get("/:id/details", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Media not found");
  const asset = await authorizeMediaAccess({
    userId: req.user._id,
    mediaId: req.params.id,
    action: "view",
    includeDetails: true
  });
  res.json({
    id: String(asset._id),
    ownerId: String(asset.ownerId),
    originalName: asset.originalName,
    mimeType: asset.mimeType,
    size: asset.size,
    width: asset.width,
    height: asset.height,
    createdAt: asset.createdAt
  });
}));

router.patch("/:id", asyncRoute(async (req, res) => {
  if (req.body.price !== undefined) throw httpError(400, "Price metadata is no longer supported");
  throw httpError(400, "No photograph details were provided");
}));

async function getLikeSummary(assetId, userId) {
  const [count, ownLike] = await Promise.all([
    MediaLike.countDocuments({ assetId }),
    MediaLike.exists({ assetId, userId })
  ]);
  return { count, liked: Boolean(ownLike) };
}

router.get("/:id/likes", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Photograph not found");
  await authorizeMediaAccess({ userId: req.user._id, mediaId: req.params.id, action: "view" });
  res.json(await getLikeSummary(req.params.id, req.user._id));
}));

router.put("/:id/like", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Photograph not found");
  await authorizeMediaAccess({ userId: req.user._id, mediaId: req.params.id, action: "view" });
  try {
    await MediaLike.updateOne(
      { assetId: req.params.id, userId: req.user._id },
      { $setOnInsert: { assetId: req.params.id, userId: req.user._id } },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  res.json(await getLikeSummary(req.params.id, req.user._id));
}));

router.delete("/:id/like", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Photograph not found");
  await authorizeMediaAccess({ userId: req.user._id, mediaId: req.params.id, action: "view" });
  await MediaLike.deleteOne({ assetId: req.params.id, userId: req.user._id });
  res.json(await getLikeSummary(req.params.id, req.user._id));
}));

async function streamAsset(req, res, variant) {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Media not found");
  const action = variant === "download" ? "download" : "view";
  const asset = await authorizeMediaAccess({
    userId: req.user._id,
    mediaId: req.params.id,
    action,
    includeStorage: true
  });
  const key = variant === "thumbnail" ? asset.thumbnailKey : asset.storageKey;
  if (asset.storageProvider === "cloudinary" && asset.cloudinaryPublicId) {
    const url = deliveryUrl(asset.cloudinaryPublicId, { thumbnail: variant === "thumbnail" });
    if (url) {
      res.set("Cache-Control", "private, no-store");
      res.redirect(302, url);
      return;
    }
  }
  const file = resolveStorageKey(key);
  res.set({
    "Content-Type": "image/webp",
    "Cache-Control": variant === "download"
      ? "private, no-store"
      : "private, no-cache, max-age=0, must-revalidate",
    "X-Content-Type-Options": "nosniff"
  });
  if (variant === "download") {
    res.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(asset.originalName)}`);
  }
  res.sendFile(file);
}

router.get("/:id/thumbnail", asyncRoute((req, res) => streamAsset(req, res, "thumbnail")));
router.get("/:id/content", asyncRoute((req, res) => streamAsset(req, res, "content")));
router.get("/:id/download", asyncRoute((req, res) => streamAsset(req, res, "download")));

router.delete("/:id", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Media not found");
  const asset = await MediaAsset.findById(req.params.id);
  if (!asset) throw httpError(404, "Media not found");
  if (String(asset.ownerId) !== String(req.user._id)) throw httpError(403, "Only the owner may move this photograph to trash");
  if (asset.deletedAt) throw httpError(409, "Photograph is already in the trash");
  asset.deletedAt = new Date();
  asset.purgeAt = new Date(asset.deletedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
  await asset.save();
  await User.updateOne({ profilePhotoId: asset._id }, { $set: { profilePhotoId: null } });
  await AuditLog.create({ actorId: req.user._id, action: "media.trashed", resourceType: "MediaAsset", resourceId: asset._id });
  res.json({ id: String(asset._id), deletedAt: asset.deletedAt, purgeAt: asset.purgeAt });
}));

router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return next(httpError(error.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Upload rejected"));
  }
  next(error);
});

module.exports = router;
