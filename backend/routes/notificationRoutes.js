const express = require("express");
const mongoose = require("mongoose");
const { requireAuth } = require("../middlewares/auth");
const { Notification, PushSubscription } = require("../src/models");
const { asyncRoute, httpError } = require("../utils/http");
const { getVapidPublicKey, isPushConfigured } = require("../src/services/pushNotifications");

const router = express.Router();
router.use(requireAuth);

router.get("/push/status", asyncRoute(async (req, res) => {
  const subscription = await PushSubscription.exists({ userId: req.user._id });
  res.json({ configured: isPushConfigured(), subscribed: Boolean(subscription) });
}));

router.get("/push/public-key", asyncRoute(async (req, res) => {
  const publicKey = getVapidPublicKey();
  if (!publicKey) throw httpError(503, "Browser push notifications are not configured");
  res.json({ publicKey });
}));

router.post("/push/subscription", asyncRoute(async (req, res) => {
  if (!isPushConfigured()) throw httpError(503, "Browser push notifications are not configured");
  const endpoint = String(req.body.endpoint || "");
  const p256dh = String(req.body.keys?.p256dh || "");
  const auth = String(req.body.keys?.auth || "");
  let endpointUrl;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    throw httpError(400, "A valid push endpoint is required");
  }
  const allowedPushHost = endpointUrl.hostname === "fcm.googleapis.com"
    || endpointUrl.hostname === "updates.push.services.mozilla.com"
    || endpointUrl.hostname === "push.services.mozilla.com"
    || endpointUrl.hostname === "web.push.apple.com"
    || endpointUrl.hostname.endsWith(".push.apple.com")
    || endpointUrl.hostname.endsWith(".notify.windows.com");
  if (endpointUrl.protocol !== "https:" || !allowedPushHost || endpoint.length > 2048) {
    throw httpError(400, "A supported secure push endpoint is required");
  }
  if (!/^[A-Za-z0-9_-]{20,256}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,128}$/.test(auth)) {
    throw httpError(400, "Invalid push subscription keys");
  }
  await PushSubscription.findOneAndUpdate(
    { endpoint },
    { $set: { userId: req.user._id, endpoint, keys: { p256dh, auth } } },
    { upsert: true, new: true, runValidators: true }
  );
  res.status(201).json({ subscribed: true });
}));

router.delete("/push/subscription", asyncRoute(async (req, res) => {
  const endpoint = String(req.body.endpoint || "");
  if (!endpoint || endpoint.length > 2048) throw httpError(400, "A valid push endpoint is required");
  await PushSubscription.deleteOne({ userId: req.user._id, endpoint });
  res.status(204).end();
}));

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
