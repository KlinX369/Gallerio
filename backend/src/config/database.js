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
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 30_000,
        connectTimeoutMS: 30_000,
        socketTimeoutMS: 60_000,
        maxPoolSize: 10,
        retryWrites: true
      });
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 2_000));
    }
  }
  if (lastError) {
    const reason = lastError?.reason?.message || lastError?.cause?.message || lastError.message;
    throw new Error(`Database connection failed after 3 attempts: ${reason || lastError.name || "unknown MongoDB error"}`);
  }
  await ensureOAuthTransactionTtlIndex();
}

module.exports = { connectDatabase, ensureOAuthTransactionTtlIndex };
