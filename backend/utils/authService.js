const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { OAuth2Client } = require("google-auth-library");
const { User, Session, OAuthTransaction, LoginChallenge, TrustedDevice, AuditLog } = require("../src/models");
const { httpError } = require("./http");
const { sendEmail } = require("./sendEmail");
const { getFrontendUrl, getFrontendOrigins } = require("./urls");
const { findPendingInvitation, acceptInvitation } = require("../src/services/connectionInvitations");
const { findPendingCircleInvitation, acceptCircleInvitation } = require("../src/services/circleInvitations");

const oauthTransactions = new Map();

function isLoopbackUrl(value) {
  try {
    const parsed = new URL(value);
    return ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
  } catch {
    return false;
  }
}

function isProductionDeployment() {
  const urls = [process.env.BACKEND_URL, process.env.FRONTEND_URL];
  return process.env.NODE_ENV === "production" && !urls.some(isLoopbackUrl);
}

function cookieOptions(maxAge) {
  const productionDeployment = isProductionDeployment();
  return { httpOnly: true, secure: productionDeployment, sameSite: productionDeployment ? "none" : "lax", maxAge, path: "/" };
}

function setCsrfCookie(res) {
  const token = crypto.randomBytes(32).toString("hex");
  const productionDeployment = isProductionDeployment();
  res.cookie("gallerio_csrf", token, { httpOnly: false, secure: productionDeployment, sameSite: productionDeployment ? "none" : "lax", path: "/" });
  return token;
}

async function registerAccount({ displayName, email, password, invitationToken, circleInvitationToken, mfaEnabled }, frontendOrigin) {
  if (!displayName || !email || !password) throw httpError(400, "Display name, email and password are required");
  if (!isStrongPassword(password)) throw httpError(400, "Password must be at least 12 characters and include uppercase, lowercase, number, and symbol characters");
  if (String(displayName).trim().length < 2 || String(displayName).trim().length > 80) throw httpError(400, "Display name must be between 2 and 80 characters");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) throw httpError(400, "Enter a valid email address");
  const normalizedEmail = String(email).trim().toLowerCase();
  if (invitationToken) await findPendingInvitation(invitationToken, normalizedEmail);
  if (circleInvitationToken) await findPendingCircleInvitation(circleInvitationToken, normalizedEmail);
  if (await User.exists({ email: normalizedEmail })) throw httpError(409, "An account with this email already exists");
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({
    displayName: String(displayName).trim(),
    email: normalizedEmail,
    passwordHash,
    mfaEnabled: mfaEnabled === true,
    onboardingTourPending: true
  });
  if (mongoose.connection.readyState === 1) {
    await AuditLog.create({
      actorId: user._id,
      action: "account.register",
      resourceType: "User",
      resourceId: user._id,
      metadata: { email: normalizedEmail }
    }).catch(error => console.error("Could not record account registration audit event", error.message));
  }
  try {
    await issueEmailVerification(
      user,
      frontendOrigin,
      invitationToken,
      circleInvitationToken,
      Boolean(invitationToken || circleInvitationToken)
    );
  } catch (error) {
    await User.deleteOne({ _id: user._id });
    throw error;
  }
  return { id: String(user._id), displayName: user.displayName, email: user.email };
}

async function loginWithPassword({ email, password, trustedDeviceToken }, res) {
  if (!email || !password) throw httpError(400, "Email and password are required");
  const user = await User.findOne({ email: String(email).trim().toLowerCase() }).select("+passwordHash");
  if (!user || !await bcrypt.compare(password, user.passwordHash || "")) throw httpError(401, "Invalid email or password");
  if (user.accountStatus !== "active") {
    const error = httpError(403, "Your account is suspended.");
    error.code = "account_suspended";
    throw error;
  }
  if (!user.emailVerifiedAt) throw httpError(403, "Verify your email address before signing in");
  if (trustedDeviceToken) {
    const tokenHash = crypto.createHash("sha256").update(String(trustedDeviceToken)).digest("hex");
    const trusted = await TrustedDevice.findOne({ userId: user._id, tokenHash, expiresAt: { $gt: new Date() } }).select("+tokenHash");
    if (trusted) {
      trusted.lastUsedAt = new Date();
      await trusted.save();
      return createAuthenticatedSession(user, res);
    }
  }
  return issueLoginChallenge(user);
}

