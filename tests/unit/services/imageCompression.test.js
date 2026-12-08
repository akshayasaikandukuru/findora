import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatByteSize,
  validateAndCompressImage,
} from '../../../src/services/imageCompression.js';

test('formatByteSize formats bytes, KB, MB, and invalid inputs cleanly', () => {
  assert.equal(formatByteSize(-1), '0 B');
  assert.equal(formatByteSize(512), '512 B');
  assert.equal(formatByteSize(2048), '2.0 KB');
  assert.equal(formatByteSize(1.5 * 1024 * 1024), '1.50 MB');
});

test('validateAndCompressImage rejects invalid MIME types and spoofed magic bytes', async () => {
  const fakeSvg = new Blob(['<svg></svg>'], { type: 'image/svg+xml' });
  fakeSvg.name = 'icon.svg';
  await assert.rejects(() => validateAndCompressImage(fakeSvg), /Only JPEG, PNG, and WebP/);

  const spoofedPng = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])], {
    type: 'image/png',
  });
  spoofedPng.name = 'fake.png';
  await assert.rejects(() => validateAndCompressImage(spoofedPng), /does not match/);
});

test('validateAndCompressImage resizes oversized dimensions and compresses below 2 MB using canvas', async () => {
  const prevDoc = globalThis.document;
  const prevImage = globalThis.Image;
  const prevCreateObjectURL = globalThis.URL.createObjectURL;
  const prevRevokeObjectURL = globalThis.URL.revokeObjectURL;

  let canvasWidth = 0;
  let canvasHeight = 0;
  let revoked = false;

  globalThis.URL.createObjectURL = () => 'blob:mock-image';
  globalThis.URL.revokeObjectURL = () => {
    revoked = true;
  };

  globalThis.Image = class MockImage {
    constructor() {
      this.naturalWidth = 2560;
      this.naturalHeight = 1280;
    }
    set src(_val) {
      queueMicrotask(() => this.onload && this.onload());
    }
  };

  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        set width(w) {
          canvasWidth = w;
        },
        get width() {
          return canvasWidth;
        },
        set height(h) {
          canvasHeight = h;
        },
        get height() {
          return canvasHeight;
        },
        getContext() {
          return { drawImage() {} };
        },
        toBlob(cb, mime) {
          cb(new Blob(['compressed-bytes'], { type: mime }));
        },
      };
    },
  };

  try {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const file = new Blob([jpegBytes], { type: 'image/jpeg' });
    file.name = 'bottle.jpg';

    const result = await validateAndCompressImage(file);
    assert.equal(revoked, true);
    assert.equal(canvasWidth, 1280);
    assert.equal(canvasHeight, 640);
    assert.equal(result.mimeType, 'image/jpeg');
    assert.ok(result.compressedBytes < 2 * 1024 * 1024);
  } finally {
    globalThis.document = prevDoc;
    globalThis.Image = prevImage;
    globalThis.URL.createObjectURL = prevCreateObjectURL;
    globalThis.URL.revokeObjectURL = prevRevokeObjectURL;
  }
});
