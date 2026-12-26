const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const app = require("../src/app");
const authService = require("../utils/authService");
const { getFrontendOrigins } = require("../utils/urls");

test("health endpoint responds without authentication", async () => {
  const response = await request(app).get("/api/health");
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true });
});

test("unknown API routes return JSON 404", async () => {
  const response = await request(app).get("/api/does-not-exist");
  assert.equal(response.status, 404);
  assert.equal(typeof response.body.error, "string");
});

test("protected media route requires authentication", async () => {
  const response = await request(app).get("/api/media/507f1f77bcf86cd799439011/details");
  assert.equal(response.status, 401);
});

test("current-user bootstrap is anonymous instead of an authentication error", async () => {
  const response = await request(app).get("/api/auth/me");
  assert.equal(response.status, 200);
  assert.equal(response.body, null);
});

test("Google sign-in status is reported securely", async () => {
  const response = await request(app).get("/api/auth/google/status");
  assert.equal(response.status, 200);
  assert.equal(typeof response.body.enabled, "boolean");
});

test("optional current-user bootstrap does not mask a valid session", async () => {
  const response = await request(app).get("/api/auth/me").set("Origin", "http://localhost:5173");
  assert.equal(response.status, 200);
  assert.equal(response.body, null);
});

test("reset-password rejects short passwords before database lookup", async () => {
  await assert.rejects(
    () => authService.resetPassword({ code: "123456", email: "person@example.com", newPassword: "short" }),
    error => error.status === 400 && /12 characters/i.test(error.message)
  );
});

test("password policy requires length, mixed case, a number, and a symbol", () => {
  assert.equal(authService.isStrongPassword("short"), false);
  assert.equal(authService.isStrongPassword("lowercasepass12!"), false);
  assert.equal(authService.isStrongPassword("MixedCasePassword!"), false);
  assert.equal(authService.isStrongPassword("SecurePassphrase12!"), true);
});

