const express = require("express");
const mongoose = require("mongoose");
const { requireAuth } = require("../middlewares/auth");
const { MediaAsset, PhotoWrap } = require("../src/models");
const { asyncRoute, httpError } = require("../utils/http");

const router = express.Router();
router.use(requireAuth);

router.get("/", asyncRoute(async (req, res) => {
  const wraps = await PhotoWrap.find({ userId: req.user._id })
    .sort({ startsAt: -1, period: 1 })
    .limit(24)
    .lean();
  const mediaIds = wraps.flatMap(wrap => wrap.mediaIds);
  const availableMedia = mediaIds.length
    ? await MediaAsset.find({ _id: { $in: mediaIds }, ownerId: req.user._id, deletedAt: null }).select("_id").lean()
    : [];
  const availableIds = new Set(availableMedia.map(asset => String(asset._id)));
  res.json({
    wraps: wraps.map(wrap => ({
      id: String(wrap._id),
      period: wrap.period,
      startsAt: wrap.startsAt,
      endsAt: wrap.endsAt,
      photoCount: wrap.photoCount,
      mediaIds: wrap.mediaIds.map(id => String(id)).filter(id => availableIds.has(id)),
      seenAt: wrap.seenAt
    }))
  });
}));

router.patch("/:id/seen", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, "Photo Wrap not found");
  const wrap = await PhotoWrap.findOneAndUpdate(
    { _id: req.params.id, userId: req.user._id },
    { $set: { seenAt: new Date() } },
    { new: true }
  );
  if (!wrap) throw httpError(404, "Photo Wrap not found");
  res.json({ wrap: { id: String(wrap._id), seenAt: wrap.seenAt } });
}));

module.exports = router;
