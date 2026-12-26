const mongoose = require("mongoose");
const { User, Album, MediaAsset, Session, AuditLog, AccountAppeal } = require("../src/models");
const { asyncRoute, httpError } = require("../utils/http");
const { sendEmail } = require("../utils/sendEmail");

function adminEmail() {
  return String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
}

function publicUser(user) {
  return {
    id: String(user._id),
    displayName: user.displayName,
    email: user.email,
    accountStatus: user.accountStatus,
    emailVerified: Boolean(user.emailVerifiedAt),
    storageUsed: user.storageUsed,
    storageQuota: user.storageQuota,
    suspendedAt: user.suspendedAt || null,
    deletionScheduledAt: user.deletionScheduledAt || null,
    createdAt: user.createdAt,
    isAdmin: user.email === adminEmail()
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const summary = asyncRoute(async (req, res) => {
  const [userCount, activeUsers, suspendedUsers, photoCount, albumCount, storage, events] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ accountStatus: "active" }),
    User.countDocuments({ accountStatus: "suspended" }),
    MediaAsset.countDocuments(),
    Album.countDocuments(),
    User.aggregate([{ $group: { _id: null, used: { $sum: "$storageUsed" }, quota: { $sum: "$storageQuota" } } }]),
    AuditLog.find().sort({ createdAt: -1 }).limit(10).select("actorId action resourceType createdAt").populate("actorId", "displayName")
  ]);

  res.json({
    summary: {
      userCount,
      activeUsers,
      suspendedUsers,
      photoCount,
      albumCount,
      storageUsed: storage[0]?.used || 0,
      storageQuota: storage[0]?.quota || 0
    },
    recentActivity: events.map(event => ({
      id: String(event._id),
      actor: event.actorId?.displayName || "System",
      action: event.action,
      resourceType: event.resourceType || "Account",
      createdAt: event.createdAt
    }))
  });
});

const listUsers = asyncRoute(async (req, res) => {
  const page = Number.parseInt(req.query.page, 10) || 1;
  const limit = Math.min(100, Number.parseInt(req.query.limit, 10) || 25);
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (page < 1 || limit < 1 || query.length > 100) throw httpError(400, "Invalid user search or pagination");

  const filter = query
    ? { $or: [
      { displayName: new RegExp(escapeRegex(query), "i") },
      { email: new RegExp(escapeRegex(query), "i") }
    ] }
    : {};
  const [users, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("displayName email accountStatus suspendedAt deletionScheduledAt emailVerifiedAt storageUsed storageQuota createdAt"),
    User.countDocuments(filter)
  ]);

  res.json({ users: users.map(publicUser), page, pages: Math.ceil(total / limit), total });
});

const updateUserStatus = asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "User not found");
  if (!["active", "suspended"].includes(req.body.status)) throw httpError(400, "Account status must be active or suspended");

  const user = await User.findById(req.params.id).select("displayName email accountStatus suspendedAt deletionScheduledAt emailVerifiedAt storageUsed storageQuota createdAt");
  if (!user) throw httpError(404, "User not found");
  if (user.email === adminEmail() && req.body.status === "suspended") {
    throw httpError(400, "The configured administrator account cannot be suspended here");
  }

  const nextStatus = req.body.status;
  if (user.accountStatus !== nextStatus) {
    user.accountStatus = nextStatus;
    if (nextStatus === "suspended") {
      user.suspendedAt = new Date();
      user.deletionScheduledAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    } else {
      user.suspendedAt = null;
      user.deletionScheduledAt = null;
    }
    await user.save();
    if (nextStatus === "suspended") {
      await Session.updateMany(
        { userId: user._id, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
      try {
        await sendEmail({
          to: user.email,
          subject: "Gallerio account suspended",
          text: `Your Gallerio account was suspended. You have 30 days to submit an appeal from the sign-in page before the account and associated data are permanently deleted. The scheduled deletion date is ${user.deletionScheduledAt.toLocaleDateString()}.`
        });
      } catch (error) {
        console.error("Could not send account suspension email", error.message);
      }
    }
    await AuditLog.create({
      actorId: req.user._id,
      action: nextStatus === "suspended" ? "admin.user.suspended" : "admin.user.reactivated",
      resourceType: "User",
      resourceId: user._id,
      metadata: { accountStatus: nextStatus }
    });
  }

  res.json({ user: publicUser(user) });
});

