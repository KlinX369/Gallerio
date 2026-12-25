const mongoose = require("mongoose");

const albumImageSchema = new mongoose.Schema({
  title: { type: String, default: "Untitled Photo", trim: true },
  imageUrl: { type: String, required: true },
  publicId: { type: String, required: true },
  originalFilename: { type: String, default: "photo.jpg" },
  albumId: { type: String, required: true, index: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.models.AlbumImage || mongoose.model("AlbumImage", albumImageSchema);
