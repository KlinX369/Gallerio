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

test("Google sign-in status is reported securely", async () => {
  const response = await request(app).get("/api/auth/google/status");
  assert.equal(response.status, 200);
  assert.equal(typeof response.body.enabled, "boolean");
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
