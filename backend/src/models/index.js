const mongoose = require("mongoose");

const baseOptions = { timestamps: true, versionKey: false };

const userSchema = new mongoose.Schema({
  displayName: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, trim: true, lowercase: true, unique: true, index: true },
  role: { type: String, enum: ["member", "admin"], default: "member", index: true },
  passwordHash: { type: String, select: false },
  profilePhotoId: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
  accountStatus: { type: String, enum: ["active", "suspended"], default: "active", index: true },
  suspendedAt: { type: Date, default: null },
  deletionScheduledAt: { type: Date, default: null },
  storageQuota: { type: Number, default: 5 * 1024 * 1024 * 1024 },
  storageUsed: { type: Number, default: 0 },
  emailVerifiedAt: { type: Date, default: null },
  activeCallId: { type: mongoose.Schema.Types.ObjectId, ref: "Call", default: null, index: true },
  onboardingTourPending: { type: Boolean, default: false },
  emailPreferences: {
    activityDigest: { type: Boolean, default: false },
    inactivityReminder: { type: Boolean, default: false }
  },
  lastActiveAt: { type: Date, default: null },
  lastInactivityReminderAt: { type: Date, default: null },
  verificationTokenHash: { type: String, select: false, default: null },
  verificationExpiresAt: { type: Date, select: false, default: null },
  passwordResetTokenHash: { type: String, select: false, default: null },
  passwordResetExpiresAt: { type: Date, select: false, default: null },
  passwordResetCodeHash: { type: String, select: false, default: null },
  googleId: { type: String, unique: true, sparse: true, select: false },
  googleProfile: {
    email: { type: String, trim: true, lowercase: true, default: null },
    name: { type: String, trim: true, maxlength: 80, default: null },
    picture: { type: String, trim: true, default: null },
    lastSyncedAt: { type: Date, default: null }
  },
  mfaEnabled: { type: Boolean, default: false },
  mfaEmailVerifiedAt: { type: Date, default: null }
}, baseOptions);
userSchema.index({ accountStatus: 1, "emailPreferences.activityDigest": 1 });
userSchema.index({ accountStatus: 1, "emailPreferences.inactivityReminder": 1 });

const sessionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenId: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, index: true },
  revokedAt: { type: Date, default: null },
  userAgent: { type: String, default: null },
  ipHash: { type: String, default: null }
}, baseOptions);

const accountAppealSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  reason: { type: String, required: true, trim: true, maxlength: 2000 },
  status: { type: String, enum: ["pending", "accepted", "rejected"], default: "pending", index: true },
  adminResponse: { type: String, trim: true, maxlength: 2000, default: "" },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  reviewedAt: { type: Date, default: null }
}, baseOptions);
accountAppealSchema.index({ userId: 1, status: 1 });

const loginChallengeSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  codeHash: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true },
  consumedAt: { type: Date, default: null },
  method: { type: String, enum: ["email"], default: "email" }
}, baseOptions);
loginChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const trustedDeviceSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true, unique: true, select: false },
  expiresAt: { type: Date, required: true },
  lastUsedAt: { type: Date, default: null },
  userAgentHash: { type: String, default: null }
}, baseOptions);
trustedDeviceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const connectionSchema = new mongoose.Schema({
  userA: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  userB: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  initiatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  status: { type: String, enum: ["pending", "accepted", "declined", "removed", "blocked"], default: "pending", index: true },
  acceptedAt: { type: Date, default: null }
}, baseOptions);
connectionSchema.index({ userA: 1, userB: 1 }, { unique: true });

const invitationSchema = new mongoose.Schema({
  inviterId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  recipientEmail: { type: String, trim: true, lowercase: true, default: null },
  tokenHash: { type: String, required: true, unique: true, select: false },
  expiresAt: { type: Date, required: true },
  status: { type: String, enum: ["pending", "accepted", "declined", "cancelled", "expired"], default: "pending", index: true },
  acceptedAt: { type: Date, default: null }
}, baseOptions);

const circleSchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, trim: true, maxlength: 500, default: "" },
  timeZone: { type: String, required: true, default: "UTC" }
}, baseOptions);

