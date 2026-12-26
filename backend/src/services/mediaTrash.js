const { MediaAsset, AlbumItem, MediaLike, PhotoWrap, User, AuditLog } = require("../models");
const { removeStoredFile } = require("../config/storage");
const { deleteAlbumComments } = require("./albumVoiceComments");
const cloudinary = require("../../config/cloudinary");

async function purgeExpiredMedia() {
  const expired = await MediaAsset.find({
    deletedAt: { $ne: null },
    purgeAt: { $lte: new Date() }
  }).select("+storageKey +thumbnailKey +processedKey +cloudinaryPublicId storageProvider");
  let purged = 0;

  for (const asset of expired) {
    if (asset.storageProvider === "cloudinary" && asset.cloudinaryPublicId) {
      await cloudinary.uploader.destroy(asset.cloudinaryPublicId, { resource_type: "image", type: "authenticated", invalidate: true }).catch(() => {});
    } else {
      const keys = new Set([asset.storageKey, asset.thumbnailKey, asset.processedKey].filter(Boolean));
      for (const key of keys) await removeStoredFile(key);
    }
    await AlbumItem.deleteMany({ assetId: asset._id });
    await deleteAlbumComments({ assetId: asset._id });
    await MediaLike.deleteMany({ assetId: asset._id });
    await PhotoWrap.updateMany({ mediaIds: asset._id }, { $pull: { mediaIds: asset._id } });
    const result = await MediaAsset.deleteOne({
      _id: asset._id,
      deletedAt: asset.deletedAt,
      purgeAt: { $lte: new Date() }
    });
    if (!result.deletedCount) continue;
    await User.updateOne({ profilePhotoId: asset._id }, { $set: { profilePhotoId: null } });
    await User.updateOne({ _id: asset.ownerId }, { $inc: { storageUsed: -asset.size } });
    await AuditLog.create({
      actorId: asset.ownerId,
      action: "media.permanently_deleted",
      resourceType: "MediaAsset",
      resourceId: asset._id
    });
    purged += 1;
  }

  return purged;
}

module.exports = { purgeExpiredMedia };
