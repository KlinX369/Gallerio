const test = require("node:test");
const assert = require("node:assert/strict");
const { Album, AlbumItem, AlbumMember, CircleMember, CircleMoment, CircleMomentReply, MediaAsset } = require("../src/models");
const { authorizeMediaAccess } = require("../src/services/mediaAuthorization");

function mockAsset(ownerId, deletedAt = null) {
  const asset = { _id: "507f1f77bcf86cd799439011", ownerId, deletedAt };
  return { select: async () => asset };
}

test("owners can view private media that is not in an album", async () => {
  const originalFindById = MediaAsset.findById;
  const originalItemsFind = AlbumItem.find;
  MediaAsset.findById = () => mockAsset("owner");
  AlbumItem.find = async () => {
    throw new Error("Standalone owner access must not query album membership");
  };
  try {
    const asset = await authorizeMediaAccess({ userId: "owner", mediaId: "507f1f77bcf86cd799439011" });
    assert.equal(String(asset.ownerId), "owner");
  } finally {
    MediaAsset.findById = originalFindById;
    AlbumItem.find = originalItemsFind;
  }
});

test("deleted media cannot be viewed even by its owner", async () => {
  const originalFindById = MediaAsset.findById;
  MediaAsset.findById = () => mockAsset("owner", new Date());
  try {
    await assert.rejects(
      authorizeMediaAccess({ userId: "owner", mediaId: "507f1f77bcf86cd799439011" }),
      error => error.status === 404
    );
  } finally {
    MediaAsset.findById = originalFindById;
  }
});

test("shared album permissions distinguish viewing from downloading", async () => {
  const originals = {
    mediaFindById: MediaAsset.findById,
    itemFind: AlbumItem.find,
    albumFind: Album.find,
    memberExists: AlbumMember.exists,
    circleMomentFind: CircleMoment.find,
    circleMemberExists: CircleMember.exists,
    circleReplyFind: CircleMomentReply.find
  };
  MediaAsset.findById = () => mockAsset("owner");
  AlbumItem.find = () => ({ select: async () => [{ albumId: "album" }] });
  Album.find = () => ({ select: async () => [{ _id: "album", ownerId: "owner" }] });
  AlbumMember.exists = async query => query["permissions.download"] ? null : { _id: "member" };
  CircleMoment.find = () => ({ select: async () => [] });
  CircleMember.exists = async () => null;
  CircleMomentReply.find = () => ({ select: async () => [] });
  try {
    await authorizeMediaAccess({ userId: "viewer", mediaId: "507f1f77bcf86cd799439011" });
    await assert.rejects(
      authorizeMediaAccess({ userId: "viewer", mediaId: "507f1f77bcf86cd799439011", action: "download" }),
      error => error.status === 403 && /Download is not permitted/.test(error.message)
    );
  } finally {
    MediaAsset.findById = originals.mediaFindById;
    AlbumItem.find = originals.itemFind;
    Album.find = originals.albumFind;
    AlbumMember.exists = originals.memberExists;
    CircleMoment.find = originals.circleMomentFind;
    CircleMember.exists = originals.circleMemberExists;
    CircleMomentReply.find = originals.circleReplyFind;
  }
});

test("active circle members can view Moment photographs but cannot download them directly", async () => {
  const originals = {
    mediaFindById: MediaAsset.findById,
    itemFind: AlbumItem.find,
    circleMomentFind: CircleMoment.find,
    circleMemberExists: CircleMember.exists,
    circleReplyFind: CircleMomentReply.find
  };
  MediaAsset.findById = () => mockAsset("owner");
  AlbumItem.find = () => ({ select: async () => [] });
  CircleMoment.find = () => ({ select: async () => [{ circleId: "circle" }] });
  CircleMember.exists = async query => query.status === "active" ? { _id: "member" } : null;
  try {
    const asset = await authorizeMediaAccess({
      userId: "viewer",
      mediaId: "507f1f77bcf86cd799439011"
    });
    assert.equal(String(asset.ownerId), "owner");
    await assert.rejects(
      authorizeMediaAccess({
        userId: "viewer",
        mediaId: "507f1f77bcf86cd799439011",
        action: "download"
      }),
      error => error.status === 403 && /Download is not permitted/.test(error.message)
    );
  } finally {
    MediaAsset.findById = originals.mediaFindById;
    AlbumItem.find = originals.itemFind;
    CircleMoment.find = originals.circleMomentFind;
    CircleMember.exists = originals.circleMemberExists;
    CircleMomentReply.find = originals.circleReplyFind;
  }
});

test("deleted or unshared Moment photographs are not visible through circle membership", async () => {
  const originals = {
    mediaFindById: MediaAsset.findById,
    itemFind: AlbumItem.find,
    circleMomentFind: CircleMoment.find,
    circleMemberExists: CircleMember.exists,
    circleReplyFind: CircleMomentReply.find
  };
  MediaAsset.findById = () => mockAsset("owner");
  AlbumItem.find = () => ({ select: async () => [] });
  CircleMoment.find = () => ({ select: async () => [] });
  CircleMomentReply.find = () => ({ select: async () => [] });
  CircleMember.exists = async () => ({ _id: "member" });
  try {
    await assert.rejects(
      authorizeMediaAccess({
        userId: "viewer",
        mediaId: "507f1f77bcf86cd799439011"
      }),
      error => error.status === 403
    );
  } finally {
    MediaAsset.findById = originals.mediaFindById;
    AlbumItem.find = originals.itemFind;
    CircleMoment.find = originals.circleMomentFind;
    CircleMember.exists = originals.circleMemberExists;
    CircleMomentReply.find = originals.circleReplyFind;
  }
});

test("active circle members can view photographs attached to Moment replies", async () => {
  const originals = {
    mediaFindById: MediaAsset.findById,
    itemFind: AlbumItem.find,
    circleMomentFind: CircleMoment.find,
    circleReplyFind: CircleMomentReply.find,
    circleMemberExists: CircleMember.exists
  };
  MediaAsset.findById = () => mockAsset("owner");
  AlbumItem.find = () => ({ select: async () => [] });
  CircleMoment.find = () => ({ select: async () => [] });
  CircleMomentReply.find = () => ({ select: async () => [{ circleId: "circle" }] });
  CircleMember.exists = async query => query.status === "active" ? { _id: "member" } : null;
  try {
    const asset = await authorizeMediaAccess({
      userId: "viewer",
      mediaId: "507f1f77bcf86cd799439011"
    });
    assert.equal(String(asset.ownerId), "owner");
  } finally {
    MediaAsset.findById = originals.mediaFindById;
    AlbumItem.find = originals.itemFind;
    CircleMoment.find = originals.circleMomentFind;
    CircleMomentReply.find = originals.circleReplyFind;
    CircleMember.exists = originals.circleMemberExists;
  }
});
