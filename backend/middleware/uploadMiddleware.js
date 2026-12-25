const multer = require("multer");
const httpError = require("../utils/http").httpError;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter(req, file, callback) {
    if (["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) return callback(null, true);
    callback(httpError(415, "Only JPEG, PNG, WebP, and GIF images are supported"));
  }
});

module.exports = upload;