const updateUserQuota = asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "User not found");
  const storageQuota = Number(req.body.storageQuota);
  if (!Number.isSafeInteger(storageQuota) || storageQuota < 0 || storageQuota > 5 * 1024 * 1024 * 1024) {
    throw httpError(400, "Storage quota must be between 0 and 5 GB");
  }
  const user = await User.findById(req.params.id);
  if (!user) throw httpError(404, "User not found");
  user.storageQuota = storageQuota;
  await user.save();
  await AuditLog.create({ actorId: req.user._id, action: "admin.quota.updated", resourceType: "User", resourceId: user._id, metadata: { storageQuota } });
  res.json({ user: publicUser(user) });
});

const activity = asyncRoute(async (req, res) => {
  const events = await AuditLog.find().sort({ createdAt: -1 }).limit(100).select("actorId action resourceType resourceId createdAt metadata").populate("actorId", "displayName email");
  res.json({ events: events.map(event => ({
    id: String(event._id),
    actor: event.actorId?.displayName || "System",
    action: event.action,
    resourceType: event.resourceType,
    resourceId: event.resourceId ? String(event.resourceId) : null,
    createdAt: event.createdAt,
    metadata: event.metadata || {}
  })) });
});

const security = asyncRoute(async (req, res) => {
  const [sessions, suspended, unverified] = await Promise.all([
    Session.countDocuments({ revokedAt: null, expiresAt: { $gt: new Date() } }),
    User.countDocuments({ accountStatus: "suspended" }),
    User.countDocuments({ emailVerifiedAt: null })
  ]);
  res.json({ security: { activeSessions: sessions, suspendedAccounts: suspended, unverifiedAccounts: unverified } });
});

const sharingAudits = asyncRoute(async (req, res) => {
  const events = await AuditLog.find({ action: { $in: ["album.created", "album.deleted", "admin.user.suspended", "admin.user.reactivated"] } }).sort({ createdAt: -1 }).limit(100);
  res.json({ audits: events.map(event => ({ id: String(event._id), action: event.action, resourceType: event.resourceType, resourceId: event.resourceId ? String(event.resourceId) : null, createdAt: event.createdAt })) });
});

const listAppeals = asyncRoute(async (req, res) => {
  const appeals = await AccountAppeal.find().sort({ createdAt: -1 }).populate("userId", "displayName email accountStatus");
  res.json({ appeals: appeals.map(appeal => ({
    id: String(appeal._id),
    userId: String(appeal.userId?._id || appeal.userId),
    displayName: appeal.userId?.displayName || "Unknown",
    email: appeal.email,
    reason: appeal.reason,
    status: appeal.status,
    adminResponse: appeal.adminResponse,
    createdAt: appeal.createdAt
  })) });
});

const reviewAppeal = asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Appeal not found");
  if (!["accepted", "rejected"].includes(req.body.status)) throw httpError(400, "Invalid appeal decision");
  const appeal = await AccountAppeal.findById(req.params.id);
  if (!appeal) throw httpError(404, "Appeal not found");
  appeal.status = req.body.status;
  appeal.adminResponse = String(req.body.adminResponse || "").slice(0, 2000);
  appeal.reviewedBy = req.user._id;
  appeal.reviewedAt = new Date();
  await appeal.save();
  if (req.body.status === "accepted") {
    await User.updateOne({ _id: appeal.userId }, { $set: { accountStatus: "active", suspendedAt: null, deletionScheduledAt: null } });
  }
  await AuditLog.create({ actorId: req.user._id, action: `admin.appeal.${req.body.status}`, resourceType: "AccountAppeal", resourceId: appeal._id });
  res.json({ appeal: { id: String(appeal._id), status: appeal.status } });
});

const exportAudit = asyncRoute(async (req, res) => {
  const events = await AuditLog.find().sort({ createdAt: -1 }).limit(1000).select("action resourceType resourceId createdAt metadata");
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", 'attachment; filename="gallerio-audit.json"');
  res.send(JSON.stringify(events, null, 2));
});

module.exports = { summary, listUsers, updateUserStatus, updateUserQuota, activity, security, sharingAudits, exportAudit, listAppeals, reviewAppeal };
