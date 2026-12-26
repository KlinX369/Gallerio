const express = require("express");
const rateLimit = require("express-rate-limit");
const { requireAuth, optionalAuth } = require("../middlewares/auth");
const controller = require("../controllers/authController");

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true });
const resetCodeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true });

router.get("/csrf", controller.csrf);
router.get("/google/status", controller.googleStatus);
router.get("/google", authLimiter, controller.googleStart);
router.get("/google/callback", authLimiter, controller.googleCallback);
router.post("/register", authLimiter, controller.register);
router.post("/login", authLimiter, controller.login);
router.post("/login/mfa", resetCodeLimiter, controller.verifyLoginMfa);
router.post("/logout", requireAuth, controller.logout);
router.post("/verify-email", authLimiter, controller.verifyEmail);
router.post("/resend-verification", authLimiter, controller.resendVerification);
router.post("/forgot-password", resetCodeLimiter, controller.forgotPassword);
router.post("/reset-password", resetCodeLimiter, controller.resetPassword);
router.post("/verify-reset-code", resetCodeLimiter, controller.verifyResetCode);
router.post("/change-password", requireAuth, authLimiter, controller.changePassword);
router.get("/sessions", requireAuth, controller.sessions);
router.delete("/sessions/:id", requireAuth, controller.revokeSession);
router.get("/me", optionalAuth, controller.me);
router.put("/mfa", requireAuth, authLimiter, controller.updateMfa);
router.post("/appeal", authLimiter, controller.submitAppeal);

module.exports = router;
