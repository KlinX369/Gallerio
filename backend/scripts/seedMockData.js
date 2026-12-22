const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const sharp = require("sharp");
const {
  Album,
  AlbumItem,
  AlbumMember,
  AlbumComment,
  AuditLog,
  ChatMessage,
  Connection,
  ConsentRecord,
  Conversation,
  Invitation,
  MediaAsset,
  Notification,
  User
} = require("../src/models");
const { ensureStorageDirectories } = require("../src/config/storage");

const password = "GallerioMock!2026";
const accountCount = 10;

function assertSafeConfiguration() {
  if (process.env.MOCKDATA_CONFIRM !== "YES") {
    throw new Error("Set MOCKDATA_CONFIRM=YES to seed the isolated mock dataset.");
  }
  if (!process.env.TEST_MONGODB_URI) {
    throw new Error("TEST_MONGODB_URI must point to a dedicated test database.");
  }
  const databaseUrl = new URL(process.env.TEST_MONGODB_URI);
  if (!["mongodb:", "mongodb+srv:"].includes(databaseUrl.protocol)
    || !["localhost", "127.0.0.1", "[::1]"].includes(databaseUrl.hostname)) {
    throw new Error("TEST_MONGODB_URI must connect to a local MongoDB instance.");
  }
  const databaseName = decodeURIComponent(databaseUrl.pathname.slice(1));
  if (!/(^|[-_])test($|[-_])/i.test(databaseName)) {
    throw new Error("The TEST_MONGODB_URI database name must contain 'test' as a separate word.");
  }
  const uploadDir = process.env.TEST_UPLOAD_DIR;
  if (!uploadDir || !path.isAbsolute(uploadDir) || !/(test|mock)/i.test(path.basename(uploadDir))) {
    throw new Error("TEST_UPLOAD_DIR must be an absolute path whose final folder includes 'test' or 'mock'.");
  }
  process.env.UPLOAD_DIR = uploadDir;
}

function userEmail(index) {
  return `gallerio-mock-${String(index + 1).padStart(2, "0")}@example.test`;
}

function sortedPair(first, second) {
  const [userA, userB] = [String(first), String(second)].sort();
  return { userA, userB };
}

async function upsert(Model, filter, values) {
  return Model.findOneAndUpdate(
    filter,
    { $set: values },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
  );
}

