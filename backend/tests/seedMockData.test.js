const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const script = path.join(__dirname, "..", "scripts", "seedMockData.js");

function runSeeder(overrides) {
  return spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: {
      ...process.env,
      MOCKDATA_CONFIRM: "YES",
      TEST_MONGODB_URI: "mongodb://127.0.0.1:27017/gallerio_test",
      TEST_UPLOAD_DIR: path.join(require("node:os").tmpdir(), "gallerio-mock-uploads"),
      ...overrides
    }
  });
}

test("mock seeder requires explicit confirmation before connecting", () => {
  const result = runSeeder({ MOCKDATA_CONFIRM: "NO" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Set MOCKDATA_CONFIRM=YES/);
});

test("mock seeder rejects remote MongoDB hosts even when the database name looks safe", () => {
  const result = runSeeder({ TEST_MONGODB_URI: "mongodb+srv://cluster.example.test/gallerio_test" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must connect to a local MongoDB/);
});
