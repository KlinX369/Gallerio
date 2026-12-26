const { MediaAsset, Notification, PhotoWrap, User } = require("../models");

function getCompletedPeriods(now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const mondayOffset = (today.getUTCDay() + 6) % 7;
  const currentWeekStart = new Date(today.getTime() - mondayOffset * 24 * 60 * 60 * 1000);
  const previousWeekStart = new Date(currentWeekStart.getTime() - 7 * 24 * 60 * 60 * 1000);
  const currentMonthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const previousMonthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  const previousDayStart = new Date(today.getTime() - 24 * 60 * 60 * 1000);
  return [
    { period: "daily", startsAt: previousDayStart, endsAt: today },
    { period: "weekly", startsAt: previousWeekStart, endsAt: currentWeekStart },
    { period: "monthly", startsAt: previousMonthStart, endsAt: currentMonthStart }
  ];
}

async function generatePhotoWraps(now = new Date()) {
  const periods = getCompletedPeriods(now);
  const users = await User.find({ accountStatus: "active" }).select("_id");
  let created = 0;

  for (const user of users) {
    for (const period of periods) {
      const filter = { userId: user._id, period: period.period, startsAt: period.startsAt };
      if (await PhotoWrap.exists(filter)) continue;
      const dateFilter = { ownerId: user._id, deletedAt: null, createdAt: { $gte: period.startsAt, $lt: period.endsAt } };
      const [photoCount, photos] = await Promise.all([
        MediaAsset.countDocuments(dateFilter),
        MediaAsset.find(dateFilter).sort({ createdAt: -1 }).limit(12).select("_id").lean()
      ]);
      if (!photoCount) continue;

      let wrap;
      try {
        wrap = await PhotoWrap.create({
          ...filter,
          endsAt: period.endsAt,
          photoCount,
          mediaIds: photos.map(photo => photo._id)
        });
      } catch (error) {
        if (error.code === 11000) continue;
        throw error;
      }

      await Notification.create({
        userId: user._id,
        type: "photo_wrap",
        title: period.period === "daily" ? "Your daily Photo Wrap is ready" : period.period === "weekly" ? "Your weekly Photo Wrap is ready" : "Your monthly Photo Wrap is ready",
        message: `Look back at ${photoCount} photograph${photoCount === 1 ? "" : "s"} you added during this ${period.period} period.`,
        resourceType: "PhotoWrap",
        resourceId: wrap._id
      });
      created += 1;
    }
  }
  return created;
}

module.exports = { generatePhotoWraps, getCompletedPeriods };
