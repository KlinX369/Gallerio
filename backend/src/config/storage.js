const fs = require("fs");
const path = require("path");

function getUploadDir() {
  const configured = process.env.UPLOAD_DIR || "backend/private-uploads";
  return path.resolve(process.cwd(), configured);
}

function resolveStorageKey(storageKey) {
  const root = path.resolve(getUploadDir());
  const resolved = path.resolve(root, storageKey);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    const error = new Error("Invalid storage reference");
    error.status = 400;
    throw error;
  }
  return resolved;
}

async function removeStoredFile(storageKey) {
  try {
    await fs.promises.unlink(resolveStorageKey(storageKey));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function ensureStorageDirectories() {
  const root = getUploadDir();
  for (const name of ["originals", "thumbnails", "processed", "temp", "voice-comments"]) {
    fs.mkdirSync(path.join(root, name), { recursive: true, mode: 0o700 });
  }
  if (process.platform !== "win32") {
    fs.chmodSync(root, 0o700);
  }
  return root;
}

module.exports = { getUploadDir, resolveStorageKey, removeStoredFile, ensureStorageDirectories };