function setTrustedDeviceCookie(res, token) {
  res.cookie("gallerio_trusted_device", token, cookieOptions(30 * 24 * 60 * 60 * 1000));
}

async function trustCurrentDevice(user, res) {
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  await TrustedDevice.create({
    userId: user._id,
    tokenHash,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  });
  setTrustedDeviceCookie(res, token);
  return createAuthenticatedSession(user, res);
}

async function issueLoginChallenge(user) {
  const code = String(crypto.randomInt(100000, 1000000));
  await LoginChallenge.deleteMany({ userId: user._id, consumedAt: null });
  const challenge = await LoginChallenge.create({
    userId: user._id,
    codeHash: crypto.createHash("sha256").update(code).digest("hex"),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000)
  });
  await sendEmail({
    to: user.email,
    subject: "Your Gallerio sign-in code",
    text: `Your Gallerio MFA sign-in code is ${code}\n\nThis code expires in 10 minutes and can only be used once.`,
    otp: code
  });
  return { mfaRequired: true, challengeId: String(challenge._id) };
}

async function verifyLoginChallenge({ challengeId, code, trustDevice }, res) {
  if (!mongoose.isValidObjectId(challengeId) || !/^\d{6}$/.test(String(code))) throw httpError(400, "Enter a valid sign-in code");
  const challenge = await LoginChallenge.findOne({
    _id: challengeId,
    consumedAt: null,
    expiresAt: { $gt: new Date() }
  }).select("+codeHash");
  const codeHash = crypto.createHash("sha256").update(String(code)).digest("hex");
  if (!challenge || challenge.codeHash !== codeHash) throw httpError(401, "Sign-in code is invalid or expired");
  const user = await User.findById(challenge.userId);
  if (!user || user.accountStatus !== "active") throw httpError(403, "Account is unavailable");
  challenge.consumedAt = new Date();
  await challenge.save();
  if (trustDevice === true) return trustCurrentDevice(user, res);
  return createAuthenticatedSession(user, res);
}

async function createAuthenticatedSession(user, res) {
  const tokenId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await Session.create({ userId: user._id, tokenId, expiresAt });
  const token = jwt.sign({ sub: String(user._id), jti: tokenId }, process.env.JWT_SECRET, { issuer: "gallerio", algorithm: "HS256", expiresIn: "7d" });
  res.cookie("gallerio_session", token, cookieOptions(7 * 24 * 60 * 60 * 1000));
  setCsrfCookie(res);
  return { id: String(user._id), displayName: user.displayName, email: user.email, isAdmin: user.role === "admin" };
}

async function logout(req, res) {
  if (req.session) await Session.updateOne({ _id: req.session._id }, { $set: { revokedAt: new Date() } });
  res.clearCookie("gallerio_session", { path: "/" });
  res.clearCookie("gallerio_csrf", { path: "/" });
}

async function currentUser(user) {
  return {
    id: String(user._id),
    displayName: user.displayName,
    email: user.email,
    profilePhotoId: user.profilePhotoId ? String(user.profilePhotoId) : null,
    emailVerifiedAt: user.emailVerifiedAt,
    accountStatus: user.accountStatus,
    storageUsed: user.storageUsed,
    storageQuota: user.storageQuota,
    onboardingTourPending: user.onboardingTourPending === true,
    mfaEnabled: user.mfaEnabled === true,
    isAdmin: user.role === "admin"
  };
}

async function listSessions(userId, currentTokenId) {
  const sessions = await Session.find({ userId, revokedAt: null, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 });
  return sessions.map(session => ({ id: String(session._id), current: session.tokenId === currentTokenId, createdAt: session.createdAt, expiresAt: session.expiresAt }));
}

async function revokeSession(userId, sessionId, currentTokenId) {
  const session = await Session.findOne({ _id: sessionId, userId });
  if (!session) throw httpError(404, "Session not found");
  session.revokedAt = new Date();
  await session.save();
}