const circleMemberSchema = new mongoose.Schema({
  circleId: { type: mongoose.Schema.Types.ObjectId, ref: "Circle", required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  role: { type: String, enum: ["owner", "member"], required: true },
  status: { type: String, enum: ["active", "removed"], default: "active", index: true },
  invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  joinedAt: { type: Date, default: Date.now },
  removedAt: { type: Date, default: null }
}, baseOptions);
circleMemberSchema.index({ circleId: 1, userId: 1 }, { unique: true });
circleMemberSchema.index({ userId: 1, status: 1, circleId: 1 });

const circleInvitationSchema = new mongoose.Schema({
  circleId: { type: mongoose.Schema.Types.ObjectId, ref: "Circle", required: true, index: true },
  inviterId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  recipientEmail: { type: String, required: true, trim: true, lowercase: true },
  tokenHash: { type: String, required: true, unique: true, select: false },
  status: { type: String, enum: ["pending", "accepted", "cancelled"], default: "pending", index: true },
  expiresAt: { type: Date, required: true, index: true },
  acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  acceptedAt: { type: Date, default: null }
}, baseOptions);
circleInvitationSchema.index({ circleId: 1, recipientEmail: 1, status: 1 });

const circleMomentSchema = new mongoose.Schema({
  circleId: { type: mongoose.Schema.Types.ObjectId, ref: "Circle", required: true, index: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  dailyPromptId: { type: mongoose.Schema.Types.ObjectId, ref: "CircleDailyPrompt", default: null },
  text: { type: String, trim: true, maxlength: 2000, default: "" },
  mediaIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset" }],
  deletedAt: { type: Date, default: null, index: true }
}, baseOptions);
circleMomentSchema.index({ circleId: 1, deletedAt: 1, createdAt: -1, _id: -1 });
circleMomentSchema.index({ mediaIds: 1, deletedAt: 1 });
circleMomentSchema.index({ dailyPromptId: 1, deletedAt: 1, createdAt: -1 });

const circleMomentReplySchema = new mongoose.Schema({
  circleId: { type: mongoose.Schema.Types.ObjectId, ref: "Circle", required: true, index: true },
  momentId: { type: mongoose.Schema.Types.ObjectId, ref: "CircleMoment", required: true, index: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  text: { type: String, trim: true, maxlength: 2000, default: "" },
  mediaIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset" }],
  deletedAt: { type: Date, default: null, index: true }
}, baseOptions);
circleMomentReplySchema.index({ momentId: 1, deletedAt: 1, createdAt: 1, _id: 1 });
circleMomentReplySchema.index({ mediaIds: 1, deletedAt: 1 });

const circleDailyPromptSchema = new mongoose.Schema({
  circleId: { type: mongoose.Schema.Types.ObjectId, ref: "Circle", required: true, index: true },
  localDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  text: { type: String, required: true, trim: true, maxlength: 300 },
  promptIndex: { type: Number, required: true, min: 0 }
}, baseOptions);
circleDailyPromptSchema.index({ circleId: 1, localDate: 1 }, { unique: true });

const albumSchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 1000, default: "" },
  coverPhotoId: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
  type: { type: String, enum: ["private", "collaborative"], default: "private" }
}, baseOptions);

const albumMemberSchema = new mongoose.Schema({
  albumId: { type: mongoose.Schema.Types.ObjectId, ref: "Album", required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  role: { type: String, enum: ["owner", "contributor", "viewer"], default: "viewer" },
  permissions: {
    view: { type: Boolean, default: true },
    upload: { type: Boolean, default: false },
    download: { type: Boolean, default: false },
    comment: { type: Boolean, default: false },
    invite: { type: Boolean, default: false },
    manage: { type: Boolean, default: false }
  },
  status: { type: String, enum: ["active", "revoked", "expired"], default: "active", index: true },
  invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  grantedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null }
}, baseOptions);
albumMemberSchema.index({ albumId: 1, userId: 1 }, { unique: true });

const mediaSchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  originalName: { type: String, maxlength: 255, required: true },
  storageKey: { type: String, required: true, select: false },
  thumbnailKey: { type: String, required: true, select: false },
  processedKey: { type: String, required: true, select: false },
  storageProvider: { type: String, enum: ["local", "cloudinary"], default: "local", index: true },
  cloudinaryPublicId: { type: String, default: null, select: false },
  cloudinaryOriginalUrl: { type: String, default: null, select: false },
  cloudinaryThumbnailUrl: { type: String, default: null, select: false },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  width: Number,
  height: Number,
  checksum: { type: String, required: true },
  processingStatus: { type: String, enum: ["processing", "completed", "failed"], default: "completed" },
  metadataPolicy: { type: String, enum: ["location_removed", "preserve"], default: "location_removed" },
  deletedAt: { type: Date, default: null, index: true },
  purgeAt: { type: Date, default: null, index: true }
}, baseOptions);
mediaSchema.index({ deletedAt: 1, purgeAt: 1 });

const albumItemSchema = new mongoose.Schema({
  albumId: { type: mongoose.Schema.Types.ObjectId, ref: "Album", required: true, index: true },
  assetId: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", required: true, index: true },
  addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  caption: { type: String, maxlength: 1000, default: "" }
}, baseOptions);
albumItemSchema.index({ albumId: 1, assetId: 1 }, { unique: true });

