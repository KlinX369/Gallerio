const express = require("express");
const mongoose = require("mongoose");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { requireAuth } = require("../middlewares/auth");
const {
  Album,
  AlbumItem,
  AlbumMember,
  ChatMessage,
  Connection,
  Conversation,
  MediaAsset,
  User
} = require("../src/models");
const { authorizeAlbumAction, authorizeMediaAccess } = require("../src/services/mediaAuthorization");
const { asyncRoute, httpError } = require("../utils/http");
const { ensureStorageDirectories, resolveStorageKey } = require("../src/config/storage");
const { redirectAuthorizedAsset } = require("../src/services/cloudinaryMediaStorage");

const router = express.Router();
router.use(requireAuth);

const messageLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true });
const conversationUpload = multer({
  dest: path.join(ensureStorageDirectories(), "temp"),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter(req, file, callback) {
    if (/^(image\/(jpeg|png|webp)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|webm)|application\/pdf)$/.test(file.mimetype)) {
      return callback(null, true);
    }
    callback(httpError(415, "Unsupported conversation attachment"));
  }
});

function sortedPair(first, second) {
  const [participantA, participantB] = [String(first), String(second)].sort();
  return { participantA, participantB };
}

async function requireTrustedContact(userId, contactId) {
  if (!mongoose.isValidObjectId(contactId) || String(userId) === String(contactId)) {
    throw httpError(404, "Conversation contact not found");
  }
  const connection = await Connection.findOne({
    status: "accepted",
    $or: [
      { userA: userId, userB: contactId },
      { userA: contactId, userB: userId }
    ]
  });
  if (!connection) throw httpError(403, "Conversations are available only with trusted contacts");
  const contact = await User.findById(contactId).select("_id displayName email profilePhotoId accountStatus");
  if (!contact || contact.accountStatus !== "active") throw httpError(404, "Conversation contact not found");
  return contact;
}

