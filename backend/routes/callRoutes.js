const crypto = require("crypto");
const express = require("express");
const mongoose = require("mongoose");
const rateLimit = require("express-rate-limit");
const { requireAuth } = require("../middlewares/auth");
const { Call, CallSignal, Connection, Notification, User } = require("../src/models");
const { asyncRoute, httpError } = require("../utils/http");

const router = express.Router();
router.use(requireAuth);

const callLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true });
const signalLimiter = rateLimit({ windowMs: 60 * 1000, limit: 180, standardHeaders: true });
const liveStatuses = ["ringing", "active"];
const descriptionLimit = 100_000;

function isDescription(value, type) {
  return value && value.type === type && typeof value.sdp === "string" && value.sdp.length > 0 && value.sdp.length <= descriptionLimit;
}

async function trustedContact(userId, contactId) {
  if (!mongoose.isValidObjectId(contactId) || String(userId) === String(contactId)) {
    throw httpError(404, "Call contact not found");
  }
  const connection = await Connection.findOne({
    status: "accepted",
    $or: [
      { userA: userId, userB: contactId },
      { userA: contactId, userB: userId }
    ]
  });
  if (!connection) throw httpError(403, "Calls are available only with trusted contacts");
  const contact = await User.findById(contactId).select("_id displayName profilePhotoId accountStatus");
  if (!contact || contact.accountStatus !== "active") throw httpError(404, "Call contact not found");
  return contact;
}

function isParticipant(call, userId) {
  return String(call.callerId) === String(userId) || String(call.calleeId) === String(userId);
}

async function releaseCallLocks(callId) {
  await User.updateMany({ activeCallId: callId }, { $set: { activeCallId: null } });
}

async function endCall(call, status, reason) {
  const endedAt = new Date();
  const updated = await Call.findOneAndUpdate(
    { _id: call._id, status: { $in: liveStatuses } },
    { $set: { status, endReason: reason, endedAt }, $unset: { offer: 1, answer: 1 } },
    { new: true }
  );
  if (updated) {
    await releaseCallLocks(call._id);
    await CallSignal.deleteMany({ callId: call._id });
    await Notification.updateMany(
      { userId: call.calleeId, type: "call_incoming", resourceId: call._id, readAt: null },
      { $set: { readAt: endedAt } }
    );
    if (status === "missed") {
      await Notification.create({
        userId: call.callerId,
        type: "call_missed",
        title: "Missed call",
        message: "Your trusted contact could not answer your call.",
        resourceType: "Call",
        resourceId: call._id
      });
    }
  }
  return updated || call;
}

async function expireCallIfNeeded(call) {
  if (call.status === "setup" && Date.now() - new Date(call.createdAt).getTime() > 60_000) {
    await Call.deleteOne({ _id: call._id, status: "setup" });
    await releaseCallLocks(call._id);
    return null;
  }
  if (call.status === "ringing" && Date.now() - new Date(call.createdAt).getTime() > 45_000) {
    return endCall(call, "missed", "no-answer");
  }
  if (call.status === "active") {
    const lastCallerBeat = call.callerHeartbeatAt ? new Date(call.callerHeartbeatAt).getTime() : 0;
    const lastCalleeBeat = call.calleeHeartbeatAt ? new Date(call.calleeHeartbeatAt).getTime() : 0;
    if (Date.now() - Math.min(lastCallerBeat, lastCalleeBeat) > 120_000) {
      return endCall(call, "failed", "connection-failed");
    }
  }
  return call;
}

async function callForUser(callId, userId) {
  if (!mongoose.isValidObjectId(callId)) throw httpError(404, "Call not found");
  const call = await Call.findById(callId).select("+offer +answer");
  if (!call || !isParticipant(call, userId)) throw httpError(404, "Call not found");
  await trustedContact(userId, String(call.callerId) === String(userId) ? call.calleeId : call.callerId);
  return call;
}

async function serializeCall(call, userId, includeDescription = true) {
  const peerId = String(call.callerId) === String(userId) ? call.calleeId : call.callerId;
  const peer = await User.findById(peerId).select("_id displayName profilePhotoId");
  const result = {
    id: String(call._id),
    peer: peer ? {
      userId: String(peer._id),
      displayName: peer.displayName,
      profilePhotoId: peer.profilePhotoId ? String(peer.profilePhotoId) : null
    } : null,
    direction: String(call.callerId) === String(userId) ? "outgoing" : "incoming",
    kind: call.kind,
    status: call.status,
    startedAt: call.startedAt,
    acceptedAt: call.acceptedAt,
    endedAt: call.endedAt,
    endReason: call.endReason,
    createdAt: call.createdAt
  };
  if (includeDescription) {
    result.offer = String(call.calleeId) === String(userId) ? call.offer : null;
    result.answer = String(call.callerId) === String(userId) ? call.answer : null;
  }
  return result;
}