async function changePassword({ userId, currentPassword, newPassword }) {
  if (!isStrongPassword(newPassword)) throw httpError(400, "Password must be at least 12 characters and include uppercase, lowercase, number, and symbol characters");
  const user = await User.findById(userId).select("+passwordHash");
  if (!user || !await bcrypt.compare(currentPassword || "", user.passwordHash || "")) throw httpError(400, "Current password is incorrect");
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  await user.save();
  await Session.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (mongoose.connection.readyState === 1) {
    await AuditLog.create({
      actorId: user._id,
      action: "account.password.change",
      resourceType: "User",
      resourceId: user._id,
      metadata: {}
    }).catch(error => console.error("Could not record password change audit event", error.message));
  }
  return { changed: true };
}

async function issueEmailVerification(user, frontendOrigin, invitationToken, circleInvitationToken, required = false) {
  const token = crypto.randomBytes(32).toString("hex");
  user.verificationTokenHash = crypto.createHash("sha256").update(token).digest("hex");
  user.verificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await user.save();
  const inviteQuery = invitationToken ? `&invite=${encodeURIComponent(invitationToken)}` : "";
  const circleInviteQuery = circleInvitationToken ? `&circleInvite=${encodeURIComponent(circleInvitationToken)}` : "";
  try {
    await sendEmail({
      to: user.email,
      subject: "Verify your Gallerio account",
      text: `Verify your Gallerio account:\n\n${getFrontendUrl(frontendOrigin)}/#verify=${token}${inviteQuery}${circleInviteQuery}\n\nThis link expires in 24 hours and can only be used once.`,
      actionUrl: `${getFrontendUrl(frontendOrigin)}/#verify=${token}${inviteQuery}${circleInviteQuery}`,
      actionLabel: "Verify account"
    });
  } catch (error) {
    if (required || process.env.NODE_ENV === "production") throw httpError(503, "Account verification email could not be delivered");
  }
}

async function verifyEmail(token, invitationToken, circleInvitationToken) {
  if (!token || typeof token !== "string" || token.length < 32) throw httpError(400, "Invalid verification token");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const user = await User.findOne({
    verificationTokenHash: tokenHash,
    verificationExpiresAt: { $gt: new Date() }
  }).select("+verificationTokenHash +verificationExpiresAt");
  if (!user) throw httpError(400, "Verification token is invalid or has already been used");
  const invitation = invitationToken ? await findPendingInvitation(invitationToken, user.email) : null;
  const circleInvitation = circleInvitationToken
    ? await findPendingCircleInvitation(circleInvitationToken, user.email)
    : null;
  user.emailVerifiedAt = new Date();
  user.verificationTokenHash = null;
  user.verificationExpiresAt = null;
  await user.save();
  if (invitation) await acceptInvitation(invitation, user);
  if (circleInvitation) await acceptCircleInvitation(circleInvitation, user);
  return {
    verified: true,
    invitationAccepted: Boolean(invitation),
    circleInvitationAccepted: Boolean(circleInvitation)
  };
}

async function resendVerification(email, frontendOrigin) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select("+verificationTokenHash +verificationExpiresAt");
  if (user && !user.emailVerifiedAt) await issueEmailVerification(user, frontendOrigin);
  return { message: "If an unverified account exists, a verification email has been sent." };
}

async function requestPasswordReset(email, delivery = "link", frontendOrigin) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select("+passwordResetTokenHash +passwordResetCodeHash +passwordResetExpiresAt");
  if (user) {
    user.passwordResetExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
    user.passwordResetTokenHash = null;
    user.passwordResetCodeHash = null;
    let resetSecret;
    if (delivery === "code") {
      resetSecret = String(crypto.randomInt(100000, 1000000));
      user.passwordResetCodeHash = crypto.createHash("sha256").update(`${normalizedEmail}:${resetSecret}`).digest("hex");
    } else {
      resetSecret = crypto.randomBytes(32).toString("hex");
      user.passwordResetTokenHash = crypto.createHash("sha256").update(resetSecret).digest("hex");
    }
    await user.save();
    try {
      await sendEmail({
        to: user.email,
        subject: "Reset your Gallerio password",
        text: delivery === "code"
          ? `Your Gallerio password reset code is ${resetSecret}\n\nThis code expires in 30 minutes and can only be used once.`
          : `Reset your Gallerio password:\n\n${getFrontendUrl(frontendOrigin)}/#reset=${resetSecret}\n\nThis link expires in 30 minutes and can only be used once.`,
        ...(delivery === "code" ? { otp: resetSecret } : {})
      });
    } catch (error) {
      if (process.env.NODE_ENV === "production") throw httpError(503, "Password reset email could not be delivered");
    }
  }
  return { message: "If an account exists for this email, password reset instructions have been sent." };
}