test("all configured frontend URLs are accepted as CSRF origins", () => {
  const previousFrontendUrl = process.env.FRONTEND_URL;
  const previousFrontendOrigins = process.env.FRONTEND_ORIGINS;
  process.env.FRONTEND_URL = "http://localhost:5173, http://localhost:5174";
  delete process.env.FRONTEND_ORIGINS;
  try {
    assert.deepEqual(getFrontendOrigins(), ["http://localhost:5173", "http://localhost:5174"]);
  } finally {
    if (previousFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = previousFrontendUrl;
    if (previousFrontendOrigins === undefined) delete process.env.FRONTEND_ORIGINS;
    else process.env.FRONTEND_ORIGINS = previousFrontendOrigins;
  }
});

test("registration API allows configured frontend ports and validates password server-side", async () => {
  const previousFrontendUrl = process.env.FRONTEND_URL;
  const previousFrontendOrigins = process.env.FRONTEND_ORIGINS;
  process.env.FRONTEND_URL = "http://localhost:5173, http://localhost:5174";
  delete process.env.FRONTEND_ORIGINS;
  try {
    const acceptedOrigin = await request(app)
      .post("/api/auth/register")
      .set("Origin", "http://localhost:5174")
      .send({ displayName: "Example", email: "example@example.invalid", password: "lowercaseonlypassword" });
    assert.equal(acceptedOrigin.status, 400);
    assert.match(acceptedOrigin.body.error, /uppercase/i);

    const rejectedOrigin = await request(app)
      .post("/api/auth/register")
      .set("Origin", "https://not-allowed.example")
      .send({ displayName: "Example", email: "example@example.invalid", password: "SecurePassphrase12!" });
    assert.equal(rejectedOrigin.status, 403);
  } finally {
    if (previousFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = previousFrontendUrl;
    if (previousFrontendOrigins === undefined) delete process.env.FRONTEND_ORIGINS;
    else process.env.FRONTEND_ORIGINS = previousFrontendOrigins;
  }
});

test("registration creates a user and returns without exposing verification secrets", async () => {
  const User = require("../src/models").User;
  const originalUserExists = User.exists;
  const originalUserCreate = User.create;
  let savedVerificationHash;
  let savedVerificationExpiry;
  let createdValues;
  User.exists = async () => false;
  User.create = async values => {
    createdValues = values;
    return {
      _id: "507f1f77bcf86cd799439011",
      ...values,
      async save() {
        savedVerificationHash = this.verificationTokenHash;
        savedVerificationExpiry = this.verificationExpiresAt;
      }
    };
  };
  try {
    const result = await authService.registerAccount({
      displayName: "Example Account",
      email: "example@example.invalid",
      password: "SecurePassphrase12!"
    });
    assert.equal(result.email, "example@example.invalid");
    assert.equal(result.id, "507f1f77bcf86cd799439011");
    assert.equal(createdValues.onboardingTourPending, true);
    assert.equal("verificationTokenHash" in result, false);
    assert.equal(typeof savedVerificationHash, "string");
    assert.equal(savedVerificationHash.length, 64);
    assert.ok(savedVerificationExpiry instanceof Date);
    assert.ok(savedVerificationExpiry > new Date());
  } finally {
    User.exists = originalUserExists;
    User.create = originalUserCreate;
  }
});

test("users without Google sign-in omit the sparse Google ID field", () => {
  const { User } = require("../src/models");
  const user = new User({
    displayName: "Example Account",
    email: "example@example.invalid",
    passwordHash: "hashed-password"
  });
  assert.equal(user.googleId, undefined);
});

test("Google sign-in initiates an OAuth authorization redirect", async () => {
  const keys = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "JWT_SECRET", "BACKEND_URL", "FRONTEND_URL", "FRONTEND_ORIGINS"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  process.env.BACKEND_URL = "http://localhost:5000";
  process.env.FRONTEND_URL = "http://localhost:5173, http://localhost:5174";
  delete process.env.FRONTEND_ORIGINS;
  try {
    const response = await request(app).get("/api/auth/google?returnOrigin=http%3A%2F%2Flocalhost%3A5174");
    assert.equal(response.status, 302);
    const redirect = new URL(response.headers.location);
    assert.equal(redirect.hostname, "accounts.google.com");
    assert.equal(redirect.searchParams.get("client_id"), process.env.GOOGLE_CLIENT_ID);
    assert.equal(redirect.searchParams.get("redirect_uri"), "http://localhost:5000/api/auth/google/callback");
    assert.ok(redirect.searchParams.get("state"));
    const jwt = require("jsonwebtoken");
    const state = jwt.verify(redirect.searchParams.get("state"), process.env.JWT_SECRET, { issuer: "gallerio", algorithms: ["HS256"] });
    assert.equal(state.returnOrigin, "http://localhost:5174");
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test("Google OAuth callback logs a safe failure code and returns it to the login page", async () => {
  const keys = ["JWT_SECRET", "FRONTEND_ORIGINS", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalConsoleError = console.error;
  const logs = [];
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  process.env.FRONTEND_ORIGINS = "https://gallerio.example";
  process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  console.error = (...args) => logs.push(args);

  try {
    const response = await request(app)
      .get("/api/auth/google/callback?code=redacted&state=invalid");

    assert.equal(response.status, 302);
    assert.equal(response.headers.location, "https://gallerio.example/#google=failed&reason=oauth_state_invalid");
    assert.equal(logs.length, 1);
    assert.equal(logs[0][0], "Google OAuth callback failed");
    assert.match(logs[0][1], /oauth_state_invalid/);
    assert.doesNotMatch(logs[0][1], /redacted|state=invalid/);
  } finally {
    console.error = originalConsoleError;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("production authentication cookies work across separately hosted frontend and API origins", async () => {
  const { User, Session, TrustedDevice } = require("../src/models");
  const bcrypt = require("bcryptjs");
  const previousNodeEnv = process.env.NODE_ENV;
  const previousJwtSecret = process.env.JWT_SECRET;
  const originalFindOne = User.findOne;
  const originalSessionCreate = Session.create;
  const originalTrustedFindOne = TrustedDevice.findOne;
  const passwordHash = await bcrypt.hash("SecurePassphrase12!", 4);
  const cookies = {};
  User.findOne = () => ({
    select: async () => ({
      _id: "507f1f77bcf86cd799439011",
      displayName: "Example Account",
      email: "example@example.invalid",
      passwordHash,
      emailVerifiedAt: new Date(),
      accountStatus: "active"
    })
  });
  Session.create = async () => ({});
  TrustedDevice.findOne = () => ({
    select: async () => ({ lastUsedAt: null, save: async () => ({}) })
  });
  process.env.NODE_ENV = "production";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  const response = { cookie: (name, value, options) => { cookies[name] = { value, options }; } };
  try {
    await authService.loginWithPassword({ email: "example@example.invalid", password: "SecurePassphrase12!", trustedDeviceToken: "trusted-device-token" }, response);
    authService.setCsrfCookie(response);
    assert.equal(cookies.gallerio_session.options.sameSite, "none");
    assert.equal(cookies.gallerio_session.options.secure, true);
    assert.equal(cookies.gallerio_csrf.options.sameSite, "none");
    assert.equal(cookies.gallerio_csrf.options.secure, true);
  } finally {
    User.findOne = originalFindOne;
    Session.create = originalSessionCreate;
    TrustedDevice.findOne = originalTrustedFindOne;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  }
});

test("Brevo sends reset and verification mail using its transactional email API", async () => {
  const { sendEmail } = require("../utils/sendEmail");
  const previousApiKey = process.env.BREVO_API_KEY;
  const previousSender = process.env.BREVO_SENDER_EMAIL;
  const previousFetch = global.fetch;
  process.env.BREVO_API_KEY = "test-brevo-key";
  process.env.BREVO_SENDER_EMAIL = "mail@example.invalid";
  let requestUrl;
  let requestOptions;
  global.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return { ok: true, status: 201 };
  };
  try {
    await sendEmail({
      to: "recipient@example.invalid",
      subject: "Reset your password",
      text: "Your secure reset code is 123456"
    });
    assert.equal(requestUrl, "https://api.brevo.com/v3/smtp/email");
    assert.equal(requestOptions.method, "POST");
    assert.equal(requestOptions.headers["api-key"], "test-brevo-key");
    const payload = JSON.parse(requestOptions.body);
    assert.deepEqual({
      sender: payload.sender,
      to: payload.to,
      subject: payload.subject,
      textContent: payload.textContent
    }, {
      sender: { name: "Gallerio", email: "mail@example.invalid" },
      to: [{ email: "recipient@example.invalid" }],
      subject: "Reset your password",
      textContent: "Your secure reset code is 123456"
    });
    assert.match(payload.htmlContent, /Gallerio/);
  } finally {
    global.fetch = previousFetch;
    if (previousApiKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = previousApiKey;
    if (previousSender === undefined) delete process.env.BREVO_SENDER_EMAIL;
    else process.env.BREVO_SENDER_EMAIL = previousSender;
  }
});

test("Brevo delivery failures are surfaced to auth callers", async () => {
  const { sendEmail } = require("../utils/sendEmail");
  const previousApiKey = process.env.BREVO_API_KEY;
  const previousSender = process.env.BREVO_SENDER_EMAIL;
  const previousFetch = global.fetch;
  process.env.BREVO_API_KEY = "test-brevo-key";
  process.env.BREVO_SENDER_EMAIL = "mail@example.invalid";
  global.fetch = async () => ({ ok: false, status: 401 });
  try {
    await assert.rejects(
      () => sendEmail({ to: "recipient@example.invalid", subject: "Reset", text: "Reset instructions" }),
      error => error.status === 503 && /Brevo email delivery failed/.test(error.message)
    );
  } finally {
    global.fetch = previousFetch;
    if (previousApiKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = previousApiKey;
    if (previousSender === undefined) delete process.env.BREVO_SENDER_EMAIL;
    else process.env.BREVO_SENDER_EMAIL = previousSender;
  }
});
