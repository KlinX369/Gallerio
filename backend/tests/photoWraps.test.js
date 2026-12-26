const test = require("node:test");
const assert = require("node:assert/strict");
const { MediaAsset, Notification, PhotoWrap, User } = require("../src/models");
const { generatePhotoWraps, getCompletedPeriods } = require("../src/services/photoWraps");

test("completed Photo Wrap periods use Monday-based weeks and UTC month boundaries", () => {
  const periods = getCompletedPeriods(new Date("2024-03-06T16:30:00.000Z"));
  assert.deepEqual(periods, [
    { period: "daily", startsAt: new Date("2024-03-05T00:00:00.000Z"), endsAt: new Date("2024-03-06T00:00:00.000Z") },
    { period: "weekly", startsAt: new Date("2024-02-26T00:00:00.000Z"), endsAt: new Date("2024-03-04T00:00:00.000Z") },
    { period: "monthly", startsAt: new Date("2024-02-01T00:00:00.000Z"), endsAt: new Date("2024-03-01T00:00:00.000Z") }
  ]);
});

test("Photo Wrap generation stores private highlights once and creates in-app notices", async () => {
  const originals = {
    userFind: User.find,
    mediaCount: MediaAsset.countDocuments,
    mediaFind: MediaAsset.find,
    wrapExists: PhotoWrap.exists,
    wrapCreate: PhotoWrap.create,
    notificationCreate: Notification.create
  };
  const generated = [];
  const notices = [];
  const user = { _id: "user-1" };
  User.find = () => ({ select: async () => [user] });
  MediaAsset.countDocuments = async () => 3;
  MediaAsset.find = () => ({
    sort() { return this; },
    limit() { return this; },
    select() { return this; },
    lean: async () => [{ _id: "photo-1" }, { _id: "photo-2" }]
  });
  PhotoWrap.exists = async filter => generated.some(wrap =>
    wrap.userId === filter.userId && wrap.period === filter.period && wrap.startsAt.getTime() === filter.startsAt.getTime()
  );
  PhotoWrap.create = async wrap => {
    const saved = { ...wrap, _id: `wrap-${generated.length + 1}` };
    generated.push(saved);
    return saved;
  };
  Notification.create = async notice => { notices.push(notice); };

  try {
    assert.equal(await generatePhotoWraps(new Date("2024-03-06T16:30:00.000Z")), 3);
    assert.equal(await generatePhotoWraps(new Date("2024-03-06T16:30:00.000Z")), 0);
    assert.equal(generated.length, 3);
    assert.equal(generated[0].photoCount, 3);
    assert.deepEqual(generated[0].mediaIds, ["photo-1", "photo-2"]);
    assert.equal(notices.length, 3);
    assert.ok(notices.every(notice => notice.type === "photo_wrap"));
  } finally {
    User.find = originals.userFind;
    MediaAsset.countDocuments = originals.mediaCount;
    MediaAsset.find = originals.mediaFind;
    PhotoWrap.exists = originals.wrapExists;
    PhotoWrap.create = originals.wrapCreate;
    Notification.create = originals.notificationCreate;
  }
});
