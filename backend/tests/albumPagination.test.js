const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { Album, AlbumItem, AlbumMember, Session, User } = require("../src/models");

function authCookie(userId, secret) {
  const token = jwt.sign({ sub: userId, jti: "session" }, secret, { issuer: "gallerio" });
  return `gallerio_session=${token}; gallerio_csrf=test-csrf`;
}

test("album detail limits results and reports pagination metadata", async () => {
  const originals = {
    albumFindById: Album.findById,
    itemAggregate: AlbumItem.aggregate,
    memberFindOne: AlbumMember.findOne,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const albumId = "507f1f77bcf86cd799439012";
  let pipeline;
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";
  User.findById = async () => ({ _id: userId, accountStatus: "active" });
  Session.findOne = async () => ({ _id: "session" });
  Album.findById = async () => ({ _id: albumId, ownerId: userId, name: "Shared memories", description: "", type: "private" });
  AlbumItem.aggregate = async value => {
    pipeline = value;
    return [{ total: [{ count: 50 }], items: [] }];
  };

  try {
    const response = await request(app)
      .get(`/api/albums/${albumId}?page=2&limit=24`)
      .set("Cookie", authCookie(userId, process.env.JWT_SECRET));

    assert.equal(response.status, 200);
    assert.equal(response.body.page, 2);
    assert.equal(response.body.limit, 24);
    assert.equal(response.body.total, 50);
    assert.equal(response.body.pages, 3);
    assert.ok(pipeline.some(stage => stage.$match?.["asset.deletedAt"] === null));
    const itemStages = pipeline.find(stage => stage.$facet).$facet.items;
    assert.equal(itemStages.find(stage => stage.$skip !== undefined).$skip, 24);
    assert.equal(itemStages.find(stage => stage.$limit !== undefined).$limit, 24);
  } finally {
    Album.findById = originals.albumFindById;
    AlbumItem.aggregate = originals.itemAggregate;
    AlbumMember.findOne = originals.memberFindOne;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