async function findOrCreateConversation(userId, contactId) {
  const pair = sortedPair(userId, contactId);
  try {
    return await Conversation.findOneAndUpdate(pair, { $setOnInsert: pair }, {
      upsert: true,
      new: true,
      setDefaultsOnInsert: true
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return Conversation.findOne(pair);
  }
}

function serializeMessage(message) {
  return {
    id: String(message._id),
    senderId: String(message.senderId._id || message.senderId),
    senderName: message.senderId.displayName || "",
    senderPhotoId: message.senderId.profilePhotoId ? String(message.senderId.profilePhotoId) : null,
    text: message.text,
    attachment: message.attachmentKey ? {
      name: message.attachmentName,
      mimeType: message.attachmentMime,
      size: message.attachmentSize
    } : null,
    createdAt: message.createdAt,
    context: message.contextAssetId ? {
      title: message.contextTitle
    } : null
  };
}

router.get("/", asyncRoute(async (req, res) => {
  const connections = await Connection.find({
    $or: [{ userA: req.user._id }, { userB: req.user._id }],
    status: "accepted"
  }).populate("userA userB", "displayName email profilePhotoId accountStatus");
  const contacts = connections.map(connection => (
    String(connection.userA._id) === String(req.user._id) ? connection.userB : connection.userA
  )).filter(contact => contact?.accountStatus === "active");

  const conversations = await Conversation.find({
    $or: [{ participantA: req.user._id }, { participantB: req.user._id }]
  }).populate("lastMessageId", "text contextTitle senderId createdAt")
    .sort({ lastMessageAt: -1 });
  const conversationByContact = new Map(conversations.map(conversation => {
    const contactId = String(conversation.participantA) === String(req.user._id)
      ? String(conversation.participantB)
      : String(conversation.participantA);
    return [contactId, conversation];
  }));

  res.json({
    conversations: contacts.map(contact => {
      const conversation = conversationByContact.get(String(contact._id));
      return {
        userId: String(contact._id),
        displayName: contact.displayName,
        email: contact.email,
        profilePhotoId: contact.profilePhotoId ? String(contact.profilePhotoId) : null,
        conversationId: conversation ? String(conversation._id) : null,
        lastMessage: conversation?.lastMessageId?.text || "",
        lastContextTitle: conversation?.lastMessageId?.contextTitle || "",
        lastMessageAt: conversation?.lastMessageAt || null
      };
    }).sort((first, second) => {
      if (!first.lastMessageAt && !second.lastMessageAt) return first.displayName.localeCompare(second.displayName);
      if (!first.lastMessageAt) return 1;
      if (!second.lastMessageAt) return -1;
      return new Date(second.lastMessageAt).getTime() - new Date(first.lastMessageAt).getTime();
    })
  });
}));

router.get("/:userId/messages", asyncRoute(async (req, res) => {
  await requireTrustedContact(req.user._id, req.params.userId);
  const pair = sortedPair(req.user._id, req.params.userId);
  const conversation = await Conversation.findOne(pair);
  if (!conversation) return res.json({ conversation: null, messages: [] });
  const filter = { conversationId: conversation._id };
  const afterId = req.query.afterId;
  if (afterId !== undefined) {
    if (!mongoose.isValidObjectId(afterId)) throw httpError(400, "A valid message cursor is required");
    const cursor = await ChatMessage.findOne({ _id: afterId, conversationId: conversation._id }).select("createdAt");
    if (!cursor) throw httpError(400, "The message cursor is no longer available");
    filter.$or = [
      { createdAt: { $gt: cursor.createdAt } },
      { createdAt: cursor.createdAt, _id: { $gt: cursor._id } }
    ];
  }
  const messages = await ChatMessage.find(filter)
    .sort({ createdAt: afterId ? 1 : -1, _id: afterId ? 1 : -1 })
    .limit(afterId ? 100 : 50)
    .populate("senderId", "displayName profilePhotoId");
  res.json({
    conversation: { id: String(conversation._id), lastMessageAt: conversation.lastMessageAt },
    messages: (afterId ? messages : messages.reverse()).map(serializeMessage)
  });
}));

router.get("/:userId/context", asyncRoute(async (req, res) => {
  const contact = await requireTrustedContact(req.user._id, req.params.userId);
  const connection = await Connection.findOne({
    status: "accepted",
    $or: [
      { userA: req.user._id, userB: contact._id },
      { userA: contact._id, userB: req.user._id }
    ]
  }).select("acceptedAt");
  const pair = sortedPair(req.user._id, contact._id);
  const conversation = await Conversation.findOne(pair).select("_id");
  const now = new Date();
  const sharedMemberships = await AlbumMember.find({
    userId: { $in: [req.user._id, contact._id] },
    status: "active",
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }]
  }).select("albumId userId permissions");
  const albums = sharedMemberships.length
    ? await Album.find({ _id: { $in: sharedMemberships.map(item => item.albumId) } }).select("name ownerId")
    : [];
  const membershipsByAlbum = new Map();
  for (const membership of sharedMemberships) {
    const key = String(membership.albumId);
    if (!membershipsByAlbum.has(key)) membershipsByAlbum.set(key, []);
    membershipsByAlbum.get(key).push(membership);
  }
  const sharedAlbums = albums.filter(album => {
    const memberships = membershipsByAlbum.get(String(album._id)) || [];
    return [req.user._id, contact._id].every(userId => (
      String(album.ownerId) === String(userId)
      || memberships.some(member => String(member.userId) === String(userId))
    ));
  });
  const photos = conversation
    ? await ChatMessage.find({ conversationId: conversation._id, contextAssetId: { $ne: null } })
      .sort({ createdAt: -1 })
      .limit(8)
      .select("contextTitle createdAt")
    : [];

  res.json({
    contact: {
      userId: String(contact._id),
      displayName: contact.displayName,
      email: contact.email,
      profilePhotoId: contact.profilePhotoId ? String(contact.profilePhotoId) : null,
      trustedSince: connection?.acceptedAt || null
    },
    sharedAlbums: sharedAlbums.map(album => ({
      id: String(album._id),
      name: album.name,
      permissions: String(album.ownerId) === String(contact._id)
        ? { view: true, download: true }
        : membershipsByAlbum.get(String(album._id))
          ?.find(member => String(member.userId) === String(contact._id))?.permissions || {}
    })),
    photos: photos.map(photo => ({
      messageId: String(photo._id),
      title: photo.contextTitle || "Shared photograph",
      createdAt: photo.createdAt
    })),
    conversationId: conversation ? String(conversation._id) : null
  });
}));

