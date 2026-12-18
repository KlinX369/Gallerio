const { httpError } = require("../utils/http");
const { getFrontendOrigins } = require("../utils/urls");

const csrfExempt = new Set([
  "/api/auth/register",
  "/api/auth/login",
  "/api/auth/verify-email",
  "/api/auth/resend-verification",
  "/api/auth/forgot-password",
  "/api/auth/reset-password"
]);

function csrfProtection(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const expectedOrigins = new Set(getFrontendOrigins());
  let requestOrigin;
  try {
    requestOrigin = new URL(req.get("origin") || "").origin;
  } catch {
    return next(httpError(403, "Request origin is not allowed"));
  }
  if (!expectedOrigins.has(requestOrigin)) return next(httpError(403, "Request origin is not allowed"));
  if (csrfExempt.has(req.path)) return next();
  if (!req.cookies?.gallerio_csrf || req.cookies.gallerio_csrf !== req.get("x-csrf-token")) {
    return next(httpError(403, "CSRF validation failed"));
  }
  next();
}

module.exports = { csrfProtection };
