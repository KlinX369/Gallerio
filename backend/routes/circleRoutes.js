const crypto = require("crypto");
const express = require("express");
const mongoose = require("mongoose");
const rateLimit = require("express-rate-limit");
const { requireAuth } = require("../middlewares/auth");
const { Circle, CircleDailyPrompt, CircleInvitation, CircleMember, CircleMoment, CircleMomentReply, MediaAsset, User, Notification, AuditLog } = require("../src/models");
const { acceptCircleInvitation, findPendingCircleInvitation } = require("../src/services/circleInvitations");
const { getOrCreateCircleDailyPrompt, localDateFor } = require("../src/services/circleDailyPrompts");
const { notifyCircleMembers } = require("../src/services/circleActivityNotifications");
const { sendEmail } = require("../utils/sendEmail");
const { getFrontendUrl } = require("../utils/urls");
const { asyncRoute, httpError } = require("../utils/http");

const router = express.Router();
router.use(requireAuth);
const inviteLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true });
const invitationLifetimeMs = 7 * 24 * 60 * 60 * 1000;

function validTimeZone(value) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

async function requireMembership(circleId, userId) {
  if (!mongoose.isValidObjectId(circleId)) throw httpError(404, "Circle not found");
  const membership = await CircleMember.findOne({ circleId, userId, status: "active" })
    .populate("circleId", "name description ownerId timeZone");
  if (!membership?.circleId) throw httpError(404, "Circle not found");
  return membership;
}

function serializeCircle(circle, role) {
  return {
    id: String(circle._id),
    name: circle.name,
    description: circle.description,
    ownerId: String(circle.ownerId),
    timeZone: circle.timeZone,
    role,
    createdAt: circle.createdAt
  };
}

function serializeMoment(moment, author, mediaAssets, dailyPrompt) {
  const resolvedAuthor = author || moment.authorId;
  const resolvedMedia = mediaAssets || moment.mediaIds || [];
  const resolvedPrompt = dailyPrompt || moment.dailyPromptId;
  return {
    id: String(moment._id),
    author: {
      userId: String(resolvedAuthor?._id || resolvedAuthor),
      displayName: resolvedAuthor?.displayName || "Circle member",
      profilePhotoId: resolvedAuthor?.profilePhotoId ? String(resolvedAuthor.profilePhotoId) : null
    },
    text: moment.text || "",
    dailyPrompt: resolvedPrompt?.text ? {
      id: String(resolvedPrompt._id),
      localDate: resolvedPrompt.localDate,
      text: resolvedPrompt.text
    } : null,
    media: resolvedMedia.filter(Boolean).map(asset => ({
      id: String(asset._id || asset),
      originalName: asset.originalName || "",
      width: asset.width || null,
      height: asset.height || null,
      size: asset.size || null
    })),
    createdAt: moment.createdAt
  };
}

function serializeMomentReply(reply, author, mediaAssets) {
  const resolvedAuthor = author || reply.authorId;
  const resolvedMedia = mediaAssets || reply.mediaIds || [];
  return {
    id: String(reply._id),
    author: {
      userId: String(resolvedAuthor?._id || resolvedAuthor),
      displayName: resolvedAuthor?.displayName || "Circle member",
      profilePhotoId: resolvedAuthor?.profilePhotoId ? String(resolvedAuthor.profilePhotoId) : null
    },
    text: reply.text || "",
    media: resolvedMedia.filter(Boolean).map(asset => ({
      id: String(asset._id || asset),
      originalName: asset.originalName || "",
      width: asset.width || null,
      height: asset.height || null,
      size: asset.size || null
    })),
    createdAt: reply.createdAt
  };
}

router.get("/", asyncRoute(async (req, res) => {
  const memberships = await CircleMember.find({ userId: req.user._id, status: "active" })
    .populate("circleId", "name description ownerId timeZone createdAt")
    .sort({ createdAt: -1 });
  res.json({
    circles: memberships
      .filter(membership => membership.circleId)
      .map(membership => serializeCircle(membership.circleId, membership.role))
  });
}));

