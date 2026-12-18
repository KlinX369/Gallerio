const test = require("node:test");
const assert = require("node:assert/strict");
const { Notification, User } = require("../src/models");
const emailDelivery = require("../utils/sendEmail");
const { sendActivityDigests } = require("../src/services/emailReminders");

test("activity digests send only opted-in shared album events and mark them delivered", async () => {
  const originals = {
    userFind: User.find,
    userExists: User.exists,
    notificationFind: Notification.find,
    notificationUpdateMany: Notification.updateMany,
    sendEmail: emailDelivery.sendEmail
  };
  const recipient = { _id: "user-1", email: "verified@example.test" };
  const events = [
    { _id: "event-1", title: "A new photograph was added", message: "A trusted contact added a photograph in “Shared album”." },
    { _id: "event-2", title: "New album comment", message: "A trusted contact commented in “Shared album”." }
  ];
  let deliveredEmail;
  let updated;
  User.find = filter => {
    assert.equal(filter.accountStatus, "active");
    assert.equal(filter.emailVerifiedAt.$ne, null);
    assert.equal(filter["emailPreferences.activityDigest"], true);
    return { select: () => ({ cursor: () => ({
      async *[Symbol.asyncIterator]() { yield recipient; }
    }) }) };
  };
  User.exists = async filter => filter._id === recipient._id && filter["emailPreferences.activityDigest"] === true;
  Notification.find = filter => {
    assert.equal(filter.userId, recipient._id);
    assert.deepEqual(filter.type.$in, ["album_photo_added", "album_comment", "circle_moment", "circle_moment_reply"]);
    assert.equal(filter.emailSentAt, null);
    return { sort() { return this; }, limit: async () => events };
  };
  Notification.updateMany = async (filter, update) => { updated = { filter, update }; };
  emailDelivery.sendEmail = async email => { deliveredEmail = email; };

  try {
    assert.equal(await sendActivityDigests(), 1);
    assert.equal(deliveredEmail.to, recipient.email);
    assert.ok(deliveredEmail.text.includes("Shared album"));
    assert.ok(!deliveredEmail.text.includes("comment body"));
    assert.deepEqual(updated.filter._id.$in, ["event-1", "event-2"]);
    assert.ok(updated.update.$set.emailSentAt instanceof Date);
  } finally {
    User.find = originals.userFind;
    User.exists = originals.userExists;
    Notification.find = originals.notificationFind;
    Notification.updateMany = originals.notificationUpdateMany;
    emailDelivery.sendEmail = originals.sendEmail;
  }
});
