const test = require("node:test");
const assert = require("node:assert/strict");
const { Album, AlbumMember, Notification } = require("../src/models");
const { notifyAlbumViewers } = require("../src/services/albumActivityNotifications");

test("album activity notices go only to other viewers and the album owner", async () => {
  const originals = {
    albumFindById: Album.findById,
    memberFind: AlbumMember.find,
    notificationInsertMany: Notification.insertMany
  };
  let inserted = [];
  Album.findById = () => ({ select: async () => ({ ownerId: "owner", name: "Family album" }) });
  AlbumMember.find = query => {
    assert.equal(query.status, "active");
    assert.equal(query["permissions.view"], true);
    assert.equal(query.userId.$ne, "actor");
    return { select: async () => [{ userId: "viewer-1" }, { userId: "actor" }] };
  };
  Notification.insertMany = async documents => { inserted = documents; };

  try {
    await notifyAlbumViewers({
      albumId: "album-1",
      actorId: "actor",
      type: "album_comment",
      title: "New album comment",
      message: "A trusted contact commented",
      resourceType: "AlbumComment",
      resourceId: "comment-1"
    });
    assert.deepEqual(inserted.map(item => String(item.userId)).sort(), ["owner", "viewer-1"]);
    assert.ok(inserted.every(item => item.message.includes("Family album")));
    assert.ok(inserted.every(item => item.resourceId === "comment-1"));
  } finally {
    Album.findById = originals.albumFindById;
    AlbumMember.find = originals.memberFind;
    Notification.insertMany = originals.notificationInsertMany;
  }
});
