const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const helmet = require("helmet");
const authRoutes = require("../routes/authRoutes");
const userRoutes = require("../routes/userRoutes");
const adminRoutes = require("../routes/adminRoutes");
const albumRoutes = require("../routes/albumRoutes");
const mediaRoutes = require("../routes/mediaRoutes");
const connectionRoutes = require("../routes/connectionRoutes");
const notificationRoutes = require("../routes/notificationRoutes");
const privacyRoutes = require("../routes/privacyRoutes");
const searchRoutes = require("../routes/searchRoutes");
const conversationRoutes = require("../routes/conversationRoutes");
const callRoutes = require("../routes/callRoutes");
const storyRoutes = require("../routes/storyRoutes");
const circleRoutes = require("../routes/circleRoutes");
const photoWrapRoutes = require("../routes/photoWrapRoutes");
const cloudinaryAlbumRoutes = require("../routes/cloudinaryAlbumRoutes");
const { csrfProtection } = require("../middlewares/csrfProtection");

const app = express();
if (process.env.NODE_ENV === "production" && !["localhost", "127.0.0.1", "::1"].some(host => String(process.env.BACKEND_URL || "").includes(host))) {
  app.set("trust proxy", 1);
}
app.disable("x-powered-by");
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    const allowed = [
      ...String(process.env.FRONTEND_ORIGINS || process.env.FRONTEND_URL || "").split(","),
      "http://localhost:5173",
      "http://localhost:3000",
      process.env.CLIENT_URL
    ].map(value => String(value || "").trim()).filter(Boolean);
    if (allowed.includes(origin)) return callback(null, true);
    const error = new Error("Origin not allowed");
    error.status = 403;
    callback(error, false);
  },
  credentials: true
}));
app.use(cookieParser());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(csrfProtection);

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/albums", albumRoutes);
app.use("/api/album", cloudinaryAlbumRoutes);
app.use("/api/media", mediaRoutes);
app.use("/api/connections", connectionRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/privacy", privacyRoutes);
app.use("/api/search", searchRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/calls", callRoutes);
app.use("/api/stories", storyRoutes);
app.use("/api/circles", circleRoutes);
app.use("/api/photo-wraps", photoWrapRoutes);

app.get("/api/health", (req, res) => res.json({ ok: true }));

app.use((req, res) => res.status(404).json({ error: "Not found" }));
app.use((error, req, res, next) => {
  if (process.env.NODE_ENV === "production" && error.status >= 500) {
    console.error("Unhandled server error");
  } else if (!error.status || error.status >= 500) {
    console.error(error.message);
  }
  const status = error.status || 500;
  res.status(status).json({ error: status >= 500 ? "Internal server error" : error.message });
});

module.exports = app;
