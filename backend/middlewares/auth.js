const jwt = require("jsonwebtoken");
const { User, Session } = require("../src/models");
const { httpError } = require("../utils/http");

async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.gallerio_session;
    if (!token) throw httpError(401, "Authentication required");
    const payload = jwt.verify(token, process.env.JWT_SECRET, { issuer: "gallerio", algorithms: ["HS256"] });
    const user = await User.findById(payload.sub);
    if (!user || user.accountStatus !== "active") throw httpError(401, "Session is no longer valid");
    const session = await Session.findOne({ tokenId: payload.jti, userId: user._id, revokedAt: null, expiresAt: { $gt: new Date() } });
    if (!session) throw httpError(401, "Session is no longer valid");
    const now = new Date();
    if (user.lastActiveAt === null || (user.lastActiveAt instanceof Date && now.getTime() - user.lastActiveAt.getTime() >= 12 * 60 * 60 * 1000)) {
      await User.updateOne({ _id: user._id }, { $set: { lastActiveAt: now } });
    }
    req.user = user;
    req.session = session;
    next();
  } catch (error) {
    next(["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"].includes(error.name) ? httpError(401, "Authentication required") : error);
  }
}

async function optionalAuth(req, res, next) {
  const token = req.cookies?.gallerio_session;
  if (!token) return next();
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, { issuer: "gallerio", algorithms: ["HS256"] });
    const user = await User.findById(payload.sub);
    if (!user || user.accountStatus !== "active") return next();
    const session = await Session.findOne({ tokenId: payload.jti, userId: user._id, revokedAt: null, expiresAt: { $gt: new Date() } });
    if (!session) return next();
    req.user = user;
    req.session = session;
  } catch {
    // Optional auth is used for bootstrapping public UI; invalid cookies are simply anonymous.
  }
  return next();
}

module.exports = { requireAuth, optionalAuth };
