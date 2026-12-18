const sharp = require("sharp");
const { httpError } = require("../../utils/http");

async function readImageMetadata(image) {
  try {
    return await image.metadata();
  } catch {
    throw httpError(415, "Unsupported or malformed image");
  }
}

async function normalizeImage(data) {
  const image = sharp(data, { failOn: "error" });
  const metadata = await readImageMetadata(image);
  if (!["jpeg", "png", "webp"].includes(metadata.format) || !metadata.width || !metadata.height) {
    throw httpError(415, "Unsupported or malformed image");
  }
  if (metadata.width > 12000 || metadata.height > 12000) {
    throw httpError(413, "Image dimensions are too large");
  }

  const normalized = await sharp(data, { failOn: "error" })
    .rotate()
    .toColourspace("srgb")
    .webp({ quality: 88 })
    .toBuffer();
  const dimensions = await sharp(normalized).metadata();
  return { data: normalized, width: dimensions.width, height: dimensions.height };
}

module.exports = { normalizeImage };
