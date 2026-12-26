const { AlbumItem, AlbumMember, Album, CircleMember, CircleMoment, CircleMomentReply, MediaAsset } = require("../models");
const { httpError } = require("../../utils/http");

async function authorizeMediaAccess({ userId, mediaId, action = "view", includeStorage = false, includeDetails = false }) {
  const fields = ["ownerId", "deletedAt"];
  if (includeStorage) fields.push("+storageKey", "+thumbnailKey", "+processedKey", "+cloudinaryPublicId", "+cloudinaryOriginalUrl", "+cloudinaryThumbnailUrl", "storageProvider", "originalName");
  if (includeDetails) fields.push("originalName", "mimeType", "size", "width", "height", "createdAt");
  const asset = await MediaAsset.findById(mediaId).select(fields.join(" "));
  if (!asset || asset.deletedAt) throw httpError(404, "Media not found");
  if (String(asset.ownerId) === String(userId)) return asset;

  const items = await AlbumItem.find({ assetId: mediaId }).select("albumId");
  const albumIds = items.map(item => item.albumId);
  if (albumIds.length) {
    const albums = await Album.find({ _id: { $in: albumIds } }).select("ownerId");
    if (albums.some(album => String(album.ownerId) === String(userId))) return asset;

    const membershipQuery = {
      albumId: { $in: albums.map(album => album._id) },
      userId,
      status: "active",
      "permissions.view": true,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
    };
    if (action === "download") membershipQuery["permissions.download"] = true;
    const member = await AlbumMember.exists(membershipQuery);
    if (member) return asset;
  }

  if (action !== "download") {
    const moments = await CircleMoment.find({ mediaIds: mediaId, deletedAt: null }).select("circleId");
    const circleIds = moments.map(moment => moment.circleId);
    if (circleIds.length && await CircleMember.exists({
      circleId: { $in: circleIds },
      userId,
      status: "active"
    })) return asset;

    const replies = await CircleMomentReply.find({ mediaIds: mediaId, deletedAt: null }).select("circleId");
    const replyCircleIds = replies.map(reply => reply.circleId);
    if (replyCircleIds.length && await CircleMember.exists({
      circleId: { $in: replyCircleIds },
      userId,
      status: "active"
    })) return asset;
  }
  throw httpError(403, action === "download" ? "Download is not permitted" : "You do not have access to this photograph");
}

async function authorizeAlbumAction({ userId, albumId, permission }) {
  const album = await Album.findById(albumId);
  if (!album) throw httpError(404, "Album not found");
  if (String(album.ownerId) === String(userId)) return album;
  const member = await AlbumMember.findOne({
    albumId: album._id,
    userId,
    status: "active",
    $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
  });
  if (!member || !member.permissions[permission]) throw httpError(403, "Permission denied");
  return album;
}

module.exports = { authorizeMediaAccess, authorizeAlbumAction };
