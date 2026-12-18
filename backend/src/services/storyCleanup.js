const { Story } = require("../models");

async function purgeExpiredStories() {
  const result = await Story.deleteMany({ expiresAt: { $lte: new Date() } });
  return result.deletedCount || 0;
}

module.exports = { purgeExpiredStories };
