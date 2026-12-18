const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { ChatMessage, Connection, Conversation, MediaAsset, Session, User } = require("../src/models");

function authCookie(userId, secret) {
  const token = jwt.sign({ sub: userId, jti: "session" }, secret, { issuer: "gallerio" });
  return `gallerio_session=${token}; gallerio_csrf=test-csrf`;
}

test("conversation list includes trusted contacts and recent message previews", async () => {
  const originals = {
    connectionFind: Connection.find,
    conversationFind: Conversation.find,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const contactId = "507f1f77bcf86cd799439012";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  Connection.find = () => ({
    populate: async () => [{
      userA: { _id: userId },
      userB: { _id: contactId, displayName: "Trusted contact", email: "contact@example.com", profilePhotoId: null, accountStatus: "active" }
    }]
  });
  Conversation.find = () => {
    const query = {
      populate() { return this; },
      sort() {
        return Promise.resolve([{
          _id: "507f1f77bcf86cd799439016",
          participantA: userId,
          participantB: contactId,
          lastMessageId: { text: "Hello again", contextTitle: "portrait.webp" },
          lastMessageAt: new Date("2026-12-18T12:00:00.000Z")
        }]);
      }
    };
    return query;
  };
  try {
    const response = await request(app)
      .get("/api/conversations")
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET));

    assert.equal(response.status, 200);
    assert.equal(response.body.conversations.length, 1);
    assert.equal(response.body.conversations[0].userId, contactId);
    assert.equal(response.body.conversations[0].lastMessage, "Hello again");
    assert.equal(response.body.conversations[0].lastContextTitle, "portrait.webp");
  } finally {
    Connection.find = originals.connectionFind;
    Conversation.find = originals.conversationFind;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});

test("conversation access is limited to accepted trusted contacts", async () => {
  const originals = {
    connectionFindOne: Connection.findOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const contactId = "507f1f77bcf86cd799439012";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  Connection.findOne = async () => null;
  try {
    const response = await request(app)
      .get(`/api/conversations/${contactId}/messages`)
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET));
    assert.equal(response.status, 403);
    assert.match(response.body.error, /trusted contacts/i);
  } finally {
    Connection.findOne = originals.connectionFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});

test("revoked contacts cannot retrieve contextual images from old messages", async () => {
  const originals = {
    messageFindOne: ChatMessage.findOne,
    connectionFindOne: Connection.findOne,
    conversationFindOne: Conversation.findOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const contactId = "507f1f77bcf86cd799439012";
  const conversationId = "507f1f77bcf86cd799439014";
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  Conversation.findOne = async () => ({ _id: conversationId, participantA: userId, participantB: contactId });
  Connection.findOne = async () => null;
  ChatMessage.findOne = () => {
    throw new Error("Old contextual media must not be queried after access revocation");
  };

  try {
    const response = await request(app)
      .get(`/api/conversations/${conversationId}/messages/507f1f77bcf86cd799439015/image`)
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET));
    assert.equal(response.status, 403);
    assert.equal(response.body.error, "Conversations are available only with trusted contacts");
  } finally {
    ChatMessage.findOne = originals.messageFindOne;
    Connection.findOne = originals.connectionFindOne;
    Conversation.findOne = originals.conversationFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});

test("contextual image messages resume a trusted conversation and snapshot image price", async () => {
  const originals = {
    messageCreate: ChatMessage.create,
    connectionFindOne: Connection.findOne,
    conversationFindOneAndUpdate: Conversation.findOneAndUpdate,
    mediaFindById: MediaAsset.findById,
    mediaFindOne: MediaAsset.findOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const contactId = "507f1f77bcf86cd799439012";
  const assetId = "507f1f77bcf86cd799439013";
  const conversationId = "507f1f77bcf86cd799439014";
  const messageId = "507f1f77bcf86cd799439015";
  const currentUser = { _id: userId, displayName: "Sender", profilePhotoId: null, accountStatus: "active" };
  const contact = { _id: contactId, displayName: "Recipient", profilePhotoId: null, accountStatus: "active" };
  const conversation = {
    _id: conversationId,
    async save() { this.saved = true; }
  };
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = id => String(id) === userId
    ? Promise.resolve(currentUser)
    : { select: async () => contact };
  Session.findOne = async () => ({ _id: "session" });
  Connection.findOne = async () => ({ _id: "trusted-contact" });
  MediaAsset.findById = () => ({
    select: async () => ({
      _id: assetId,
      ownerId: userId,
      deletedAt: null,
      originalName: "portrait.webp",
      price: "$25"
    })
  });
  MediaAsset.findOne = () => ({
    select: async () => ({ _id: assetId, ownerId: userId, originalName: "portrait.webp", price: "$25", deletedAt: null })
  });
  Conversation.findOneAndUpdate = async () => conversation;
  ChatMessage.create = async values => ({
    _id: messageId,
    ...values,
    createdAt: new Date("2026-12-18T12:00:00.000Z"),
    senderId: currentUser,
    async populate() { return this; }
  });

  try {
    const response = await request(app)
      .post(`/api/conversations/${contactId}/messages`)
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET))
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", "test-csrf")
      .send({ text: "What do you think?", assetId });

    assert.equal(response.status, 201);
    assert.equal(response.body.conversation.id, conversationId);
    assert.equal(response.body.message.text, "What do you think?");
    assert.deepEqual(response.body.message.context, { title: "portrait.webp", price: "$25" });
    assert.equal(conversation.lastMessageId, messageId);
    assert.equal(conversation.lastMessageText, "What do you think?");
    assert.equal(conversation.saved, true);
  } finally {
    ChatMessage.create = originals.messageCreate;
    Connection.findOne = originals.connectionFindOne;
    Conversation.findOneAndUpdate = originals.conversationFindOneAndUpdate;
    MediaAsset.findById = originals.mediaFindById;
    MediaAsset.findOne = originals.mediaFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