router.post("/", asyncRoute(async (req, res) => {
  if (!req.user.emailVerifiedAt) throw httpError(403, "Verify your email address before creating a circle");
  const name = String(req.body.name || "").trim();
  const description = String(req.body.description || "").trim();
  const timeZone = String(req.body.timeZone || "UTC").trim();
  if (name.length < 2 || name.length > 80) throw httpError(400, "Circle name must be between 2 and 80 characters");
  if (description.length > 500) throw httpError(400, "Circle description must be 500 characters or fewer");
  if (timeZone.length > 100 || !validTimeZone(timeZone)) throw httpError(400, "Choose a valid time zone");

  const circle = await Circle.create({ ownerId: req.user._id, name, description, timeZone });
  try {
    await CircleMember.create({
      circleId: circle._id,
      userId: req.user._id,
      role: "owner",
      status: "active",
      invitedBy: req.user._id
    });
  } catch (error) {
    await Circle.deleteOne({ _id: circle._id });
    throw error;
  }
  await AuditLog.create({
    actorId: req.user._id,
    action: "circle.created",
    resourceType: "Circle",
    resourceId: circle._id
  });
  res.status(201).json({ circle: serializeCircle(circle, "owner") });
}));

router.post("/accept-invite", asyncRoute(async (req, res) => {
  const invitation = await findPendingCircleInvitation(req.body.token, req.user.email);
  const result = await acceptCircleInvitation(invitation, req.user);
  res.json({
    accepted: true,
    circle: serializeCircle(result.circle, "member")
  });
}));

router.get("/:id", asyncRoute(async (req, res) => {
  const membership = await requireMembership(req.params.id, req.user._id);
  const circle = membership.circleId;
  const members = await CircleMember.find({ circleId: circle._id, status: "active" })
    .populate("userId", "displayName email profilePhotoId")
    .sort({ joinedAt: 1 });
  const invitations = membership.role === "owner"
    ? await CircleInvitation.find({ circleId: circle._id, inviterId: req.user._id, status: "pending", expiresAt: { $gt: new Date() } })
      .sort({ createdAt: -1 })
      .select("recipientEmail expiresAt createdAt")
    : [];
  res.json({
    circle: serializeCircle(circle, membership.role),
    members: members.filter(item => item.userId).map(item => ({
      userId: String(item.userId._id),
      displayName: item.userId.displayName,
      profilePhotoId: item.userId.profilePhotoId ? String(item.userId.profilePhotoId) : null,
      role: item.role,
      joinedAt: item.joinedAt
    })),
    invitations: invitations.map(item => ({
      id: String(item._id),
      recipientEmail: item.recipientEmail,
      expiresAt: item.expiresAt,
      createdAt: item.createdAt
    }))
  });
}));

router.get("/:id/daily-prompt", asyncRoute(async (req, res) => {
  const membership = await requireMembership(req.params.id, req.user._id);
  const circle = membership.circleId;
  const dailyPrompt = await getOrCreateCircleDailyPrompt(circle);
  const responseCount = await CircleMoment.countDocuments({
    circleId: circle._id,
    dailyPromptId: dailyPrompt._id,
    deletedAt: null
  });
  res.json({
    dailyPrompt: {
      id: String(dailyPrompt._id),
      localDate: dailyPrompt.localDate,
      text: dailyPrompt.text,
      responseCount
    },
    timeZone: circle.timeZone
  });
}));

router.get("/:id/moments", asyncRoute(async (req, res) => {
  const membership = await requireMembership(req.params.id, req.user._id);
  const page = Number.parseInt(req.query.page, 10) || 1;
  const limit = Number.parseInt(req.query.limit, 10) || 20;
  if (!Number.isInteger(page) || page < 1 || page > 1000000) throw httpError(400, "A valid Moment page is required");
  if (!Number.isInteger(limit) || limit < 1 || limit > 48) throw httpError(400, "Moment page size must be between 1 and 48");
  const filter = { circleId: membership.circleId._id, deletedAt: null };
  const [total, moments] = await Promise.all([
    CircleMoment.countDocuments(filter),
    CircleMoment.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("authorId", "displayName profilePhotoId")
      .populate("dailyPromptId", "text localDate")
      .populate({ path: "mediaIds", match: { deletedAt: null }, select: "originalName width height size" })
  ]);
  res.json({
    moments: moments.map(moment => serializeMoment(moment)),
    page,
    limit,
    total,
    pages: Math.max(1, Math.ceil(total / limit))
  });
}));