async function resetPassword({ token, code, email, newPassword }) {
  if (!isStrongPassword(newPassword)) throw httpError(400, "Password must be at least 12 characters and include uppercase, lowercase, number, and symbol characters");
  let user;
  if (code) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (!normalizedEmail || !/^\d{6}$/.test(String(code))) throw httpError(400, "Enter a valid six-digit reset code");
    const codeHash = crypto.createHash("sha256").update(`${normalizedEmail}:${String(code)}`).digest("hex");
    user = await User.findOne({
      email: normalizedEmail,
      passwordResetCodeHash: codeHash,
      passwordResetExpiresAt: { $gt: new Date() }
    }).select("+passwordHash +passwordResetTokenHash +passwordResetCodeHash +passwordResetExpiresAt");
  } else {
    if (!token || typeof token !== "string" || token.length < 32) throw httpError(400, "Invalid reset token");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() }
    }).select("+passwordHash +passwordResetTokenHash +passwordResetCodeHash +passwordResetExpiresAt");
  }
  if (!user) throw httpError(400, "Reset token is invalid or expired");
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.passwordResetTokenHash = null;
  user.passwordResetCodeHash = null;
  user.passwordResetExpiresAt = null;
  await user.save();
  await Session.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (mongoose.connection.readyState === 1) {
    await AuditLog.create({
      actorId: user._id,
      action: "account.password.reset",
      resourceType: "User",
      resourceId: user._id,
      metadata: {}
    }).catch(error => console.error("Could not record password reset audit event", error.message));
  }
  return { reset: true };
}

async function verifyPasswordResetCode({ email, code }) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!normalizedEmail || !/^\d{6}$/.test(String(code))) throw httpError(400, "Enter a valid six-digit reset code");
  const codeHash = crypto.createHash("sha256").update(`${normalizedEmail}:${String(code)}`).digest("hex");
  const user = await User.findOne({
    email: normalizedEmail,
    passwordResetCodeHash: codeHash,
    passwordResetExpiresAt: { $gt: new Date() }
  }).select("+passwordResetCodeHash +passwordResetExpiresAt");
  if (!user) throw httpError(400, "Reset code is invalid or expired");
  return { verified: true };
}

function isStrongPassword(password) {
  return typeof password === "string"
    && password.length >= 12
    && /[a-z]/.test(password)
    && /[A-Z]/.test(password)
    && /\d/.test(password)
    && /[^A-Za-z0-9]/.test(password);
}

function isGoogleConfigured() {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) return false;
  try {
    googleCallbackUrl();
    return true;
  } catch {
    return false;
  }
}

function googleCallbackUrl() {
  const configuredBackend = String(process.env.BACKEND_URL || "").split(",").map(value => value.trim()).find(Boolean);
  const backendUrl = configuredBackend || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");
  if (!backendUrl) {
    const error = httpError(503, "Google sign-in callback URL is not configured");
    error.oauthFailureCode = "oauth_config";
    throw error;
  }

  let origin;
  try {
    const parsed = new URL(backendUrl);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error("Invalid URL");
    if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:" && !isLoopbackUrl(backendUrl)) throw new Error("HTTPS is required");
    origin = parsed.origin;
  } catch {
    const error = httpError(503, "Google sign-in callback URL is invalid");
    error.oauthFailureCode = "oauth_config";
    throw error;
  }
  return new URL("/api/auth/google/callback", origin).toString();
}

function googleClient() {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    const error = httpError(503, "Google sign-in is not configured");
    error.oauthFailureCode = "oauth_config";
    throw error;
  }
  return new OAuth2Client(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, googleCallbackUrl());
}

