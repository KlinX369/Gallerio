const test = require("node:test");
const assert = require("node:assert/strict");
const { CircleMember, Notification } = require("../src/models");
const { notifyCircleMembers } = require("../src/services/circleActivityNotifications");

test("private-circle activity notices exclude the author and only target active members", async () => {
  const originals = {
    memberFind: CircleMember.find,
    notificationInsertMany: Notification.insertMany
  };
  let inserted = [];
  CircleMember.find = query => {
    assert.equal(query.status, "active");
    assert.equal(query.userId.$ne, "author");
    return { select: async () => [{ userId: "member-1" }, { userId: "member-2" }] };
  };
  Notification.insertMany = async documents => { inserted = documents; };

  try {
    await notifyCircleMembers({
      circleId: "circle-1",
      actorId: "author",
      type: "circle_moment",
      title: "A new Moment was shared",
      message: "A circle member shared a Moment",
      resourceType: "CircleMoment",
      resourceId: "moment-1"
    });
    assert.deepEqual(inserted.map(item => String(item.userId)), ["member-1", "member-2"]);
    assert.ok(inserted.every(item => item.type === "circle_moment"));
  } finally {
    CircleMember.find = originals.memberFind;
    Notification.insertMany = originals.notificationInsertMany;
  }
});
