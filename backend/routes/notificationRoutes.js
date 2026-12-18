const express = require("express");
const mongoose = require("mongoose");
const { requireAuth } = require("../middlewares/auth");
const { Notification } = require("../src/models");
const { asyncRoute, httpError } = require("../utils/http");

const router = express.Router();
router.use(requireAuth);

router.get("/", asyncRoute(async (req, res) => {
  const notifications = await Notification.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(100);
  res.json({ notifications: notifications.map(item => ({
    id: String(item._id),
    type: item.type,
    title: item.title,
    message: item.message,
    readAt: item.readAt,
    resourceType: item.resourceType,
    resourceId: item.resourceId ? String(item.resourceId) : null,
    createdAt: item.createdAt
  })) });
}));

router.patch("/:id/read", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Notification not found");
  const notification = await Notification.findOneAndUpdate({ _id: req.params.id, userId: req.user._id }, { $set: { readAt: new Date() } }, { new: true });
  if (!notification) throw httpError(404, "Notification not found");
  res.json({ notification: { id: String(notification._id), readAt: notification.readAt } });
}));

module.exports = router;
