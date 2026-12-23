const test = require("node:test");
const assert = require("node:assert/strict");
const { OAuthTransaction } = require("../src/models");

test("OAuth transaction expiry is declared once as a MongoDB TTL index", () => {
  const expiryIndexes = OAuthTransaction.schema.indexes()
    .filter(([fields]) => fields.expiresAt === 1);
  assert.equal(expiryIndexes.length, 1);
  assert.equal(expiryIndexes[0][1].expireAfterSeconds, 0);
});