const albumCommentSchema = new mongoose.Schema({
  albumId: { type: mongoose.Schema.Types.ObjectId, ref: "Album", required: true, index: true },
  assetId: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", required: true, index: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  body: { type: String, trim: true, maxlength: 1000, default: "" },
  audioKey: { type: String, select: false, default: null },
  audioMimeType: { type: String, default: null },
  audioSize: { type: Number, default: null }
}, baseOptions);

const mediaLikeSchema = new mongoose.Schema({
  assetId: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true }
}, baseOptions);
mediaLikeSchema.index({ assetId: 1, userId: 1 }, { unique: true });

const conversationSchema = new mongoose.Schema({
  participantA: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  participantB: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  lastMessageId: { type: mongoose.Schema.Types.ObjectId, ref: "ChatMessage", default: null },
  lastMessageText: { type: String, maxlength: 2000, default: "" },
  lastMessageAt: { type: Date, default: null, index: true }
}, baseOptions);
conversationSchema.index({ participantA: 1, participantB: 1 }, { unique: true });

const chatMessageSchema = new mongoose.Schema({
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: "Conversation", required: true, index: true },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  text: { type: String, trim: true, maxlength: 2000, default: "" },
  attachmentKey: { type: String, select: false, default: null },
  attachmentName: { type: String, maxlength: 255, default: null },
  attachmentMime: { type: String, maxlength: 128, default: null },
  attachmentSize: { type: Number, default: null },
  contextAssetId: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", default: null },
  contextAlbumId: { type: mongoose.Schema.Types.ObjectId, ref: "Album", default: null },
  contextTitle: { type: String, maxlength: 255, default: null }
}, baseOptions);
chatMessageSchema.index({ conversationId: 1, createdAt: -1 });

const callSchema = new mongoose.Schema({
  callerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  calleeId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  kind: { type: String, enum: ["audio", "video"], required: true },
  status: { type: String, enum: ["setup", "ringing", "active", "ended", "rejected", "cancelled", "missed", "failed"], default: "setup", index: true },
  offer: { type: mongoose.Schema.Types.Mixed, required: true, select: false },
  answer: { type: mongoose.Schema.Types.Mixed, default: null, select: false },
  startedAt: { type: Date, default: null },
  acceptedAt: { type: Date, default: null },
  callerHeartbeatAt: { type: Date, default: null },
  calleeHeartbeatAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  endReason: { type: String, enum: ["hangup", "rejected", "cancelled", "no-answer", "connection-failed", null], default: null }
}, baseOptions);
callSchema.index({ callerId: 1, status: 1, createdAt: -1 });
callSchema.index({ calleeId: 1, status: 1, createdAt: -1 });

const callSignalSchema = new mongoose.Schema({
  callId: { type: mongoose.Schema.Types.ObjectId, ref: "Call", required: true, index: true },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  type: { type: String, enum: ["ice"], required: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true }
}, baseOptions);
callSignalSchema.index({ callId: 1, recipientId: 1, _id: 1 });
callSignalSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

const storySchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  mediaId: { type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset", required: true },
  caption: { type: String, trim: true, maxlength: 1000, default: "" },
  audienceIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }],
  viewedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  expiresAt: { type: Date, required: true }
}, baseOptions);
storySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
storySchema.index({ ownerId: 1, expiresAt: 1 });
storySchema.index({ audienceIds: 1, expiresAt: 1 });

const consentSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  resourceType: { type: String, required: true },
  resourceId: { type: mongoose.Schema.Types.ObjectId, default: null },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  purpose: { type: String, required: true },
  permissions: { type: mongoose.Schema.Types.Mixed, default: {} },
  policyVersion: { type: String, default: "1" },
  grantedAt: { type: Date, default: Date.now },
  revokedAt: { type: Date, default: null }
}, baseOptions);

const auditSchema = new mongoose.Schema({
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  action: { type: String, required: true, index: true },
  resourceType: { type: String, default: null },
  resourceId: { type: mongoose.Schema.Types.ObjectId, default: null },
  ipHash: { type: String, default: null },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
}, baseOptions);

const notificationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  type: { type: String, required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  readAt: { type: Date, default: null },
  resourceType: { type: String, default: null },
  resourceId: { type: mongoose.Schema.Types.ObjectId, default: null },
  emailSentAt: { type: Date, default: null }
}, baseOptions);
notificationSchema.index({ userId: 1, type: 1, emailSentAt: 1, createdAt: 1 });

const pushSubscriptionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  endpoint: { type: String, required: true, unique: true, maxlength: 2048 },
  keys: {
    p256dh: { type: String, required: true, maxlength: 256 },
    auth: { type: String, required: true, maxlength: 128 }
  }
}, baseOptions);
pushSubscriptionSchema.index({ userId: 1, endpoint: 1 }, { unique: true });

const oauthTransactionSchema = new mongoose.Schema({
  stateHash: { type: String, required: true, unique: true, select: false },
  nonceHash: { type: String, required: true, select: false },
  returnOrigin: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  consumedAt: { type: Date, default: null }
}, baseOptions);
oauthTransactionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

function queueNotificationPush(documents) {
  for (const notification of documents || []) {
    setImmediate(() => {
      require("../services/pushNotifications").deliverNotificationPush(notification)
        .catch(error => console.error("Could not deliver a push notification", error.name || "Error"));
    });
  }
}

notificationSchema.post("save", notification => queueNotificationPush([notification]));
notificationSchema.post("insertMany", notifications => queueNotificationPush(notifications));

const photoWrapSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  period: { type: String, enum: ["daily", "weekly", "monthly"], required: true },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  photoCount: { type: Number, required: true, min: 1 },
  mediaIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "MediaAsset" }],
  seenAt: { type: Date, default: null }
}, baseOptions);
photoWrapSchema.index({ userId: 1, period: 1, startsAt: 1 }, { unique: true });

module.exports = {
  User: mongoose.models.User || mongoose.model("User", userSchema),
  Session: mongoose.models.Session || mongoose.model("Session", sessionSchema),
  LoginChallenge: mongoose.models.LoginChallenge || mongoose.model("LoginChallenge", loginChallengeSchema),
  TrustedDevice: mongoose.models.TrustedDevice || mongoose.model("TrustedDevice", trustedDeviceSchema),
  AccountAppeal: mongoose.models.AccountAppeal || mongoose.model("AccountAppeal", accountAppealSchema),
  Connection: mongoose.models.Connection || mongoose.model("Connection", connectionSchema),
  Invitation: mongoose.models.Invitation || mongoose.model("Invitation", invitationSchema),
  Circle: mongoose.models.Circle || mongoose.model("Circle", circleSchema),
  CircleMember: mongoose.models.CircleMember || mongoose.model("CircleMember", circleMemberSchema),
  CircleInvitation: mongoose.models.CircleInvitation || mongoose.model("CircleInvitation", circleInvitationSchema),
  CircleMoment: mongoose.models.CircleMoment || mongoose.model("CircleMoment", circleMomentSchema),
  CircleMomentReply: mongoose.models.CircleMomentReply || mongoose.model("CircleMomentReply", circleMomentReplySchema),
  CircleDailyPrompt: mongoose.models.CircleDailyPrompt || mongoose.model("CircleDailyPrompt", circleDailyPromptSchema),
  Album: mongoose.models.Album || mongoose.model("Album", albumSchema),
  AlbumMember: mongoose.models.AlbumMember || mongoose.model("AlbumMember", albumMemberSchema),
  MediaAsset: mongoose.models.MediaAsset || mongoose.model("MediaAsset", mediaSchema),
  AlbumItem: mongoose.models.AlbumItem || mongoose.model("AlbumItem", albumItemSchema),
  AlbumComment: mongoose.models.AlbumComment || mongoose.model("AlbumComment", albumCommentSchema),
  MediaLike: mongoose.models.MediaLike || mongoose.model("MediaLike", mediaLikeSchema),
  Conversation: mongoose.models.Conversation || mongoose.model("Conversation", conversationSchema),
  ChatMessage: mongoose.models.ChatMessage || mongoose.model("ChatMessage", chatMessageSchema),
  Call: mongoose.models.Call || mongoose.model("Call", callSchema),
  CallSignal: mongoose.models.CallSignal || mongoose.model("CallSignal", callSignalSchema),
  Story: mongoose.models.Story || mongoose.model("Story", storySchema),
  ConsentRecord: mongoose.models.ConsentRecord || mongoose.model("ConsentRecord", consentSchema),
  AuditLog: mongoose.models.AuditLog || mongoose.model("AuditLog", auditSchema),
  Notification: mongoose.models.Notification || mongoose.model("Notification", notificationSchema),
  PushSubscription: mongoose.models.PushSubscription || mongoose.model("PushSubscription", pushSubscriptionSchema),
  OAuthTransaction: mongoose.models.OAuthTransaction || mongoose.model("OAuthTransaction", oauthTransactionSchema),
  PhotoWrap: mongoose.models.PhotoWrap || mongoose.model("PhotoWrap", photoWrapSchema)
};
