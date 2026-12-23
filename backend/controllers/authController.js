const mongoose = require("mongoose");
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
  res.json({ user: await authService.loginWithPassword(req.body, res) });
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
  res.json(await authService.currentUser(req.user));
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
    res.redirect(`${getFrontendUrl()}/#google=failed&reason=${encodeURIComponent(failureCode)}`);
  }
}

module.exports = {
  csrf,
  register,
  login,
  logout,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
  changePassword,
  sessions,
  revokeSession,
  me,
  googleStatus,
  googleStart,
  googleCallback
};
