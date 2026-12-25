const cloudinary = require("../config/cloudinary");
const AlbumImage = require("../models/AlbumImage");
const { asyncRoute, httpError } = require("../utils/http");

function uploadBuffer(buffer, options) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
      if (error) return reject(error);
      resolve(result);
    });
    stream.end(buffer);
  });
}

const uploadPhoto = asyncRoute(async (req, res) => {
  if (!req.file) throw httpError(400, "An image file is required");
  const result = await uploadBuffer(req.file.buffer, { folder: "mern_albums", resource_type: "image" });
  const photo = await AlbumImage.create({
    title: String(req.body.title || req.file.originalname || "Untitled Photo").slice(0, 255),
    imageUrl: result.secure_url,
    publicId: result.public_id,
    originalFilename: req.file.originalname,
    albumId: req.params.albumId,
    ...(req.user ? { uploadedBy: req.user._id } : {})
  });
  res.status(201).json(photo);
});

const getAlbumPhotos = asyncRoute(async (req, res) => {
  const photos = await AlbumImage.find({ albumId: req.params.albumId || "default" }).sort({ createdAt: -1 });
  res.json(photos);
});

const deletePhoto = asyncRoute(async (req, res) => {
  const photo = await AlbumImage.findById(req.params.photoId);
  if (!photo) throw httpError(404, "Photo not found");
  if (photo.uploadedBy && req.user && String(photo.uploadedBy) !== String(req.user._id)) throw httpError(403, "Only the owner may delete this photo");
  await cloudinary.uploader.destroy(photo.publicId, { resource_type: "image" });
  await photo.deleteOne();
  res.status(204).end();
});

module.exports = { uploadPhoto, getAlbumPhotos, deletePhoto };
