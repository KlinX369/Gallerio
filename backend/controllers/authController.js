const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const authService = require("../utils/authService");
const { asyncRoute, httpError } = require("../utils/http");
const { getFrontendUrl } = require("../utils/urls");

function getRequestFrontendUrl(req) {
  return req.get("origin") || req.get("referer");
}

function csrf(req, res) {
  res.json({ csrfToken: authService.setCsrfCookie(res) });
}

const register = asyncRoute(async (req, res) => {
  res.status(201).json(await authService.registerAccount(req.body, getRequestFrontendUrl(req)));
});

const login = asyncRoute(async (req, res) => {
  const result = await authService.loginWithPassword({
    ...req.body,
    trustedDeviceToken: req.cookies?.gallerio_trusted_device
  }, res);
  res.json(result.mfaRequired ? result : { user: result });
});

const verifyLoginMfa = asyncRoute(async (req, res) => {
  res.json({ user: await authService.verifyLoginChallenge(req.body, res) });
});

const logout = asyncRoute(async (req, res) => {
  await authService.logout(req, res);
  res.status(204).end();
});

const verifyEmail = asyncRoute(async (req, res) => {
  res.json(await authService.verifyEmail(
    req.body.token,
    req.body.invitationToken,
    req.body.circleInvitationToken
  ));
});

const resendVerification = asyncRoute(async (req, res) => {
  res.json(await authService.resendVerification(req.body.email, getRequestFrontendUrl(req)));
});

const forgotPassword = asyncRoute(async (req, res) => {
  res.json(await authService.requestPasswordReset(req.body.email, req.body.delivery === "code" ? "code" : "link", getRequestFrontendUrl(req)));
});

const resetPassword = asyncRoute(async (req, res) => {
  res.json(await authService.resetPassword(req.body));
});

const verifyResetCode = asyncRoute(async (req, res) => {
  res.json(await authService.verifyPasswordResetCode(req.body));
});

const changePassword = asyncRoute(async (req, res) => {
  res.json(await authService.changePassword({
    userId: req.user._id,
    currentPassword: req.body.currentPassword,
    newPassword: req.body.newPassword
  }, res));
});

const sessions = asyncRoute(async (req, res) => {
  res.json({ sessions: await authService.listSessions(req.user._id, req.session.tokenId) });
});

const revokeSession = asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Session not found");
  await authService.revokeSession(req.user._id, req.params.id, req.session.tokenId);
  res.status(204).end();
});

const me = asyncRoute(async (req, res) => {
  if (!req.user) return res.json(null);
  res.json(await authService.currentUser(req.user));
});

const updateMfa = asyncRoute(async (req, res) => {
  req.user.mfaEnabled = req.body.enabled === true;
  await req.user.save();
  res.json({ enabled: req.user.mfaEnabled });
});

const submitAppeal = asyncRoute(async (req, res) => {
  const { AccountAppeal, User } = require("../src/models");
  const email = String(req.body.email || "").trim().toLowerCase();
  const reason = String(req.body.reason || "").trim();
  if (!email || reason.length < 20) throw require("../utils/http").httpError(400, "Provide your email and a clear appeal of at least 20 characters.");
  const user = await User.findOne({ email });
  if (!user || user.accountStatus !== "suspended") throw require("../utils/http").httpError(404, "No suspended account was found for this email.");
  const existing = await AccountAppeal.findOne({ userId: user._id, status: "pending" });
  if (existing) return res.json({ submitted: true, alreadyPending: true });
  await AccountAppeal.create({ userId: user._id, email, reason });
  res.status(201).json({ submitted: true });
});

function googleStatus(req, res) {
  res.json({ enabled: authService.isGoogleConfigured() });
}

const googleStart = asyncRoute(async (req, res) => {
  res.redirect(await authService.beginGoogleSignIn(req.query.returnOrigin || getRequestFrontendUrl(req)));
});

async function googleCallback(req, res) {
  try {
    if (req.query.error) {
      const error = httpError(401, "Google sign-in was cancelled");
      error.oauthFailureCode = req.query.error === "access_denied" ? "oauth_cancelled" : "oauth_provider_rejected";
      throw error;
    }
    const result = await authService.finishGoogleSignIn({ code: req.query.code, state: req.query.state }, res);
    if (result.mfaRequired) {
      res.redirect(`${result.returnOrigin}/#mfa=${encodeURIComponent(result.challengeId)}&google=1`);
      return;
    }
    res.redirect(`${result.returnOrigin}/#google=success`);
  } catch (error) {
    const failureCode = error.oauthFailureCode || "oauth_internal";
    if (failureCode !== "oauth_cancelled") {
      console.error("Google OAuth callback failed", JSON.stringify({
        failure: failureCode,
        status: Number.isInteger(error.status) ? error.status : 500,
        errorName: typeof error.name === "string" && /^[a-zA-Z0-9_.-]{1,60}$/.test(error.name) ? error.name : "Error",
        providerCode: error.oauthProviderCode || null
      }));
    }
    let failureOrigin;
    try {
      const state = req.query.state;
      if (state) {
        const payload = jwt.verify(state, process.env.JWT_SECRET, { issuer: "gallerio", algorithms: ["HS256"] });
        failureOrigin = getFrontendUrl(payload.returnOrigin);
      }
    } catch {}
    if (failureCode === "oauth_callback_replayed" && req.cookies?.gallerio_session) {
      try {
        const sessionPayload = jwt.verify(req.cookies.gallerio_session, process.env.JWT_SECRET, { issuer: "gallerio", algorithms: ["HS256"] });
        const { Session } = require("../src/models");
        const activeSession = await Session.findOne({ tokenId: sessionPayload.jti, revokedAt: null, expiresAt: { $gt: new Date() } });
        if (activeSession) {
          res.redirect(`${failureOrigin || getFrontendUrl()}/#google=success`);
          return;
        }
      } catch {}
    }
    res.redirect(`${failureOrigin || getFrontendUrl()}/#google=failed&reason=${encodeURIComponent(failureCode)}`);
  }
}

module.exports = {
  csrf,
  register,
  login,
  verifyLoginMfa,
  logout,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
  verifyResetCode,
  changePassword,
  sessions,
  revokeSession,
  me,
  updateMfa,
  submitAppeal,
  googleStatus,
  googleStart,
  googleCallback
};
