const { CircleMember, Notification } = require("../models");

async function notifyCircleMembers({ circleId, actorId, type, title, message, resourceType, resourceId }) {
  const members = await CircleMember.find({
    circleId,
    status: "active",
    userId: { $ne: actorId }
  }).select("userId");
  const recipients = members.filter(member => String(member.userId) !== String(actorId));
  if (!recipients.length) return;
  await Notification.insertMany(recipients.map(member => ({
    userId: member.userId,
    type,
    title,
    message,
    resourceType,
    resourceId
  })));
}

module.exports = { notifyCircleMembers };
