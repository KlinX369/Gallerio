const express = require("express");
const { requireAuth } = require("../middlewares/auth");
const { requireAdmin } = require("../middlewares/requireAdmin");
const controller = require("../controllers/adminController");

const router = express.Router();
router.use(requireAuth, requireAdmin);
router.get("/summary", controller.summary);
router.get("/users", controller.listUsers);
router.patch("/users/:id/status", controller.updateUserStatus);

module.exports = router;