async function beginGoogleSignIn(frontendOrigin) {
  const client = googleClient();
  const returnOrigin = getFrontendUrl(frontendOrigin);
  const nonce = crypto.randomBytes(24).toString("hex");
  const state = jwt.sign({
    purpose: "google-oauth",
    nonce,
    returnOrigin
  }, process.env.JWT_SECRET, { issuer: "gallerio", algorithm: "HS256", expiresIn: "10m" });
  const transaction = {
    stateHash: crypto.createHash("sha256").update(state).digest("hex"),
    nonceHash: crypto.createHash("sha256").update(nonce).digest("hex"),
    returnOrigin,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000)
  };
  if (mongoose.connection.readyState === 1) {
    try {
      await OAuthTransaction.create(transaction);
    } catch (error) {
      const failure = httpError(503, "Google sign-in state could not be stored");
      failure.oauthFailureCode = "oauth_state_store_unavailable";
      throw failure;
    }
  } else if (process.env.NODE_ENV === "production") {
    const error = httpError(503, "Google sign-in state storage is unavailable");
    error.oauthFailureCode = "oauth_state_store_unavailable";
    throw error;
  } else {
    oauthTransactions.set(transaction.stateHash, transaction);
  }
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "select_account",
    nonce,
    scope: ["openid", "email", "profile"],
    state
  });
}

