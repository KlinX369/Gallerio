const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { Session, User } = require("../src/models");

test("new users can complete their first-login tour once and retain the state", async () => {
  const originals = {
    userFindById: User.findById,
    userUpdateOne: User.updateOne,
    sessionFindOne: Session.findOne,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const secret = "onboarding-tour-test-secret-longer-than-thirty-two";
  const user = {
    _id: userId,
    displayName: "New Account",
    email: "tour@example.test",
    profilePhotoId: null,
    accountStatus: "active",
    storageUsed: 0,
    storageQuota: 5000,
    onboardingTourPending: true
  };
  process.env.JWT_SECRET = secret;
  User.findById = async () => user;
  User.updateOne = async (filter, update) => {
    assert.equal(String(filter._id), userId);
    assert.equal(filter.onboardingTourPending, true);
    user.onboardingTourPending = update.$set.onboardingTourPending;
    return { matchedCount: 1, modifiedCount: 1 };
  };
  Session.findOne = async () => ({ _id: "tour-session" });

  const token = jwt.sign({ sub: userId, jti: "tour-session" }, secret, { issuer: "gallerio" });
  const withAuth = method => request(app)[method]("/api/auth/me")
    .set("Cookie", `gallerio_session=${token}`)
    .set("Origin", "http://localhost:5173");
  const completeTour = () => request(app)
    .post("/api/users/me/onboarding-tour/complete")
    .set("Cookie", `gallerio_session=${token}; gallerio_csrf=tour-csrf`)
    .set("Origin", "http://localhost:5173")
    .set("X-CSRF-Token", "tour-csrf")
    .send({});

  try {
    const firstLogin = await withAuth("get");
    assert.equal(firstLogin.status, 200);
    assert.equal(firstLogin.body.onboardingTourPending, true);

    const completed = await completeTour();
    assert.equal(completed.status, 200);
    assert.deepEqual(completed.body, { completed: true });

    const nextLogin = await withAuth("get");
    assert.equal(nextLogin.status, 200);
    assert.equal(nextLogin.body.onboardingTourPending, false);

    const repeatedCompletion = await completeTour();
    assert.equal(repeatedCompletion.status, 200);
    assert.deepEqual(repeatedCompletion.body, { completed: true });
  } finally {
    User.findById = originals.userFindById;
    User.updateOne = originals.userUpdateOne;
    Session.findOne = originals.sessionFindOne;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