router.post("/:id/moments", asyncRoute(async (req, res) => {
  const membership = await requireMembership(req.params.id, req.user._id);
  if (req.body.text !== undefined && typeof req.body.text !== "string") throw httpError(400, "Moment text must be plain text");
  const text = String(req.body.text || "").trim();
  const mediaIds = req.body.mediaIds === undefined ? [] : req.body.mediaIds;
  const dailyPromptId = req.body.dailyPromptId === undefined || req.body.dailyPromptId === null
    ? null
    : req.body.dailyPromptId;
  if (!Array.isArray(mediaIds) || mediaIds.length > 10) throw httpError(400, "A Moment can include up to 10 photographs");
  if (mediaIds.some(id => !mongoose.isValidObjectId(id))) throw httpError(400, "Moment photographs must be valid library items");
  const uniqueIds = [...new Set(mediaIds.map(String))];
  if (uniqueIds.length !== mediaIds.length) throw httpError(400, "A photograph cannot be attached more than once");
  if (text.length > 2000) throw httpError(400, "Moment text must be 2000 characters or fewer");
  if (!text && !uniqueIds.length) throw httpError(400, "Add text or at least one photograph to share a Moment");
  if (dailyPromptId !== null && (typeof dailyPromptId !== "string" || !mongoose.isValidObjectId(dailyPromptId))) {
    throw httpError(400, "The daily prompt is invalid");
  }

  const dailyPrompt = dailyPromptId
    ? await CircleDailyPrompt.findOne({
      _id: dailyPromptId,
      circleId: membership.circleId._id,
      localDate: localDateFor(membership.circleId.timeZone)
    })
    : null;
  if (dailyPromptId && !dailyPrompt) throw httpError(409, "This daily prompt is no longer active for the circle day");

  const mediaAssets = uniqueIds.length
    ? await MediaAsset.find({
      _id: { $in: uniqueIds },
      ownerId: req.user._id,
      deletedAt: null,
      processingStatus: "completed"
    }).select("_id originalName width height size")
    : [];
  if (mediaAssets.length !== uniqueIds.length) throw httpError(400, "Every attached photograph must be in your active library");
  const mediaById = new Map(mediaAssets.map(asset => [String(asset._id), asset]));
  const orderedMedia = uniqueIds.map(id => mediaById.get(id));
  const moment = await CircleMoment.create({
    circleId: membership.circleId._id,
    authorId: req.user._id,
    dailyPromptId: dailyPrompt?._id || null,
    text,
    mediaIds: uniqueIds
  });
  await notifyCircleMembers({
    circleId: membership.circleId._id,
    actorId: req.user._id,
    type: "circle_moment",
    title: "A new Moment was shared",
    message: "A circle member shared a Moment",
    resourceType: "CircleMoment",
    resourceId: moment._id
  });
  await AuditLog.create({
    actorId: req.user._id,
    action: "circle.moment.created",
    resourceType: "CircleMoment",
    resourceId: moment._id,
    metadata: { circleId: String(membership.circleId._id), mediaCount: uniqueIds.length }
  });
  res.status(201).json({ moment: serializeMoment(moment, req.user, orderedMedia, dailyPrompt) });
}));

router.delete("/:id/moments/:momentId", asyncRoute(async (req, res) => {
  const membership = await requireMembership(req.params.id, req.user._id);
  if (!mongoose.isValidObjectId(req.params.momentId)) throw httpError(404, "Moment not found");
  const moment = await CircleMoment.findOne({
    _id: req.params.momentId,
    circleId: membership.circleId._id,
    deletedAt: null
  });
  if (!moment) throw httpError(404, "Moment not found");
  if (String(moment.authorId) !== String(req.user._id) && membership.role !== "owner") {
    throw httpError(404, "Moment not found");
  }
  moment.deletedAt = new Date();
  await moment.save();
  await AuditLog.create({
    actorId: req.user._id,
    action: "circle.moment.deleted",
    resourceType: "CircleMoment",
    resourceId: moment._id,
    metadata: { circleId: String(membership.circleId._id) }
  });
  res.status(204).end();
}));

router.get("/:id/moments/:momentId/replies", asyncRoute(async (req, res) => {
  const membership = await requireMembership(req.params.id, req.user._id);
  if (!mongoose.isValidObjectId(req.params.momentId)) throw httpError(404, "Moment not found");
  const momentFilter = {
    _id: req.params.momentId,
    circleId: membership.circleId._id,
    deletedAt: null
  };
  if (!await CircleMoment.exists(momentFilter)) throw httpError(404, "Moment not found");
  const page = Number.parseInt(req.query.page, 10) || 1;
  const limit = Number.parseInt(req.query.limit, 10) || 30;
  if (!Number.isInteger(page) || page < 1 || page > 1000000) throw httpError(400, "A valid reply page is required");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw httpError(400, "Reply page size must be between 1 and 50");
  const filter = { ...momentFilter, momentId: req.params.momentId, deletedAt: null };
  const [total, replies] = await Promise.all([
    CircleMomentReply.countDocuments(filter),
    CircleMomentReply.find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("authorId", "displayName profilePhotoId")
      .populate({ path: "mediaIds", match: { deletedAt: null }, select: "originalName width height size" })
  ]);
  res.json({
    replies: replies.map(reply => serializeMomentReply(reply)),
    page,
    limit,
    total,
    pages: Math.max(1, Math.ceil(total / limit))
  });
}));

