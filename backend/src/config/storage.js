const fs = require("fs");
const path = require("path");

function getUploadDir() {
  const configured = process.env.UPLOAD_DIR;
  return configured
    ? path.resolve(configured)
    : path.resolve(__dirname, "..", "..", "private-uploads");
}

function resolveStorageKey(storageKey) {
  const root = getUploadDir();
  const legacyRoot = process.env.UPLOAD_DIR
    ? null
    : path.resolve(process.cwd(), "backend", "private-uploads");
  const roots = legacyRoot && legacyRoot !== root ? [root, legacyRoot] : [root];
  let resolved;

  for (const candidateRoot of roots) {
    const candidate = path.resolve(candidateRoot, storageKey);
    if (candidate !== candidateRoot && !candidate.startsWith(candidateRoot + path.sep)) {
      const error = new Error("Invalid storage reference");
      error.status = 400;
      throw error;
    }
    if (!resolved) resolved = candidate;
    if (fs.existsSync(candidate)) return candidate;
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
