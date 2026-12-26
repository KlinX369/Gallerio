const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const app = require("../src/app");
const { Album, AlbumItem, AlbumMember, MediaAsset, Session, User } = require("../src/models");

function queryResult(value) {
  return {
    sort() { return this; },
    select() { return this; },
    limit() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  };
}

test("global search escapes terms and only returns shared media through active view grants", async () => {
  const originals = {
    albumFind: Album.find,
    itemAggregate: AlbumItem.aggregate,
    memberFind: AlbumMember.find,
    mediaFind: MediaAsset.find,
    userFind: User.find,
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    jwtSecret: process.env.JWT_SECRET
  };
  const userId = "507f1f77bcf86cd799439011";
  const sharedAlbumId = "507f1f77bcf86cd799439012";
  const albumFilterCalls = [];
  let membershipFilter;
  let pipeline;
  process.env.JWT_SECRET = "test-jwt-secret-longer-than-thirty-two-bytes";

  const user = { _id: userId, accountStatus: "active" };
  User.findById = async () => user;
  User.find = () => queryResult([]);
  Session.findOne = async () => ({ _id: "session" });
  AlbumMember.find = filter => {
    membershipFilter = filter;
    return { select: async () => [{
      albumId: sharedAlbumId,
      permissions: { view: true, download: false, comment: true }
    }] };
  };
  Album.find = filter => {
    albumFilterCalls.push(filter);
    return queryResult(filter._id?.$in
      ? [{ _id: sharedAlbumId, name: "Shared moments", description: "", type: "private" }]
      : []);
  };
  MediaAsset.find = filter => {
    assert.equal(filter.ownerId, userId);
    assert.equal(filter.originalName.$regex, "pic\\.\\*");
    return queryResult([{
      _id: "507f1f77bcf86cd799439013",
      originalName: "pic.*.jpg",
      size: 128,
      width: 20,
      height: 10,
      createdAt: new Date()
    }]);
  };
  AlbumItem.aggregate = async stages => {
    pipeline = stages;
    return [{
      albumId: sharedAlbumId,
      asset: {
        _id: "507f1f77bcf86cd799439014",
        originalName: "shared-pic.*.jpg",
        size: 256,
        width: 40,
        height: 20,
        createdAt: new Date()
      }
    }];
  };

  try {
    const token = jwt.sign({ sub: userId, jti: "session" }, process.env.JWT_SECRET, { issuer: "gallerio" });
    const response = await request(app)
      .get("/api/search")
      .query({ q: "pic.*" })
      .set("Cookie", `gallerio_session=${token}`);

    assert.equal(response.status, 200);
    assert.equal(response.body.media.length, 2);
    assert.equal(response.body.media[0].owned, true);
    assert.equal(response.body.media[1].owned, false);
    assert.equal(response.body.media[1].canDownload, false);
    assert.equal(response.body.media[1].canComment, true);
    assert.equal(response.body.media[1].albumId, sharedAlbumId);
    assert.equal(response.body.albums[0].owned, false);
    assert.equal(membershipFilter.status, "active");
    assert.equal(membershipFilter["permissions.view"], true);
    assert.equal(albumFilterCalls.length, 2);
    assert.ok(pipeline.some(stage => stage.$match?.albumId));
    assert.ok(pipeline.some(stage => stage.$lookup?.from === Album.collection.name));
  } finally {
    Album.find = originals.albumFind;
    AlbumItem.aggregate = originals.itemAggregate;
    AlbumMember.find = originals.memberFind;
    MediaAsset.find = originals.mediaFind;
    User.find = originals.userFind;
    Session.findOne = originals.sessionFindOne;
    User.findById = originals.userFindById;
    if (originals.jwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originals.jwtSecret;
  }
});
