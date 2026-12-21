const test = require("node:test");
const assert = require("node:assert/strict");
const { beginGoogleSignIn } = require("../utils/authService");

test("Google OAuth callback defaults to the persistent local backend port 5000", async () => {
  const keys = ["JWT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "BACKEND_URL", "FRONTEND_ORIGINS"];
  const originalValues = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.JWT_SECRET = "gallerio-oauth-port-test-secret-long-enough";
  process.env.GOOGLE_CLIENT_ID = "dummy-client-id.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "dummy-client-secret";
  process.env.FRONTEND_ORIGINS = "http://localhost:5173";
  delete process.env.BACKEND_URL;

  try {
    const authorizationUrl = new URL(await beginGoogleSignIn("http://localhost:5173"));
    assert.equal(
      authorizationUrl.searchParams.get("redirect_uri"),
      "http://localhost:5000/api/auth/google/callback"
    );
  } finally {
    for (const [key, value] of Object.entries(originalValues)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
