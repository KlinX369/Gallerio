require("dotenv").config();
const fs = require("fs");
const { connectDatabase } = require("../src/config/database");
const { MediaAsset } = require("../src/models");
const { resolveStorageKey } = require("../src/config/storage");
const { uploadBuffer, deliveryUrl, configured } = require("../src/services/cloudinaryMediaStorage");
const mongoose = require("mongoose");

async function migrate() {
  if (!configured()) throw new Error("Cloudinary credentials are required");
  await connectDatabase();
  const assets = await MediaAsset.find({ $or: [{ storageProvider: { $ne: "cloudinary" } }, { cloudinaryPublicId: null }] })
    .select("+storageKey +thumbnailKey");
  let migrated = 0;
  let skipped = 0;
  for (const asset of assets) {
    try {
      if (!asset.storageKey || asset.storageKey.startsWith("cloudinary:")) {
        skipped += 1;
        continue;
      }
      const file = resolveStorageKey(asset.storageKey);
      const buffer = await fs.promises.readFile(file);
      const publicId = `gallerio/media/${String(asset._id)}`;
      const result = await uploadBuffer(buffer, { folder: "gallerio/media", publicId: String(asset._id) });
      asset.storageProvider = "cloudinary";
      asset.cloudinaryPublicId = result.public_id;
      asset.cloudinaryOriginalUrl = deliveryUrl(result.public_id);
      asset.cloudinaryThumbnailUrl = deliveryUrl(result.public_id, { thumbnail: true });
      asset.storageKey = `cloudinary:${result.public_id}`;
      asset.thumbnailKey = `cloudinary:${result.public_id}`;
      asset.processedKey = `cloudinary:${result.public_id}`;
      await asset.save();
      migrated += 1;
    } catch (error) {
      console.error(`Could not migrate ${String(asset._id)}: ${error.message}`);
      skipped += 1;
    }
  }
  await mongoose.disconnect();
  console.log(`Cloudinary media migration complete: ${migrated} migrated, ${skipped} skipped.`);
}

migrate().catch(error => {
  console.error(error.message);
  process.exit(1);
});
