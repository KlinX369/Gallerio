const { httpError } = require("../utils/http");

function requireAdmin(req, res, next) {
  const configuredAdmin = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  if (!configuredAdmin) return next(httpError(503, "Administrator access is not configured"));
  const requestEmail = String(req.user?.email || "").trim().toLowerCase();
  if (requestEmail !== configuredAdmin) {
    return next(httpError(403, "Administrator access required"));
  }
  next();
}

module.exports = { requireAdmin };