function iceServersForUser(userId) {
  const stunUrls = String(process.env.STUN_URLS || "stun:stun.l.google.com:19302")
    .split(",").map(value => value.trim()).filter(Boolean).slice(0, 8);
  const iceServers = stunUrls.length ? [{ urls: stunUrls }] : [];
  const turnUrls = String(process.env.TURN_URLS || "").split(",").map(value => value.trim()).filter(Boolean).slice(0, 8);
  const sharedSecret = process.env.TURN_SHARED_SECRET;
  if (turnUrls.length && sharedSecret) {
    const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60;
    const username = `${expiresAt}:${String(userId)}`;
    const credential = crypto.createHmac("sha1", sharedSecret).update(username).digest("base64");
    iceServers.push({ urls: turnUrls, username, credential });
  } else if (turnUrls.length && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    iceServers.push({
      urls: turnUrls,
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL
    });
  }
  return iceServers;
}

router.get("/ice-servers", (req, res) => {
  res.json({ iceServers: iceServersForUser(req.user._id) });
});

router.get("/current", asyncRoute(async (req, res) => {
  let call = req.user.activeCallId
    ? await Call.findById(req.user.activeCallId).select("+offer +answer")
    : null;
  if (!call) {
    call = await Call.findOne({
      $or: [{ callerId: req.user._id }, { calleeId: req.user._id }],
      status: { $in: liveStatuses }
    }).sort({ createdAt: -1 }).select("+offer +answer");
  }
  if (!call) return res.json({ call: null });
  const peerId = String(call.callerId) === String(req.user._id) ? call.calleeId : call.callerId;
  try {
    await trustedContact(req.user._id, peerId);
  } catch (error) {
    if (error.status !== 403 && error.status !== 404) throw error;
    await endCall(call, "failed", "connection-failed");
    return res.json({ call: null });
  }
  if (call.status === "ringing" || call.status === "active") {
    const heartbeatField = String(call.callerId) === String(req.user._id) ? "callerHeartbeatAt" : "calleeHeartbeatAt";
    const heartbeatAt = new Date();
    call[heartbeatField] = heartbeatAt;
    await Call.updateOne({ _id: call._id, status: { $in: liveStatuses } }, { $set: { [heartbeatField]: heartbeatAt } });
  }
  call = await expireCallIfNeeded(call);
  if (!call || !liveStatuses.includes(call.status)) return res.json({ call: null });
  res.json({ call: await serializeCall(call, req.user._id) });
}));

router.get("/history", asyncRoute(async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const calls = await Call.find({
    $or: [{ callerId: req.user._id }, { calleeId: req.user._id }],
    status: { $in: ["active", "ended", "rejected", "cancelled", "missed", "failed"] }
  }).sort({ createdAt: -1 }).limit(limit).select("-offer -answer");
  const history = await Promise.all(calls.map(call => serializeCall(call, req.user._id, false)));
  res.json({ calls: history });
}));

router.post("/", callLimiter, asyncRoute(async (req, res) => {
  const contact = await trustedContact(req.user._id, req.body.contactId);
  if (!["audio", "video"].includes(req.body.kind)) throw httpError(400, "Choose an audio or video call");
  if (!isDescription(req.body.offer, "offer")) throw httpError(400, "A valid WebRTC offer is required");

  const call = await Call.create({
    callerId: req.user._id,
    calleeId: contact._id,
    kind: req.body.kind,
    offer: { type: "offer", sdp: req.body.offer.sdp },
    callerHeartbeatAt: new Date(),
    status: "setup"
  });
  const lockIds = [String(req.user._id), String(contact._id)].sort();
  const lockedIds = [];
  try {
    for (const id of lockIds) {
      const user = await User.findOneAndUpdate(
        { _id: id, activeCallId: null, accountStatus: "active" },
        { $set: { activeCallId: call._id } },
        { new: true }
      );
      if (!user) throw httpError(409, "You or your trusted contact is already on a call");
      lockedIds.push(id);
    }
    call.status = "ringing";
    await call.save();
  } catch (error) {
    if (lockedIds.length) await User.updateMany({ _id: { $in: lockedIds }, activeCallId: call._id }, { $set: { activeCallId: null } });
    await Call.deleteOne({ _id: call._id });
    throw error;
  }
  try {
    await Notification.create({
      userId: contact._id,
      type: "call_incoming",
      title: `Incoming ${call.kind} call`,
      message: `${req.user.displayName || "A trusted contact"} is calling you.`,
      resourceType: "Call",
      resourceId: call._id
    });
  } catch (error) {
    await endCall(call, "failed", "connection-failed");
    throw error;
  }
  res.status(201).json({ call: await serializeCall(call, req.user._id) });
}));

