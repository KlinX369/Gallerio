require("dotenv").config();
const mongoose = require("mongoose");
const models = require("../src/models");
const { connectDatabase } = require("../src/config/database");

async function auditDatabase() {
  await connectDatabase();
  const uri = String(process.env.MONGODB_URI || "");
  const match = uri.match(/\/\/[^/?]+\/([^?]+)/);
  const databaseName = decodeURIComponent(match?.[1] || "(default)");
  const isTestDatabase = /(^|[_-])(test|tests|testing)([_-]|$)/i.test(databaseName);
  if (isTestDatabase && process.env.NODE_ENV !== "test") {
    throw new Error(`Refusing to audit test database "${databaseName}" outside test mode`);
  }
  const counts = {};
  for (const [name, model] of Object.entries(models)) {
    if (typeof model?.countDocuments === "function") counts[name] = await model.countDocuments({});
  }
  console.log(JSON.stringify({
    databaseName,
    isTestDatabase,
    counts
  }, null, 2));
  await mongoose.disconnect();
}

auditDatabase().catch(error => {
  console.error(error.message);
  process.exit(1);
});
