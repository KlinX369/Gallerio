const express = require("express");
const { requireAuth } = require("../middlewares/auth");
const { Album, AlbumItem, AlbumMember, MediaAsset, User } = require("../src/models");
const { asyncRoute } = require("../utils/http");

const router = express.Router();
router.use(requireAuth);

function escapedRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

router.get("/", asyncRoute(async (req, res) => {
  const query = String(req.query.q || "").trim().slice(0, 100);
  if (!query) return res.json({ media: [], albums: [], people: [] });
  const nameMatch = { $regex: escapedRegex(query), $options: "i" };
  const memberships = await AlbumMember.find({
    userId: req.user._id,
    status: "active",
    "permissions.view": true,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
  }).select("albumId permissions");
  const sharedAlbumIds = memberships.map(member => member.albumId);
  const permissionsByAlbum = new Map(memberships.map(member => [String(member.albumId), member.permissions]));

  const [ownedAlbums, sharedAlbums, ownedMedia, people] = await Promise.all([
    Album.find({ ownerId: req.user._id, name: nameMatch }).sort({ createdAt: -1 }).limit(50),
    Album.find({ _id: { $in: sharedAlbumIds }, name: nameMatch }).sort({ createdAt: -1 }).limit(50),
    MediaAsset.find({ ownerId: req.user._id, deletedAt: null, originalName: nameMatch })
      .sort({ createdAt: -1 }).limit(50),
    User.find({
      _id: { $ne: req.user._id },
      accountStatus: "active",
      $or: [{ displayName: nameMatch }, { email: nameMatch }]
    }).select("displayName email profilePhotoId").limit(20)
  ]);

  const sharedItems = sharedAlbumIds.length
    ? await AlbumItem.aggregate([
      { $match: { albumId: { $in: sharedAlbumIds } } },
      {
        $lookup: {
          from: Album.collection.name,
          localField: "albumId",
          foreignField: "_id",
          as: "album"
        }
      },
      { $unwind: "$album" },
      {
        $lookup: {
          from: MediaAsset.collection.name,
          localField: "assetId",
          foreignField: "_id",
          as: "asset"
        }
      },
      { $unwind: "$asset" },
      { $match: { "asset.deletedAt": null, "asset.originalName": nameMatch } },
      { $sort: { "asset.createdAt": -1 } },
      { $limit: 100 },
      { $project: { albumId: 1, asset: 1 } }
    ])
    : [];

  const media = ownedMedia.map(asset => ({
    id: String(asset._id),
    ownerId: String(asset.ownerId),
    originalName: asset.originalName,
    size: asset.size,
    width: asset.width,
    height: asset.height,
    createdAt: asset.createdAt,
    owned: true,
    canDownload: true
  }));
  const seen = new Set(media.map(asset => asset.id));
  const sharedByAsset = new Map();
  for (const item of sharedItems) {
    if (!item.asset || seen.has(String(item.asset._id))) continue;
    const permissions = permissionsByAlbum.get(String(item.albumId));
    const id = String(item.asset._id);
    const existing = sharedByAsset.get(id);
    if (existing) {
      existing.canDownload ||= permissions?.download === true;
      if (permissions?.comment === true) {
        existing.canComment = true;
        existing.albumId = String(item.albumId);
      }
    } else {
      sharedByAsset.set(id, {
        id,
        ownerId: String(item.asset.ownerId),
        originalName: item.asset.originalName,
        size: item.asset.size,
        width: item.asset.width,
        height: item.asset.height,
        createdAt: item.asset.createdAt,
        albumId: String(item.albumId),
        owned: false,
        canDownload: permissions?.download === true,
        canComment: permissions?.comment === true
      });
    }
  }

  media.push(...sharedByAsset.values());
  res.json({
    people: people.map(person => ({ id: String(person._id), displayName: person.displayName, email: person.email, profilePhotoId: person.profilePhotoId ? String(person.profilePhotoId) : null })),
    media,
    albums: [
      ...ownedAlbums.map(album => ({ id: String(album._id), name: album.name, description: album.description, type: album.type, owned: true })),
      ...sharedAlbums.map(album => ({
        id: String(album._id),
        name: album.name,
        description: album.description,
        type: album.type,
        owned: false,
        permissions: permissionsByAlbum.get(String(album._id))
      }))
    ]
  });
}));

module.exports = router;