router.post("/:id/accept", callLimiter, asyncRoute(async (req, res) => {
  if (!isDescription(req.body.answer, "answer")) throw httpError(400, "A valid WebRTC answer is required");
  const call = await callForUser(req.params.id, req.user._id);
  if (String(call.calleeId) !== String(req.user._id)) throw httpError(403, "Only the call recipient can answer");
  if (call.status !== "ringing") throw httpError(409, "This call is no longer ringing");
  if (Date.now() - new Date(call.createdAt).getTime() > 45_000) {
    await endCall(call, "missed", "no-answer");
    throw httpError(410, "This call has expired");
  }
  const now = new Date();
  const updated = await Call.findOneAndUpdate(
    { _id: call._id, status: "ringing", calleeId: req.user._id },
    { $set: { answer: { type: "answer", sdp: req.body.answer.sdp }, status: "active", acceptedAt: now, startedAt: now, calleeHeartbeatAt: now } },
    { new: true }
  ).select("+offer +answer");
  if (!updated) throw httpError(409, "This call was answered or ended on another device");
  await Notification.updateMany(
    { userId: req.user._id, type: "call_incoming", resourceId: call._id, readAt: null },
    { $set: { readAt: now } }
  );
  res.json({ call: await serializeCall(updated, req.user._id) });
}));

router.post("/:id/signals", signalLimiter, asyncRoute(async (req, res) => {
  const call = await callForUser(req.params.id, req.user._id);
  if (!liveStatuses.includes(call.status)) throw httpError(409, "This call has ended");
  if (req.body.type === "key") {
    if (!req.body.payload || typeof req.body.payload.publicKey !== "string"
      || req.body.payload.publicKey.length < 40 || req.body.payload.publicKey.length > 4096) {
      throw httpError(400, "Invalid application encryption key");
    }
    const recipientId = String(call.callerId) === String(req.user._id) ? call.calleeId : call.callerId;
    await CallSignal.create({
      callId: call._id,
      senderId: req.user._id,
      recipientId,
      type: "key",
      payload: { publicKey: req.body.payload.publicKey }
    });
    res.status(202).json({ accepted: true });
    return;
  }
  if (req.body.type !== "ice" || !req.body.payload || typeof req.body.payload.candidate !== "string"
      || req.body.payload.candidate.length > 4096
      || (req.body.payload.sdpMid !== null && req.body.payload.sdpMid !== undefined
        && (typeof req.body.payload.sdpMid !== "string" || req.body.payload.sdpMid.length > 256))
      || (req.body.payload.sdpMLineIndex !== null && req.body.payload.sdpMLineIndex !== undefined
        && (!Number.isInteger(req.body.payload.sdpMLineIndex) || req.body.payload.sdpMLineIndex < 0 || req.body.payload.sdpMLineIndex > 255))) {
    throw httpError(400, "Invalid ICE candidate");
  }
  const recipientId = String(call.callerId) === String(req.user._id) ? call.calleeId : call.callerId;
  await CallSignal.create({
    callId: call._id,
    senderId: req.user._id,
    recipientId,
    type: "ice",
    payload: {
      candidate: req.body.payload.candidate,
      ...(req.body.payload.sdpMid != null ? { sdpMid: req.body.payload.sdpMid } : {}),
      ...(req.body.payload.sdpMLineIndex != null ? { sdpMLineIndex: req.body.payload.sdpMLineIndex } : {}),
      ...(req.body.payload.usernameFragment != null ? { usernameFragment: String(req.body.payload.usernameFragment).slice(0, 256) } : {})
    }
  });
  res.status(202).json({ accepted: true });
}));

router.get("/:id/signals", asyncRoute(async (req, res) => {
  const call = await callForUser(req.params.id, req.user._id);
  let afterId = null;
  if (req.query.afterId) {
    if (!mongoose.isValidObjectId(req.query.afterId)) throw httpError(400, "Invalid signaling cursor");
    afterId = req.query.afterId;
  }
  const query = { callId: call._id, recipientId: req.user._id };
  if (afterId) query._id = { $gt: afterId };
  const signals = await CallSignal.find(query).sort({ _id: 1 }).limit(100);
  res.json({
    signals: signals.map(signal => ({
      id: String(signal._id),
      type: signal.type,
      payload: signal.payload
    })),
    status: call.status
  });
}));

router.post("/:id/end", callLimiter, asyncRoute(async (req, res) => {
  const call = await callForUser(req.params.id, req.user._id);
  if (!liveStatuses.includes(call.status)) return res.json({ call: await serializeCall(call, req.user._id, false) });
  let status = "ended";
  let reason = "hangup";
  if (call.status === "ringing") {
    if (String(call.callerId) === String(req.user._id)) {
      status = req.body.reason === "no-answer" ? "missed" : "cancelled";
      reason = status === "missed" ? "no-answer" : "cancelled";
    } else {
      status = "rejected";
      reason = "rejected";
    }
  }
  const updated = await endCall(call, status, reason);
  if (String(call.calleeId) === String(req.user._id)) {
    await Notification.updateMany(
      { userId: req.user._id, type: "call_incoming", resourceId: call._id, readAt: null },
      { $set: { readAt: new Date() } }
    );
  }
  res.json({ call: await serializeCall(updated, req.user._id, false) });
}));

module.exports = router;