async function finishGoogleSignIn({ code, state }, res) {
  if (!code || !state) {
    const error = httpError(400, "Invalid Google sign-in response");
    error.oauthFailureCode = "oauth_callback_invalid";
    throw error;
  }
  let payload;
  try {
    payload = jwt.verify(state, process.env.JWT_SECRET, { issuer: "gallerio", algorithms: ["HS256"] });
  } catch {
    const error = httpError(400, "Google sign-in state is invalid or expired");
    error.oauthFailureCode = "oauth_state_invalid";
    throw error;
  }
  if (payload.purpose !== "google-oauth") {
    const error = httpError(400, "Invalid Google sign-in state");
    error.oauthFailureCode = "oauth_state_invalid";
    throw error;
  }
  const stateHash = crypto.createHash("sha256").update(state).digest("hex");
  const nonceHash = crypto.createHash("sha256").update(payload.nonce || "").digest("hex");
  let transaction = null;
  if (mongoose.connection.readyState === 1) {
    try {
      transaction = await OAuthTransaction.findOneAndUpdate({
        stateHash,
        nonceHash,
        expiresAt: { $gt: new Date() },
        consumedAt: null
      }, { $set: { consumedAt: new Date() } }, { new: true })
        .select("+stateHash +nonceHash +returnOrigin +expiresAt +consumedAt");
    } catch (error) {
      const failure = httpError(503, "Google sign-in state could not be verified");
      failure.oauthFailureCode = "oauth_state_store_unavailable";
      throw failure;
    }
  } else if (process.env.NODE_ENV === "production") {
    const error = httpError(503, "Google sign-in state storage is unavailable");
    error.oauthFailureCode = "oauth_state_store_unavailable";
    throw error;
  } else {
    transaction = oauthTransactions.get(stateHash);
    oauthTransactions.delete(stateHash);
  }
  if (!transaction) {
    const replay = await OAuthTransaction.findOne({ stateHash, nonceHash }).select("+consumedAt");
    if (replay?.consumedAt) {
      const error = httpError(409, "Google sign-in callback was already completed");
      error.oauthFailureCode = "oauth_callback_replayed";
      throw error;
    }
  }
  if (!transaction || transaction.nonceHash !== nonceHash || new Date(transaction.expiresAt) <= new Date()) {
    const error = httpError(400, "Google sign-in state is invalid or has already been used");
    error.oauthFailureCode = "oauth_state_invalid";
    throw error;
  }
  async function releaseTransaction() {
    if (mongoose.connection.readyState !== 1) {
      oauthTransactions.delete(stateHash);
      return;
    }
    await OAuthTransaction.updateOne({ _id: transaction._id, consumedAt: { $ne: null } }, { $set: { consumedAt: null } });
  }

  const client = googleClient();
  let tokens;
  try {
    tokens = await client.getToken(code);
  } catch (providerError) {
    await releaseTransaction().catch(() => {});
    const error = httpError(502, "Google could not complete the authorization code exchange");
    error.oauthFailureCode = "oauth_exchange_failed";
    error.oauthProviderCode = safeGoogleProviderCode(providerError);
    throw error;
  }
  client.setCredentials(tokens.tokens);
  let ticket;
  try {
    ticket = await client.verifyIdToken({
      idToken: tokens.tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID
    });
  } catch (providerError) {
    await releaseTransaction().catch(() => {});
    const error = httpError(502, "Google identity verification failed");
    error.oauthFailureCode = "oauth_identity_failed";
    error.oauthProviderCode = safeGoogleProviderCode(providerError);
    throw error;
  }
  const googleUser = ticket.getPayload();
  if (!googleUser?.nonce || crypto.createHash("sha256").update(googleUser.nonce).digest("hex") !== nonceHash) {
    await releaseTransaction().catch(() => {});
    const error = httpError(401, "Google sign-in nonce could not be verified");
    error.oauthFailureCode = "oauth_identity_failed";
    throw error;
  }
  if (!googleUser?.sub || !googleUser.email || googleUser.email_verified !== true) {
    await releaseTransaction().catch(() => {});
    const error = httpError(401, "Google account could not be verified");
    error.oauthFailureCode = "oauth_identity_failed";
    throw error;
  }

  const normalizedEmail = googleUser.email.trim().toLowerCase();
  let user;
  try {
    user = await User.findOne({ googleId: googleUser.sub }).select("+googleId");
    if (!user) user = await User.findOne({ email: normalizedEmail }).select("+googleId");
    if (!user) {
      user = await User.create({
        displayName: String(googleUser.name || normalizedEmail.split("@")[0]).trim().slice(0, 80),
        email: normalizedEmail,
        googleId: googleUser.sub,
        emailVerifiedAt: new Date(),
        onboardingTourPending: true
      });
    } else {
      if (user.accountStatus !== "active") {
        const error = httpError(403, "Your account is suspended.");
        error.code = "account_suspended";
        error.oauthFailureCode = "account_unavailable";
        throw error;
      }
      if (user.googleId && user.googleId !== googleUser.sub) {
        const error = httpError(409, "This Google account is already linked to a different Gallerio account.");
        error.oauthFailureCode = "oauth_identity_failed";
        throw error;
      }
      user.googleId = googleUser.sub;
      if (!user.emailVerifiedAt) user.emailVerifiedAt = new Date();
    }
    user.googleProfile = {
      email: normalizedEmail,
      name: String(googleUser.name || "").trim().slice(0, 80) || null,
      picture: typeof googleUser.picture === "string" ? googleUser.picture.slice(0, 2048) : null,
      lastSyncedAt: new Date()
    };
    await user.save();
  } catch (error) {
    await releaseTransaction().catch(() => {});
    throw error;
  }
  await AuditLog.create({
    actorId: user._id,
    action: "account.google.signin",
    resourceType: "User",
    resourceId: user._id,
    metadata: { linked: Boolean(user.googleId), emailVerified: true }
  }).catch(error => console.error("Could not record Google sign-in audit event", error.message));
  const returnOrigin = getFrontendOrigins().includes(payload.returnOrigin) ? payload.returnOrigin : getFrontendUrl();
  if (user.mfaEnabled) {
    const challenge = await issueLoginChallenge(user);
    return { mfaRequired: true, challengeId: challenge.challengeId, returnOrigin };
  }
  await createAuthenticatedSession(user, res);
  return {
    user: { id: String(user._id), displayName: user.displayName, email: user.email },
    returnOrigin
  };
}

function safeGoogleProviderCode(error) {
  const value = error?.response?.data?.error || error?.code;
  return typeof value === "string" && /^[a-zA-Z0-9_.-]{1,80}$/.test(value) ? value : null;
}

module.exports = { setCsrfCookie, registerAccount, loginWithPassword, verifyLoginChallenge, logout, currentUser, listSessions, revokeSession, changePassword, verifyEmail, resendVerification, requestPasswordReset, resetPassword, verifyPasswordResetCode, isStrongPassword, isGoogleConfigured, beginGoogleSignIn, finishGoogleSignIn };
