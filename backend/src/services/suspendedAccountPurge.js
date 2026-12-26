const models = require("../models");
const { removeStoredFile } = require("../config/storage");
const cloudinary = require("../../config/cloudinary");

async function purgeSuspendedAccounts() {
  const {
    User, Session, LoginChallenge, TrustedDevice, AccountAppeal, Connection, Invitation,
    Circle, CircleMember, CircleInvitation, CircleMoment, CircleMomentReply, CircleDailyPrompt,
    Album, AlbumMember, MediaAsset, AlbumItem, AlbumComment, MediaLike, Conversation,
    ChatMessage, Call, CallSignal, Story, ConsentRecord, AuditLog, Notification,
    PushSubscription, OAuthTransaction, PhotoWrap
  } = models;

  const users = await User.find({
    accountStatus: "suspended",
    deletionScheduledAt: { $lte: new Date(), $ne: null }
  }).select("+passwordHash");

  let purged = 0;
  for (const user of users) {
    const id = user._id;
    const media = await MediaAsset.find({ ownerId: id }).select("+storageKey +thumbnailKey +processedKey +cloudinaryPublicId storageProvider");
    for (const asset of media) {
      if (asset.storageProvider === "cloudinary" && asset.cloudinaryPublicId) {
        await cloudinary.uploader.destroy(asset.cloudinaryPublicId, { resource_type: "image", type: "authenticated", invalidate: true }).catch(() => {});
      } else {
        for (const key of new Set([asset.storageKey, asset.thumbnailKey, asset.processedKey].filter(Boolean))) {
          await removeStoredFile(key).catch(() => {});
        }
      }
    }

    const ownedAlbumIds = (await Album.find({ ownerId: id }).select("_id")).map(album => album._id);
    const ownedCircleIds = (await Circle.find({ ownerId: id }).select("_id")).map(circle => circle._id);
    const ownedConversations = await Conversation.find({ $or: [{ participantA: id }, { participantB: id }] }).select("_id");
    const conversationIds = ownedConversations.map(conversation => conversation._id);
    const ownedCalls = await Call.find({ $or: [{ callerId: id }, { calleeId: id }] }).select("_id");
    const callIds = ownedCalls.map(call => call._id);

    await Promise.all([
      Session.deleteMany({ userId: id }),
      LoginChallenge.deleteMany({ userId: id }),
      TrustedDevice.deleteMany({ userId: id }),
      AccountAppeal.deleteMany({ userId: id }),
      Connection.deleteMany({ $or: [{ userA: id }, { userB: id }] }),
      Invitation.deleteMany({ inviterId: id }),
      CircleMember.deleteMany({ $or: [{ userId: id }, { circleId: { $in: ownedCircleIds } }] }),
      CircleInvitation.deleteMany({ $or: [{ inviterId: id }, { circleId: { $in: ownedCircleIds } }] }),
      CircleMoment.deleteMany({ $or: [{ authorId: id }, { circleId: { $in: ownedCircleIds } }] }),
      CircleMomentReply.deleteMany({ $or: [{ authorId: id }, { circleId: { $in: ownedCircleIds } }] }),
      CircleDailyPrompt.deleteMany({ circleId: { $in: ownedCircleIds } }),
      Circle.deleteMany({ _id: { $in: ownedCircleIds } }),
      AlbumMember.deleteMany({ $or: [{ userId: id }, { albumId: { $in: ownedAlbumIds } }, { invitedBy: id }] }),
      AlbumItem.deleteMany({ $or: [{ albumId: { $in: ownedAlbumIds } }, { addedBy: id }, { assetId: { $in: media.map(asset => asset._id) } }] }),
      AlbumComment.deleteMany({ $or: [{ albumId: { $in: ownedAlbumIds } }, { authorId: id }, { assetId: { $in: media.map(asset => asset._id) } }] }),
      MediaLike.deleteMany({ $or: [{ userId: id }, { assetId: { $in: media.map(asset => asset._id) } }] }),
      Album.deleteMany({ _id: { $in: ownedAlbumIds } }),
      MediaAsset.deleteMany({ ownerId: id }),
      ChatMessage.deleteMany({ $or: [{ senderId: id }, { conversationId: { $in: conversationIds } }] }),
      Conversation.deleteMany({ _id: { $in: conversationIds } }),
      CallSignal.deleteMany({ $or: [{ callId: { $in: callIds } }, { senderId: id }, { recipientId: id }] }),
      Call.deleteMany({ _id: { $in: callIds } }),
      Story.deleteMany({ ownerId: id }),
      ConsentRecord.deleteMany({ $or: [{ userId: id }, { recipientId: id }] }),
      Notification.deleteMany({ userId: id }),
      PushSubscription.deleteMany({ userId: id }),
      OAuthTransaction.deleteMany({ expiresAt: { $lte: new Date() } }),
      PhotoWrap.deleteMany({ userId: id })
    ]);

    await AuditLog.updateMany({ actorId: id }, { $set: { actorId: null } });
    await User.updateMany({ profilePhotoId: { $in: media.map(asset => asset._id) } }, { $set: { profilePhotoId: null } });
    await User.deleteOne({ _id: id, accountStatus: "suspended", deletionScheduledAt: { $lte: new Date() } });
    purged += 1;
  }

  return purged;
}

module.exports = { purgeSuspendedAccounts };
