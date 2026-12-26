const cloudinary = require("../../config/cloudinary");

function configured() {
  return Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
}

async function uploadBuffer(buffer, { folder, publicId }) {
  if (!configured()) throw new Error("Cloudinary media storage is not configured");
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      resource_type: "image",
      folder,
      public_id: publicId,
      format: "webp",
      overwrite: true,
      invalidate: true,
      type: "authenticated",
      access_mode: "authenticated"
    }, (error, result) => {
      if (error) return reject(error);
      resolve(result);
    });
    stream.end(buffer);
  });
}

function deliveryUrl(publicId, { thumbnail = false, expiresAt = Math.floor(Date.now() / 1000) + 15 * 60 } = {}) {
  if (!publicId) return null;
  return cloudinary.url(publicId, {
    secure: true,
    type: "authenticated",
    sign_url: true,
    expires_at: expiresAt,
    transformation: thumbnail ? [{ width: 480, height: 480, fit: "inside", quality: "auto", fetch_format: "auto" }] : undefined
  });
}

function redirectAuthorizedAsset(res, asset, variant = "content") {
  if (asset?.storageProvider !== "cloudinary" || !asset.cloudinaryPublicId) return false;
  const url = deliveryUrl(asset.cloudinaryPublicId, { thumbnail: variant === "thumbnail" });
  if (!url) return false;
  res.set("Cache-Control", "private, no-store");
  res.redirect(302, url);
  return true;
}

module.exports = { configured, uploadBuffer, deliveryUrl, redirectAuthorizedAsset };
