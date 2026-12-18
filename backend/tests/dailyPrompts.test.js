const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const {
  AuditLog,
  CircleDailyPrompt,
  CircleMember,
  CircleMoment,
  Session,
  User
} = require("../src/models");
const { getOrCreateCircleDailyPrompt, localDateFor } = require("../src/services/circleDailyPrompts");

const userId = "507f1f77bcf86cd799439012";
const circleId = "507f1f77bcf86cd799439018";
const promptId = "507f1f77bcf86cd799439021";
const jwtSecret = "test-jwt-secret-longer-than-thirty-two-bytes";

function authCookie() {
  const token = jwt.sign({ sub: userId, jti: "daily-prompt-session" }, jwtSecret, { issuer: "gallerio" });
  return `gallerio_session=${token}; gallerio_csrf=daily-prompt-csrf`;
}

function setupAuth() {
  const originals = {
    userFindById: User.findById,
    sessionFindOne: Session.findOne,
    jwtSecret: process.env.JWT_SECRET
  };
  process.env.JWT_SECRET = jwtSecret;
  User.findById = async () => ({
    _id: userId,
    email: "member@example.test",
    emailVerifiedAt: new Date(),
    displayName: "Circle Member",
    accountStatus: "active"
  });
  Session.findOne = async () => ({ _id: "daily-prompt-session" });
  return () => {
    User.findById = originals.userFindById;
    Session.findOne = originals.sessionFindOne;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  };
}

function mockMembership(circle) {
  return {
    populate: async () => ({
      role: "member",
      circleId: circle
    })
  };
}

test("daily prompt date follows each circle's time zone, including date boundaries", () => {
  assert.equal(localDateFor("America/New_York", new Date("2026-03-08T04:30:00.000Z")), "2026-03-07");
  assert.equal(localDateFor("America/New_York", new Date("2026-03-08T07:30:00.000Z")), "2026-03-08");
  assert.equal(localDateFor("Asia/Tokyo", new Date("2026-03-08T04:30:00.000Z")), "2026-03-08");
});

test("a circle receives the same stored prompt for every request on its local day", async () => {
  const originalFindOne = CircleDailyPrompt.findOne;
  const originalCreate = CircleDailyPrompt.create;
  const circle = { _id: circleId, timeZone: "America/New_York" };
  const moment = new Date("2026-03-08T04:30:00.000Z");
  let storedPrompt = null;
  let createCount = 0;
  CircleDailyPrompt.findOne = async filter => filter.localDate === "2026-03-07" ? storedPrompt : null;
  CircleDailyPrompt.create = async values => {
    createCount += 1;
    storedPrompt = { _id: promptId, ...values };
    return storedPrompt;
  };
  try {
    const first = await getOrCreateCircleDailyPrompt(circle, moment);
    const second = await getOrCreateCircleDailyPrompt(circle, moment);
    assert.equal(first, second);
    assert.equal(first.localDate, "2026-03-07");
    assert.equal(typeof first.text, "string");
    assert.ok(first.text.length > 10);
    assert.equal(createCount, 1);
  } finally {
    CircleDailyPrompt.findOne = originalFindOne;
    CircleDailyPrompt.create = originalCreate;
  }
});

test("simultaneous prompt creation resolves a duplicate-key race to the saved prompt", async () => {
  const originalFindOne = CircleDailyPrompt.findOne;
  const originalCreate = CircleDailyPrompt.create;
  const circle = { _id: circleId, timeZone: "UTC" };
  const saved = { _id: promptId, circleId, localDate: "2026-03-08", text: "Shared prompt" };
  let lookupCount = 0;
  CircleDailyPrompt.findOne = async () => (++lookupCount === 1 ? null : saved);
  CircleDailyPrompt.create = async () => {
    const error = new Error("duplicate key");
    error.code = 11000;
    throw error;
  };
  try {
    const prompt = await getOrCreateCircleDailyPrompt(circle, new Date("2026-03-08T12:00:00.000Z"));
    assert.equal(prompt, saved);
  } finally {
    CircleDailyPrompt.findOne = originalFindOne;
    CircleDailyPrompt.create = originalCreate;
  }
});

test("circle members receive their shared daily prompt and response count", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    promptFindOne: CircleDailyPrompt.findOne,
    momentCount: CircleMoment.countDocuments
  };
  const circle = { _id: circleId, name: "Family", description: "", ownerId: "owner", timeZone: "UTC" };
  const prompt = { _id: promptId, localDate: "2026-03-08", text: "What made you smile today?" };
  CircleMember.findOne = () => mockMembership(circle);
  CircleMember.find = () => ({ select: async () => [] });
  CircleDailyPrompt.findOne = async () => prompt;
  CircleMoment.countDocuments = async filter => {
    assert.equal(String(filter.circleId), circleId);
    assert.equal(String(filter.dailyPromptId), promptId);
    assert.equal(filter.deletedAt, null);
    return 3;
  };
  try {
    const response = await request(app)
      .get(`/api/circles/${circleId}/daily-prompt`)
      .set("Cookie", authCookie());
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.dailyPrompt, {
      id: promptId,
      localDate: "2026-03-08",
      text: "What made you smile today?",
      responseCount: 3
    });
    assert.equal(response.body.timeZone, "UTC");
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    CircleDailyPrompt.findOne = originals.promptFindOne;
    CircleMoment.countDocuments = originals.momentCount;
    restoreAuth();
  }
});

test("a Moment response must reference the current prompt for its own circle", async () => {
  const restoreAuth = setupAuth();
  const originals = {
    memberFindOne: CircleMember.findOne,
    memberFind: CircleMember.find,
    promptFindOne: CircleDailyPrompt.findOne,
    momentCreate: CircleMoment.create,
    auditCreate: AuditLog.create
  };
  const circle = { _id: circleId, name: "Family", description: "", ownerId: "owner", timeZone: "UTC" };
  const prompt = {
    _id: promptId,
    circleId,
    localDate: localDateFor("UTC"),
    text: "What made you smile today?"
  };
  let created;
  CircleMember.findOne = () => mockMembership(circle);
  CircleMember.find = () => ({ select: async () => [] });
  CircleDailyPrompt.findOne = async query => {
    assert.equal(String(query.circleId), circleId);
    assert.equal(query.localDate, prompt.localDate);
    return prompt;
  };
  CircleMoment.create = async values => {
    created = values;
    return { _id: "507f1f77bcf86cd799439022", ...values, createdAt: new Date() };
  };
  AuditLog.create = async value => value;
  try {
    const response = await request(app)
      .post(`/api/circles/${circleId}/moments`)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", authCookie())
      .set("x-csrf-token", "daily-prompt-csrf")
      .send({ text: "A happy moment", mediaIds: [], dailyPromptId: promptId });
    assert.equal(response.status, 201);
    assert.equal(String(created.dailyPromptId), promptId);
    assert.deepEqual(response.body.moment.dailyPrompt, {
      id: promptId,
      localDate: prompt.localDate,
      text: prompt.text
    });
  } finally {
    CircleMember.findOne = originals.memberFindOne;
    CircleMember.find = originals.memberFind;
    CircleDailyPrompt.findOne = originals.promptFindOne;
    CircleMoment.create = originals.momentCreate;
    AuditLog.create = originals.auditCreate;
    restoreAuth();
  }
});