router.get("/:conversationId/messages/:messageId/image", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.conversationId) || !mongoose.isValidObjectId(req.params.messageId)) {
    throw httpError(404, "Conversation image not found");
  }
  const conversation = await Conversation.findOne({
    _id: req.params.conversationId,
    $or: [{ participantA: req.user._id }, { participantB: req.user._id }]
  });
  if (!conversation) throw httpError(404, "Conversation image not found");
  const contactId = String(conversation.participantA) === String(req.user._id)
    ? conversation.participantB
    : conversation.participantA;
  await requireTrustedContact(req.user._id, contactId);
  const message = await ChatMessage.findOne({
    _id: req.params.messageId,
    conversationId: conversation._id,
    contextAssetId: { $ne: null }
  });
  if (!message) throw httpError(404, "Conversation image not found");
  const thumbnail = req.query.variant === "thumbnail";
  const asset = await MediaAsset.findOne({ _id: message.contextAssetId, deletedAt: null })
    .select(thumbnail ? "+thumbnailKey +cloudinaryPublicId storageProvider" : "+storageKey +cloudinaryPublicId storageProvider");
  if (!asset) throw httpError(404, "Conversation image not found");
  if (redirectAuthorizedAsset(res, asset, thumbnail ? "thumbnail" : "content")) return;
  const file = resolveStorageKey(thumbnail ? asset.thumbnailKey : asset.storageKey);
  res.set({
    "Content-Type": "image/webp",
    "Cache-Control": "private, no-cache, max-age=0, must-revalidate",
    "X-Content-Type-Options": "nosniff"
  });
  res.sendFile(file);
}));

router.get("/:conversationId/messages/:messageId/attachment", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.conversationId) || !mongoose.isValidObjectId(req.params.messageId)) {
    throw httpError(404, "Conversation attachment not found");
  }
  const conversation = await Conversation.findOne({
    _id: req.params.conversationId,
    $or: [{ participantA: req.user._id }, { participantB: req.user._id }]
  });
  if (!conversation) throw httpError(404, "Conversation attachment not found");
  const message = await ChatMessage.findOne({
    _id: req.params.messageId,
    conversationId: conversation._id,
    attachmentKey: { $ne: null }
  }).select("+attachmentKey");
  if (!message) throw httpError(404, "Conversation attachment not found");
  res.set({
    "Content-Type": message.attachmentMime || "application/octet-stream",
    "Content-Disposition": "inline",
    "Cache-Control": "private, no-cache, max-age=0, must-revalidate",
    "X-Content-Type-Options": "nosniff"
  });
  res.sendFile(resolveStorageKey(message.attachmentKey));
}));

router.post("/:userId/messages", messageLimiter, conversationUpload.single("attachment"), asyncRoute(async (req, res) => {
  const contact = await requireTrustedContact(req.user._id, req.params.userId);
  const text = String(req.body.text || "").trim();
  if ((!text && !req.file) || text.length > 2000) throw httpError(400, "Message must contain text or an attachment");

  let attachment = null;
  if (req.file) {
    const root = ensureStorageDirectories();
    const id = crypto.randomUUID();
    const safeName = String(req.file.originalname || "attachment").replace(/[\r\n]/g, "").slice(0, 255);
    const key = `originals/conversation-${id}-${safeName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    await fs.promises.copyFile(req.file.path, path.join(root, key));
    await fs.promises.unlink(req.file.path).catch(() => {});
    attachment = {
      attachmentKey: key,
      attachmentName: safeName,
      attachmentMime: req.file.mimetype,
      attachmentSize: req.file.size
    };
  }

  let contextAsset = null;
  let contextAlbumId = null;
  if (req.body.assetId !== undefined) {
    if (!mongoose.isValidObjectId(req.body.assetId)) throw httpError(400, "A valid photograph is required");
    contextAsset = await authorizeMediaAccess({
      userId: req.user._id,
      mediaId: req.body.assetId,
      action: "view",
      includeDetails: true
    });
    if (req.body.albumId !== undefined) {
      if (!mongoose.isValidObjectId(req.body.albumId)) throw httpError(400, "A valid album is required");
      await authorizeAlbumAction({ userId: req.user._id, albumId: req.body.albumId, permission: "view" });
      const albumItem = await AlbumItem.exists({ albumId: req.body.albumId, assetId: contextAsset._id });
      if (!albumItem) throw httpError(404, "Photograph not found in this album");
      contextAlbumId = req.body.albumId;
    }
  }

  const conversation = await findOrCreateConversation(req.user._id, contact._id);
  const message = await ChatMessage.create({
    conversationId: conversation._id,
    senderId: req.user._id,
    text,
    ...(attachment || {}),
    contextAssetId: contextAsset?._id || null,
    contextAlbumId,
    contextTitle: contextAsset?.originalName || null
  });
  await message.populate("senderId", "displayName profilePhotoId");
  conversation.lastMessageId = message._id;
  conversation.lastMessageText = message.text;
  conversation.lastMessageAt = message.createdAt;
  await conversation.save();

  res.status(201).json({
    conversation: { id: String(conversation._id), lastMessageAt: conversation.lastMessageAt },
    message: serializeMessage(message)
  });
}));

module.exports = router;
