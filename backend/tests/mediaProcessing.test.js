const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { normalizeImage } = require("../src/services/mediaProcessing");

test("image normalization preserves the complete source dimensions", async () => {
  const source = await sharp({
    create: {
      width: 800,
      height: 300,
      channels: 3,
      background: { r: 90, g: 130, b: 170 }
    }
  }).png().toBuffer();

  const normalized = await normalizeImage(source);
  const metadata = await sharp(normalized.data).metadata();

  assert.equal(normalized.width, 800);
  assert.equal(normalized.height, 300);
  assert.equal(metadata.width, 800);
  assert.equal(metadata.height, 300);
});

test("image normalization applies EXIF orientation without cropping", async () => {
  const source = await sharp({
    create: {
      width: 800,
      height: 300,
      channels: 3,
      background: { r: 170, g: 130, b: 90 }
    }
  }).jpeg().withMetadata({ orientation: 6 }).toBuffer();

  const normalized = await normalizeImage(source);

  assert.equal(normalized.width, 300);
  assert.equal(normalized.height, 800);
});

test("image normalization rejects unsupported and oversized images", async () => {
  await assert.rejects(
    normalizeImage(Buffer.from("not an image")),
    error => error.status === 415
  );
  const oversized = await sharp({
    create: {
      width: 12001,
      height: 1,
      channels: 3,
      background: { r: 0, g: 0, b: 0 }
    }
  }).png().toBuffer();
  await assert.rejects(normalizeImage(oversized), error => error.status === 413);
});
