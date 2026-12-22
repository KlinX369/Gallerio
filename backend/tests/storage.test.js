const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { getUploadDir, resolveStorageKey } = require("../src/config/storage");

test("default upload directory does not depend on the process working directory", () => {
  const originalUploadDir = process.env.UPLOAD_DIR;
  const originalWorkingDirectory = process.cwd();
  const expected = path.resolve(__dirname, "..", "private-uploads");
  const alternateWorkingDirectory = path.resolve(__dirname, "..", "src");

  try {
    delete process.env.UPLOAD_DIR;
    process.chdir(alternateWorkingDirectory);
    assert.equal(getUploadDir(), expected);
  } finally {
    process.chdir(originalWorkingDirectory);
    if (originalUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = originalUploadDir;
  }
});

test("media stored in the previous working-directory-based location remains readable", () => {
  const originalUploadDir = process.env.UPLOAD_DIR;
  const originalWorkingDirectory = process.cwd();
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "gallerio-legacy-storage-"));
  const oldWorkingDirectory = path.join(temporaryDirectory, "service");
  const legacyFile = path.join(oldWorkingDirectory, "backend", "private-uploads", "originals", "legacy.webp");
  fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
  fs.writeFileSync(legacyFile, "legacy media");

  try {
    delete process.env.UPLOAD_DIR;
    process.chdir(oldWorkingDirectory);
    assert.equal(resolveStorageKey("originals/legacy.webp"), legacyFile);
  } finally {
    process.chdir(originalWorkingDirectory);
    if (originalUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = originalUploadDir;
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});
