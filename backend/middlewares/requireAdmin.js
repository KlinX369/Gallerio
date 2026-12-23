const { httpError } = require("../utils/http");

function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") {
    return next(httpError(403, "Administrator access required"));
  }
  next();
}

module.exports = { requireAdmin };
