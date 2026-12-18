const mongoose = require("mongoose");
const { User, Album, MediaAsset, Session, AuditLog } = require("../src/models");
const { asyncRoute, httpError } = require("../utils/http");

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
      .select("displayName email accountStatus emailVerifiedAt storageUsed storageQuota createdAt"),
    User.countDocuments(filter)
  ]);

  res.json({ users: users.map(publicUser), page, pages: Math.ceil(total / limit), total });
});

const updateUserStatus = asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "User not found");
  if (!["active", "suspended"].includes(req.body.status)) throw httpError(400, "Account status must be active or suspended");

  const user = await User.findById(req.params.id).select("displayName email accountStatus emailVerifiedAt storageUsed storageQuota createdAt");
  if (!user) throw httpError(404, "User not found");
  if (user.email === adminEmail() && req.body.status === "suspended") {
    throw httpError(400, "The configured administrator account cannot be suspended here");
  }

  const nextStatus = req.body.status;
  if (user.accountStatus !== nextStatus) {
    user.accountStatus = nextStatus;
    await user.save();
    if (nextStatus === "suspended") {
      await Session.updateMany(
        { userId: user._id, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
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

module.exports = { summary, listUsers, updateUserStatus };
