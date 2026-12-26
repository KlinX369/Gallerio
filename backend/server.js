require("dotenv").config();
const { hydrateSecretFiles } = require("./src/config/runtimeSecrets");
hydrateSecretFiles();
const app = require("./src/app");
const { connectDatabase } = require("./src/config/database");
const { ensureStorageDirectories } = require("./src/config/storage");
const { purgeExpiredMedia } = require("./src/services/mediaTrash");
const { purgeExpiredStories } = require("./src/services/storyCleanup");
const { generatePhotoWraps } = require("./src/services/photoWraps");
const { sendConfiguredReminders } = require("./src/services/emailReminders");
const { initializePushNotifications } = require("./src/services/pushNotifications");
const { purgeSuspendedAccounts } = require("./src/services/suspendedAccountPurge");
const { User } = require("./src/models");
const http = require("node:http");
const { attachCallSignaling } = require("./src/realtime/callSignaling");

const port = Number(process.env.PORT || 5000);

async function start() {
  if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET, "utf8") < 32) {
    throw new Error("JWT_SECRET must be at least 32 bytes");
  }
  ensureStorageDirectories();
  await initializePushNotifications();
  await connectDatabase();
  const configuredAdmin = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  if (configuredAdmin) {
    await User.updateOne({ email: configuredAdmin }, { $set: { role: "admin" } });
  }
  await Promise.all([purgeExpiredMedia(), purgeExpiredStories(), purgeSuspendedAccounts()]);
  const purgeTimer = setInterval(() => {
    Promise.all([purgeExpiredMedia(), purgeExpiredStories(), purgeSuspendedAccounts()])
      .catch(error => console.error("Scheduled media and story purge failed", error.name || "Error"));
  }, 60 * 60 * 1000);
  purgeTimer.unref();
  const runDailyJobs = async () => {
    try {
      const count = await generatePhotoWraps();
      if (count) console.log(`Generated ${count} Photo Wrap(s)`);
    } catch (error) {
      console.error("Scheduled Photo Wrap generation failed", error.name || "Error");
    }
    try {
      const sent = await sendConfiguredReminders();
      if (sent.activityDigests || sent.inactivityReminders) {
        console.log(`Sent ${sent.activityDigests} activity digest(s) and ${sent.inactivityReminders} inactivity reminder(s)`);
      }
    } catch (error) {
      console.error("Scheduled email reminders failed", error.name || "Error");
    }
  };
  void runDailyJobs();
  const dailyTimer = setInterval(() => void runDailyJobs(), 24 * 60 * 60 * 1000);
  dailyTimer.unref();
  const httpServer = http.createServer(app);
  attachCallSignaling(httpServer);
  httpServer.on("error", error => {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${port} is already in use. Stop the existing Gallerio server or set PORT to another port.`);
      process.exit(1);
      return;
    }
    console.error("Gallerio HTTP server failed to listen", error.code || error.name || "Error");
    process.exit(1);
  });
  httpServer.listen(port, () => console.log(`Gallerio API listening on port ${port}`));
}

start().catch((error) => {
  console.error("Failed to start server:", error.message || error.name || "Error");
  process.exit(1);
});