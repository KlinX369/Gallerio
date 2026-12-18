const { Notification, User } = require("../models");
const emailDelivery = require("../../utils/sendEmail");
const { getFrontendUrl } = require("../../utils/urls");

const DAY_MS = 24 * 60 * 60 * 1000;

async function deliver({ user, subject, text }) {
  try {
    await emailDelivery.sendEmail({ to: user.email, subject, text });
    return true;
  } catch (error) {
    console.error("Gallerio reminder email delivery failed", error.name || "Error");
    if (error.status === 503) throw error;
    return false;
  }
}

async function sendActivityDigests() {
  const users = User.find({
    accountStatus: "active",
    emailVerifiedAt: { $ne: null },
    "emailPreferences.activityDigest": true
  }).select("_id email").cursor();
  let sent = 0;
  const siteUrl = `${getFrontendUrl()}/#notifications`;

  for await (const user of users) {
    if (!await User.exists({
      _id: user._id,
      accountStatus: "active",
      emailVerifiedAt: { $ne: null },
      "emailPreferences.activityDigest": true
    })) continue;
    const pending = await Notification.find({
      userId: user._id,
      type: { $in: ["album_photo_added", "album_comment", "circle_moment", "circle_moment_reply"] },
      emailSentAt: null
    }).sort({ createdAt: 1 }).limit(20);
    if (!pending.length) continue;

    const summary = pending.map(item => `- ${item.title}: ${item.message}`).join("\n");
    const delivered = await deliver({
      user,
      subject: "Your Gallerio shared-album activity",
      text: `Recent activity in your shared albums and private circles:\n\n${summary}\n\nVisit Gallerio to see the photographs and conversations: ${siteUrl}\n\nYou can change email reminders in Privacy & Activity settings.`
    });
    if (!delivered) continue;
    await Notification.updateMany(
      { _id: { $in: pending.map(item => item._id) }, userId: user._id, emailSentAt: null },
      { $set: { emailSentAt: new Date() } }
    );
    sent += 1;
  }
  return sent;
}

async function sendInactivityReminders(now = new Date()) {
  const inactiveBefore = new Date(now.getTime() - 14 * DAY_MS);
  const reminderAllowedBefore = new Date(now.getTime() - 30 * DAY_MS);
  const users = User.find({
    accountStatus: "active",
    emailVerifiedAt: { $ne: null },
    "emailPreferences.inactivityReminder": true,
    $and: [
      { $or: [{ lastActiveAt: null, createdAt: { $lte: inactiveBefore } }, { lastActiveAt: { $lte: inactiveBefore } }] },
      { $or: [{ lastInactivityReminderAt: null }, { lastInactivityReminderAt: { $lte: reminderAllowedBefore } }] }
    ]
  }).select("_id email").cursor();
  let sent = 0;
  const siteUrl = `${getFrontendUrl()}/#overview`;

  for await (const user of users) {
    if (!await User.exists({
      _id: user._id,
      accountStatus: "active",
      emailVerifiedAt: { $ne: null },
      "emailPreferences.inactivityReminder": true,
      $and: [
        { $or: [{ lastActiveAt: null, createdAt: { $lte: inactiveBefore } }, { lastActiveAt: { $lte: inactiveBefore } }] },
        { $or: [{ lastInactivityReminderAt: null }, { lastInactivityReminderAt: { $lte: reminderAllowedBefore } }] }
      ]
    })) continue;
    const delivered = await deliver({
      user,
      subject: "Your Gallerio memories are here when you need them",
      text: `It has been a little while since you visited Gallerio. Your private memories and shared albums are ready whenever you want to catch up.\n\nVisit Gallerio: ${siteUrl}\n\nYou can turn off inactivity reminders in Privacy & Activity settings.`
    });
    if (!delivered) continue;
    await User.updateOne(
      { _id: user._id, $or: [{ lastInactivityReminderAt: null }, { lastInactivityReminderAt: { $lte: reminderAllowedBefore } }] },
      { $set: { lastInactivityReminderAt: now } }
    );
    sent += 1;
  }
  return sent;
}

async function sendConfiguredReminders(now = new Date()) {
  const [activityDigests, inactivityReminders] = await Promise.all([
    sendActivityDigests(),
    sendInactivityReminders(now)
  ]);
  return { activityDigests, inactivityReminders };
}

module.exports = { sendConfiguredReminders, sendActivityDigests, sendInactivityReminders };