async function createMockImage(ownerId, name, color, label) {
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  const originalKey = `originals/${key}.webp`;
  const thumbnailKey = `thumbnails/${key}.webp`;
  const root = ensureStorageDirectories();
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="100%" height="100%" fill="${color}"/><circle cx="320" cy="210" r="115" fill="#ffffff" fill-opacity=".72"/><text x="320" y="410" text-anchor="middle" font-family="sans-serif" font-size="28" fill="#1d3529">${label}</text></svg>`
  );
  const original = await sharp(svg).webp({ quality: 88 }).toBuffer();
  const thumbnail = await sharp(original)
    .resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 78 })
    .toBuffer();
  await Promise.all([
    fs.promises.writeFile(path.join(root, originalKey), original),
    fs.promises.writeFile(path.join(root, thumbnailKey), thumbnail)
  ]);
  return upsert(MediaAsset, { ownerId, originalName: name }, {
    ownerId,
    originalName: name,
    storageKey: originalKey,
    thumbnailKey,
    processedKey: originalKey,
    mimeType: "image/webp",
    size: original.length,
    width: 640,
    height: 480,
    checksum: crypto.createHash("sha256").update(original).digest("hex"),
    processingStatus: "completed",
    metadataPolicy: "location_removed",
    deletedAt: null,
    purgeAt: null
  });
}

async function createConnection(first, second) {
  const pair = sortedPair(first._id, second._id);
  return upsert(Connection, pair, {
    ...pair,
    initiatedBy: first._id,
    status: "accepted",
    acceptedAt: new Date()
  });
}

async function main() {
  assertSafeConfiguration();
  ensureStorageDirectories();
  await mongoose.connect(process.env.TEST_MONGODB_URI);

  const passwordHash = await bcrypt.hash(password, 10);
  const users = [];
  for (let index = 0; index < accountCount; index += 1) {
    users.push(await upsert(User, { email: userEmail(index) }, {
      displayName: `Gallerio Mock ${String(index + 1).padStart(2, "0")}`,
      email: userEmail(index),
      passwordHash,
      accountStatus: "active",
      emailVerifiedAt: new Date(),
      onboardingTourPending: false,
      storageQuota: 5 * 1024 * 1024 * 1024,
      emailPreferences: { activityDigest: false, inactivityReminder: false }
    }));
  }

  const palette = ["#d9b8a4", "#9eb8a7", "#d4c184", "#a9b5cf", "#ca9b9b", "#96b9c5", "#c8a9d1", "#a4bf82", "#d7a96e", "#8ba6c8"];
  const profilePhotos = [];
  for (let index = 0; index < users.length; index += 1) {
    const number = String(index + 1).padStart(2, "0");
    profilePhotos.push(await createMockImage(
      users[index]._id,
      `Mock profile ${number}.webp`,
      palette[index],
      `MOCK ${number}`
    ));
  }

  const memories = [];
  for (const [index, color, title] of [
    [0, "#83a98e", "Garden memory"],
    [1, "#8da9c0", "Coastal walk"],
    [2, "#c8a276", "Family gathering"]
  ]) {
    memories.push(await createMockImage(users[0]._id, `${title}.webp`, color, title.toUpperCase()));
  }
  const contributorPhoto = await createMockImage(users[1]._id, "Contributor memory.webp", "#bb91a1", "CONTRIBUTOR");

  const sizesByOwner = new Map();
  for (const asset of [...profilePhotos, ...memories, contributorPhoto]) {
    const ownerKey = String(asset.ownerId);
    sizesByOwner.set(ownerKey, (sizesByOwner.get(ownerKey) || 0) + asset.size);
  }
  for (const user of users) {
    user.profilePhotoId = profilePhotos[users.indexOf(user)]._id;
    user.storageUsed = sizesByOwner.get(String(user._id)) || 0;
    await user.save();
  }

  const acceptedPairs = [
    [0, 1], [0, 2], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [8, 9]
  ];
  for (const [first, second] of acceptedPairs) {
    await createConnection(users[first], users[second]);
  }

  const album = await upsert(Album, {
    ownerId: users[0]._id,
    name: "Mock Shared Memories"
  }, {
    ownerId: users[0]._id,
    name: "Mock Shared Memories",
    description: "Seeded photos for album viewing, comments, downloads, and contributor tests.",
    type: "collaborative"
  });
  for (const asset of memories) {
    await upsert(AlbumItem, { albumId: album._id, assetId: asset._id }, {
      albumId: album._id,
      assetId: asset._id,
      addedBy: users[0]._id,
      caption: "Seeded mock image"
    });
  }

  for (const [userIndex, role, permissions] of [
    [1, "contributor", { view: true, upload: true, download: false, comment: true, invite: false, manage: false }],
    [2, "viewer", { view: true, upload: false, download: true, comment: true, invite: false, manage: false }]
  ]) {
    await upsert(AlbumMember, { albumId: album._id, userId: users[userIndex]._id }, {
      albumId: album._id,
      userId: users[userIndex]._id,
      role,
      permissions,
      status: "active",
      invitedBy: users[0]._id,
      grantedAt: new Date(),
      expiresAt: null,
      revokedAt: null
    });
    await upsert(ConsentRecord, {
      userId: users[0]._id,
      resourceType: "Album",
      resourceId: album._id,
      recipientId: users[userIndex]._id,
      purpose: "album_share"
    }, {
      userId: users[0]._id,
      resourceType: "Album",
      resourceId: album._id,
      recipientId: users[userIndex]._id,
      purpose: "album_share",
      permissions,
      revokedAt: null
    });
    await upsert(Notification, {
      userId: users[userIndex]._id,
      type: "album_shared",
      resourceType: "Album",
      resourceId: album._id
    }, {
      userId: users[userIndex]._id,
      type: "album_shared",
      title: "An album was shared with you",
      message: `${users[0].displayName} shared “${album.name}” with you.`,
      resourceType: "Album",
      resourceId: album._id,
      readAt: null
    });
  }

  const inviteRecords = [
    {
      inviter: users[0],
      email: "not-yet-registered@example.test",
      status: "pending"
    },
    {
      inviter: users[0],
      email: users[7].email,
      status: "pending"
    },
    {
      inviter: users[0],
      email: users[1].email,
      status: "accepted"
    }
  ];
  const invitations = [];
  for (const record of inviteRecords) {
    const tokenHash = crypto.createHash("sha256")
      .update(`gallerio-mock-invitation:${record.inviter.email}:${record.email}`)
      .digest("hex");
    invitations.push(await upsert(Invitation, {
      inviterId: record.inviter._id,
      recipientEmail: record.email,
      status: record.status
    }, {
      inviterId: record.inviter._id,
      recipientEmail: record.email,
      tokenHash,
      status: record.status,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      acceptedAt: record.status === "accepted" ? new Date() : null
    }));
  }

  const pair = sortedPair(users[0]._id, users[1]._id);
  const conversation = await upsert(Conversation, pair, pair);
  const firstMessage = await upsert(ChatMessage, {
    conversationId: conversation._id,
    senderId: users[0]._id,
    text: "Sharing a few memories from our weekend."
  }, {
    conversationId: conversation._id,
    senderId: users[0]._id,
    text: "Sharing a few memories from our weekend.",
    contextAssetId: memories[0]._id,
    contextAlbumId: album._id,
    contextTitle: memories[0].originalName
  });
  const reply = await upsert(ChatMessage, {
    conversationId: conversation._id,
    senderId: users[1]._id,
    text: "Thanks for sharing these!"
  }, {
    conversationId: conversation._id,
    senderId: users[1]._id,
    text: "Thanks for sharing these!",
    contextAssetId: null,
    contextAlbumId: null,
    contextTitle: null
  });
  conversation.lastMessageId = reply._id;
  conversation.lastMessageText = reply.text;
  conversation.lastMessageAt = reply.createdAt || new Date();
  await conversation.save();

  await upsert(AlbumComment, {
    albumId: album._id,
    assetId: memories[0]._id,
    authorId: users[1]._id,
    body: "This one is my favorite."
  }, {
    albumId: album._id,
    assetId: memories[0]._id,
    authorId: users[1]._id,
    body: "This one is my favorite."
  });
  await upsert(AuditLog, {
    actorId: users[0]._id,
    action: "mockdata.seeded",
    resourceType: "Album",
    resourceId: album._id
  }, {
    actorId: users[0]._id,
    action: "mockdata.seeded",
    resourceType: "Album",
    resourceId: album._id,
    metadata: { label: "development mock dataset" }
  });

  console.log(JSON.stringify({
    database: mongoose.connection.name,
    users: users.map(user => ({ name: user.displayName, email: user.email })),
    password,
    album: { id: String(album._id), name: album.name },
    pendingInvitationIds: invitations.filter(item => item.status === "pending").map(item => String(item._id)),
    conversation: { id: String(conversation._id), latestMessageId: String(reply._id), contextualMessageId: String(firstMessage._id) },
    profilePhotos: profilePhotos.length,
    memoryPhotos: memories.length + 1,
    safeToReseed: true
  }, null, 2));
}

main()
  .catch(error => {
    console.error("Mock data seeding failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState) await mongoose.disconnect();
  });
