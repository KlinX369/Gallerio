const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const testDir = path.resolve(__dirname, "..", "tests");
const tests = fs.readdirSync(testDir)
  .filter(name => name.endsWith(".test.js"))
  .map(name => path.join(testDir, name));

const result = spawnSync(process.execPath, ["--test", ...tests], {
  cwd: path.resolve(__dirname, ".."),
  env: { ...process.env, NODE_ENV: "test" },
  stdio: "inherit",
  shell: false
});

process.exit(result.status ?? 1);
