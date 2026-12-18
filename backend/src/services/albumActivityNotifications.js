const { Album, AlbumMember, Notification } = require("../models");

async function notifyAlbumViewers({ albumId, actorId, type, title, message, resourceType, resourceId }) {
  const album = await Album.findById(albumId).select("ownerId name");
  if (!album) return;
  const members = await AlbumMember.find({
    albumId,
    status: "active",
    "permissions.view": true,
    userId: { $ne: actorId }
  }).select("userId");
  const recipients = new Set(members.map(member => String(member.userId)).filter(userId => userId !== String(actorId)));
  if (String(album.ownerId) !== String(actorId)) recipients.add(String(album.ownerId));
  if (!recipients.size) return;

  await Notification.insertMany([...recipients].map(userId => ({
    userId,
    type,
    title,
    message: `${message} in “${album.name}”.`,
    resourceType,
    resourceId
  })));
}

module.exports = { notifyAlbumViewers };
