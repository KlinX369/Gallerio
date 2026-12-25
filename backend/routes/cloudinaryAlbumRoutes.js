const express = require("express");
const upload = require("../middleware/uploadMiddleware");
const controller = require("../controllers/albumController");
const { requireAuth } = require("../middlewares/auth");

const router = express.Router();
router.post("/:albumId/upload", requireAuth, upload.single("image"), controller.uploadPhoto);
router.get("/:albumId", controller.getAlbumPhotos);
router.delete("/photo/:photoId", requireAuth, controller.deletePhoto);

module.exports = router;
