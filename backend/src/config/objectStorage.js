const fs = require("fs");
const path = require("path");
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");

function enabled() {
  return String(process.env.STORAGE_BACKEND || "local").toLowerCase() === "s3";
}

function objectKey(storageKey) {
  const prefix = String(process.env.S3_PREFIX || "").replace(/^\/+|\/+$/g, "");
  return prefix ? `${prefix}/${storageKey}` : storageKey;
}

function s3Client() {
  return new S3Client({
    region: process.env.S3_REGION || "us-east-1",
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
    credentials: process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
      ? { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
      : undefined
  });
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function put(storageKey, body, contentType) {
  if (!enabled()) throw new Error("S3 storage is not enabled");
  await s3Client().send(new PutObjectCommand({
    Bucket: process.env.S3_BUCKET,
    Key: objectKey(storageKey),
    Body: body,
    ...(contentType ? { ContentType: contentType } : {})
  }));
}

async function get(storageKey) {
  if (!enabled()) throw new Error("S3 storage is not enabled");
  const response = await s3Client().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: objectKey(storageKey) }));
  return streamToBuffer(response.Body);
}

async function exists(storageKey) {
  if (!enabled()) return false;
  try {
    await s3Client().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET, Key: objectKey(storageKey) }));
    return true;
  } catch (error) {
    if (["NotFound", "NoSuchKey"].includes(error.name)) return false;
    throw error;
  }
}

async function remove(storageKey) {
  if (!enabled()) throw new Error("S3 storage is not enabled");
  await s3Client().send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key: objectKey(storageKey) }));
}

function localRoot() {
  return path.resolve(process.env.LOCAL_STORAGE_ROOT || process.env.UPLOAD_DIR || path.resolve(__dirname, "..", "..", "private-uploads"));
}

module.exports = { enabled, put, get, exists, remove, localRoot, objectKey };
