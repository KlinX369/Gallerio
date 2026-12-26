const mongoose = require("mongoose");
const { OAuthTransaction } = require("../models");

async function ensureOAuthTransactionTtlIndex() {
  try {
    await OAuthTransaction.init();
  } catch (error) {
    if (![85, 86].includes(error.code)) throw error;
  }

  const indexes = await OAuthTransaction.collection.indexes();
  const expiryIndex = indexes.find(index => index.key.expiresAt === 1);
  if (expiryIndex && expiryIndex.expireAfterSeconds !== 0) {
    console.warn("Rebuilding legacy OAuth transaction expiry index");
    await OAuthTransaction.collection.dropIndex(expiryIndex.name);
  }
  await OAuthTransaction.createIndexes();
}

async function connectDatabase() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required");
  const databaseMatch = uri.match(/\/\/[^/?]+\/([^?]+)/);
  const databaseName = databaseMatch?.[1] ? decodeURIComponent(databaseMatch[1]) : "";
  const looksLikeTestDatabase = /(^|[_-])(test|tests|testing)([_-]|$)/i.test(databaseName);
  if (looksLikeTestDatabase && process.env.NODE_ENV !== "test") {
    throw new Error(`Refusing to use test database "${databaseName}" outside test mode`);
  }
  await mongoose.connect(uri);
  await ensureOAuthTransactionTtlIndex();
}

module.exports = { connectDatabase, ensureOAuthTransactionTtlIndex };
