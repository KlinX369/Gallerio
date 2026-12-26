const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
const { Session, Call, Connection, User } = require("../models");

function parseCookie(header) {
  const cookies = {};
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return cookies;
}

function frontendOrigins() {
  return new Set(String(process.env.FRONTEND_ORIGINS || process.env.FRONTEND_URL || "http://localhost:5173")
    .split(",").map(value => value.trim()).filter(Boolean));
}

async function attachCallSignaling(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin || frontendOrigins().has(origin) || origin === "http://localhost:5173" || origin === "http://localhost:3000") {
          callback(null, true);
          return;
        }
        callback(new Error("Origin not allowed"));
      },
      credentials: true
    }
  });

  const userSockets = new Map();

  io.use(async (socket, next) => {
    try {
      const token = parseCookie(socket.handshake.headers.cookie).gallerio_session;
      if (!token) throw new Error("Authentication required");
      const payload = jwt.verify(token, process.env.JWT_SECRET, { issuer: "gallerio", algorithms: ["HS256"] });
      const user = await User.findById(payload.sub).select("_id accountStatus");
      if (!user || user.accountStatus !== "active") throw new Error("Authentication required");
      const session = await Session.findOne({
        tokenId: payload.jti,
        userId: user._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() }
      });
      if (!session) throw new Error("Authentication required");
      socket.data.userId = String(user._id);
      next();
    } catch {
      next(new Error("Authentication required"));
    }
  });

  async function authorizedPeer(callId, userId) {
    if (!callId) return null;
    const call = await Call.findById(callId);
    if (!call) return null;
    if (![String(call.callerId), String(call.calleeId)].includes(String(userId))) return null;
    const peerId = String(call.callerId) === String(userId) ? String(call.calleeId) : String(call.callerId);
    const trusted = await Connection.exists({
      status: "accepted",
      $or: [
        { userA: userId, userB: peerId },
        { userA: peerId, userB: userId }
      ]
    });
    return trusted ? { call, peerId } : null;
  }

  function emitToUser(userId, event, payload) {
    const socketId = userSockets.get(String(userId));
    if (socketId) io.to(socketId).emit(event, payload);
  }

  io.on("connection", socket => {
    const userId = socket.data.userId;
    userSockets.set(userId, socket.id);

    socket.on("call-user", async ({ targetUserId, callId, offer, caller } = {}) => {
      const authorized = await authorizedPeer(callId, userId);
      if (!authorized || authorized.peerId !== String(targetUserId)) return;
      emitToUser(targetUserId, "incoming-call", { callId, offer, caller: caller || { userId } });
    });

    socket.on("answer-call", async ({ callId, answer } = {}) => {
      const authorized = await authorizedPeer(callId, userId);
      if (!authorized) return;
      emitToUser(authorized.call.callerId, "call-answered", { callId, answer, answeredBy: userId });
    });

    socket.on("ice-candidate", async ({ callId, candidate } = {}) => {
      const authorized = await authorizedPeer(callId, userId);
      if (!authorized) return;
      emitToUser(authorized.peerId, "peer-ice-candidate", { callId, candidate, fromUserId: userId });
    });

    socket.on("end-call", async ({ callId, reason } = {}) => {
      const authorized = await authorizedPeer(callId, userId);
      if (!authorized) return;
      emitToUser(authorized.peerId, "call-ended", { callId, reason: String(reason || "hangup").slice(0, 64), endedBy: userId });
    });

    socket.on("disconnect", () => {
      if (userSockets.get(userId) === socket.id) userSockets.delete(userId);
    });
  });

  return { io, userSockets };
}

module.exports = { attachCallSignaling };
