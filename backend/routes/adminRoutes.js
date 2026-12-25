const express = require("express");
const { requireAuth } = require("../middlewares/auth");
const { requireAdmin } = require("../middlewares/requireAdmin");
const controller = require("../controllers/adminController");

const router = express.Router();
router.use(requireAuth, requireAdmin);
router.get("/summary", controller.summary);
router.get("/users", controller.listUsers);
router.patch("/users/:id/status", controller.updateUserStatus);
router.patch("/users/:id/quota", controller.updateUserQuota);
router.get("/activity", controller.activity);
router.get("/security", controller.security);
router.get("/sharing-audits", controller.sharingAudits);
router.post("/export", controller.exportAudit);
router.get("/appeals", controller.listAppeals);
router.patch("/appeals/:id", controller.reviewAppeal);

module.exports = router;
