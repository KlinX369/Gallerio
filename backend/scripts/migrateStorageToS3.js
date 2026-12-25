require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { connectDatabase } = require("../src/config/database");
const { MediaAsset, ChatMessage, AlbumComment } = require("../src/models");
const objectStorage = require("../src/config/objectStorage");

async function migrateKey(storageKey) {
  if (!storageKey) return;
  const source = path.resolve(objectStorage.localRoot(), storageKey);
  if (!source.startsWith(objectStorage.localRoot() + path.sep) || !fs.existsSync(source)) {
    throw new Error(`Missing local object ${storageKey}`);
  }
  await objectStorage.put(storageKey, fs.createReadStream(source));
}

async function main() {
  if (!objectStorage.enabled()) throw new Error("Set STORAGE_BACKEND=s3 to run migration.");
  if (!process.env.S3_BUCKET) throw new Error("S3_BUCKET is required.");
  await connectDatabase();
  const keys = new Set();
  const media = await MediaAsset.find({}, "storageKey thumbnailKey processedKey").lean();
  for (const item of media) [item.storageKey, item.thumbnailKey, item.processedKey].forEach(key => keys.add(key));
  const chats = await ChatMessage.find({ attachmentKey: { $ne: null } }, "attachmentKey").lean();
  chats.forEach(item => keys.add(item.attachmentKey));
  const comments = await AlbumComment.find({ audioKey: { $ne: null } }, "audioKey").lean();
  comments.forEach(item => keys.add(item.audioKey));
  let migrated = 0;
  const failures = [];
  for (const key of keys) {
    try {
      await migrateKey(key);
      migrated++;
    } catch (error) {
      failures.push({ key, error: error.message });
    }
  }
  console.log(JSON.stringify({ migrated, failures: failures.length, failures }, null, 2));
  await mongoose.disconnect();
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