router.post("/:id/moments/:momentId/replies", asyncRoute(async (req, res) => {
  const membership = await requireMembership(req.params.id, req.user._id);
  if (!mongoose.isValidObjectId(req.params.momentId)) throw httpError(404, "Moment not found");
  const moment = await CircleMoment.findOne({
    _id: req.params.momentId,
    circleId: membership.circleId._id,
    deletedAt: null
  }).select("_id");
  if (!moment) throw httpError(404, "Moment not found");
  if (req.body.text !== undefined && typeof req.body.text !== "string") throw httpError(400, "Reply text must be plain text");
  const text = String(req.body.text || "").trim();
  const mediaIds = req.body.mediaIds === undefined ? [] : req.body.mediaIds;
  if (!Array.isArray(mediaIds) || mediaIds.length > 10) throw httpError(400, "A reply can include up to 10 photographs");
  if (mediaIds.some(id => !mongoose.isValidObjectId(id))) throw httpError(400, "Reply photographs must be valid library items");
  const uniqueIds = [...new Set(mediaIds.map(String))];
  if (uniqueIds.length !== mediaIds.length) throw httpError(400, "A photograph cannot be attached more than once");
  if (text.length > 2000) throw httpError(400, "Reply text must be 2000 characters or fewer");
  if (!text && !uniqueIds.length) throw httpError(400, "Add text or at least one photograph to reply");
  const assets = uniqueIds.length
    ? await MediaAsset.find({
      _id: { $in: uniqueIds },
      ownerId: req.user._id,
      deletedAt: null,
      processingStatus: "completed"
    }).select("_id originalName width height size")
    : [];
  if (assets.length !== uniqueIds.length) throw httpError(400, "Every reply photograph must be in your active library");
  const mediaById = new Map(assets.map(asset => [String(asset._id), asset]));
  const orderedMedia = uniqueIds.map(id => mediaById.get(id));
  const reply = await CircleMomentReply.create({
    circleId: membership.circleId._id,
    momentId: moment._id,
    authorId: req.user._id,
    text,
    mediaIds: uniqueIds
  });
  await notifyCircleMembers({
    circleId: membership.circleId._id,
    actorId: req.user._id,
    type: "circle_moment_reply",
    title: "A new Moment reply was shared",
    message: "A circle member replied to a Moment",
    resourceType: "CircleMomentReply",
    resourceId: reply._id
  });
  await AuditLog.create({
    actorId: req.user._id,
    action: "circle.moment.reply.created",
    resourceType: "CircleMomentReply",
    resourceId: reply._id,
    metadata: { circleId: String(membership.circleId._id), momentId: String(moment._id), mediaCount: uniqueIds.length }
  });
  res.status(201).json({ reply: serializeMomentReply(reply, req.user, orderedMedia) });
}));

router.delete("/:id/moments/:momentId/replies/:replyId", asyncRoute(async (req, res) => {
  const membership = await requireMembership(req.params.id, req.user._id);
  if (!mongoose.isValidObjectId(req.params.momentId) || !mongoose.isValidObjectId(req.params.replyId)) {
    throw httpError(404, "Reply not found");
  }
  const reply = await CircleMomentReply.findOne({
    _id: req.params.replyId,
    momentId: req.params.momentId,
    circleId: membership.circleId._id,
    deletedAt: null
  });
  if (!reply) throw httpError(404, "Reply not found");
  if (String(reply.authorId) !== String(req.user._id) && membership.role !== "owner") {
    throw httpError(404, "Reply not found");
  }
  reply.deletedAt = new Date();
  await reply.save();
  await AuditLog.create({
    actorId: req.user._id,
    action: "circle.moment.reply.deleted",
    resourceType: "CircleMomentReply",
    resourceId: reply._id,
    metadata: { circleId: String(membership.circleId._id), momentId: String(req.params.momentId) }
  });
  res.status(204).end();
}));

