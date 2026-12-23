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
  await mongoose.connect(uri);
  await ensureOAuthTransactionTtlIndex();
}

module.exports = { connectDatabase, ensureOAuthTransactionTtlIndex };