router.post("/:id/invitations", inviteLimiter, asyncRoute(async (req, res) => {
  if (!req.user.emailVerifiedAt) throw httpError(403, "Verify your email address before inviting circle members");
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Circle not found");
  const circle = await Circle.findOne({ _id: req.params.id, ownerId: req.user._id });
  if (!circle) throw httpError(404, "Circle not found");

  const recipientEmail = String(req.body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail) || recipientEmail.length > 254) {
    throw httpError(400, "A valid recipient email is required");
  }
  if (recipientEmail === String(req.user.email).toLowerCase()) throw httpError(400, "You cannot invite yourself");
  const recipient = await User.findOne({ email: recipientEmail }).select("_id");
  if (recipient && await CircleMember.exists({ circleId: circle._id, userId: recipient._id, status: "active" })) {
    throw httpError(409, "This person is already a member of the circle");
  }
  const pending = await CircleInvitation.exists({
    circleId: circle._id,
    recipientEmail,
    status: "pending",
    expiresAt: { $gt: new Date() }
  });
  if (pending) throw httpError(409, "A circle invitation to this email is already pending");

  const token = crypto.randomBytes(32).toString("hex");
  const invitation = await CircleInvitation.create({
    circleId: circle._id,
    inviterId: req.user._id,
    recipientEmail,
    tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
    expiresAt: new Date(Date.now() + invitationLifetimeMs)
  });
  const invitationUrl = `${getFrontendUrl(req.get("origin"))}/#circles?circleInvite=${encodeURIComponent(token)}`;
  try {
    await sendEmail({
      to: recipientEmail,
      subject: `Invitation to join ${circle.name} on Gallerio`,
      text: `${req.user.displayName} invited you to join the private Gallerio circle "${circle.name}".\n\nSign in or create an account using this email address to accept the invitation: ${invitationUrl}\n\nThis single-use invitation expires in 7 days.`
    });
  } catch {
    await CircleInvitation.deleteOne({ _id: invitation._id });
    throw httpError(503, "The circle invitation email could not be sent. Check email delivery settings and try again.");
  }

  await AuditLog.create({
    actorId: req.user._id,
    action: "circle.invitation.created",
    resourceType: "Circle",
    resourceId: circle._id,
    metadata: { recipientEmail }
  });
  res.status(201).json({
    invitation: {
      id: String(invitation._id),
      recipientEmail,
      expiresAt: invitation.expiresAt
    }
  });
}));

router.delete("/:id/invitations/:invitationId", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.invitationId)) {
    throw httpError(404, "Pending invitation not found");
  }
  const invitation = await CircleInvitation.findOneAndUpdate({
    _id: req.params.invitationId,
    circleId: req.params.id,
    inviterId: req.user._id,
    status: "pending"
  }, { $set: { status: "cancelled" } }, { new: true });
  if (!invitation) throw httpError(404, "Pending invitation not found");
  res.status(204).end();
}));

router.delete("/:id/members/:userId", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.userId)) {
    throw httpError(404, "Circle member not found");
  }
  const circle = await Circle.findOne({ _id: req.params.id, ownerId: req.user._id });
  if (!circle) throw httpError(404, "Circle not found");
  if (String(req.params.userId) === String(circle.ownerId)) throw httpError(400, "Circle owners cannot remove themselves");
  const membership = await CircleMember.findOneAndUpdate({
    circleId: circle._id,
    userId: req.params.userId,
    status: "active",
    role: "member"
  }, { $set: { status: "removed", removedAt: new Date() } }, { new: true });
  if (!membership) throw httpError(404, "Circle member not found");
  await Notification.create({
    userId: membership.userId,
    type: "circle",
    title: "Circle membership updated",
    message: `You are no longer a member of ${circle.name}.`,
    resourceType: "Circle",
    resourceId: circle._id
  });
  await AuditLog.create({
    actorId: req.user._id,
    action: "circle.member.removed",
    resourceType: "Circle",
    resourceId: circle._id,
    metadata: { userId: String(membership.userId) }
  });
  res.status(204).end();
}));

router.delete("/:id/membership", asyncRoute(async (req, res) => {
  const membership = await requireMembership(req.params.id, req.user._id);
  if (membership.role === "owner") throw httpError(409, "The circle owner must delete the circle or transfer ownership before leaving");
  membership.status = "removed";
  membership.removedAt = new Date();
  await membership.save();
  await AuditLog.create({
    actorId: req.user._id,
    action: "circle.member.left",
    resourceType: "Circle",
    resourceId: membership.circleId._id
  });
  res.status(204).end();
}));

router.delete("/:id", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Circle not found");
  const circle = await Circle.findOneAndDelete({ _id: req.params.id, ownerId: req.user._id });
  if (!circle) throw httpError(404, "Circle not found");
  await Promise.all([
    CircleMember.deleteMany({ circleId: circle._id }),
    CircleInvitation.deleteMany({ circleId: circle._id })
  ]);
  await AuditLog.create({
    actorId: req.user._id,
    action: "circle.deleted",
    resourceType: "Circle",
    resourceId: circle._id
  });
  res.status(204).end();
}));

module.exports = router;
