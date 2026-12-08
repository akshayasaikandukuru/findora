/**
 * @fileoverview Client-side HTML5 Canvas image validation, resizing, and compression.
 * Enforces JPEG/PNG/WebP MIME and binary signature checks and guarantees output < 2 MB.
 */

import {
  MAX_IMAGE_BYTES,
  TARGET_COMPRESSED_IMAGE_BYTES,
  validateSelectedImage,
} from './validation.js';

const MAX_DIMENSION_PX = 1280;

/**
 * Reads the first 16 bytes of a File/Blob to verify its magic-byte signature.
 * @param {Blob} file
 * @returns {Promise<Uint8Array>}
 */
async function readHeaderBytes(file) {
  const slice = file.slice(0, 16);
  const buffer = await slice.arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Loads an image File/Blob into an HTMLImageElement using an object URL.
 * @param {Blob} file
 * @returns {Promise<HTMLImageElement>}
 */
function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode the selected image file.'));
    };
    img.src = objectUrl;
  });
}

/**
 * Renders an image onto a canvas at scaled dimensions and exports a compressed Blob.
 * @param {HTMLImageElement} img
 * @param {number} maxDimension
 * @param {string} outputMime
 * @param {number} quality
 * @returns {Promise<Blob>}
 */
function renderToBlob(img, maxDimension, outputMime, quality) {
  return new Promise((resolve, reject) => {
    const ratio = Math.min(1, maxDimension / Math.max(img.naturalWidth, img.naturalHeight));
    const targetWidth = Math.max(1, Math.round(img.naturalWidth * ratio));
    const targetHeight = Math.max(1, Math.round(img.naturalHeight * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Your browser does not support HTML5 Canvas image compression.'));
      return;
    }

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Image compression failed while encoding the canvas output.'));
          return;
        }
        resolve(blob);
      },
      outputMime,
      quality
    );
  });
}

/**
 * Validates and compresses a user-selected image file client-side.
 * Converts oversized PNGs to JPEG/WebP if needed so output stays strictly < 2 MB.
 * @param {File} file
 * @returns {Promise<{ blob: Blob, mimeType: string, originalBytes: number, compressedBytes: number, width: number, height: number }>}
 */
export async function validateAndCompressImage(file) {
  const headerBytes = await readHeaderBytes(file);
  const check = validateSelectedImage({
    name: file.name,
    type: file.type,
    size: file.size,
    headerBytes,
  });

  if (!check.valid) {
    throw new Error(check.error);
  }

  const img = await loadImageElement(file);

  // PNGs ignore quality in canvas.toBlob; convert to JPEG/WebP when shrinking is needed.
  let outputMime = check.detectedMime === 'image/png' ? 'image/webp' : check.detectedMime;
  let maxDim = MAX_DIMENSION_PX;
  let quality = 0.84;
  let blob = await renderToBlob(img, maxDim, outputMime, quality);

  // Iteratively reduce quality and dimensions until strictly under target/max size.
  for (let attempt = 0; attempt < 5 && blob.size > TARGET_COMPRESSED_IMAGE_BYTES; attempt += 1) {
    quality = Math.max(0.45, quality - 0.12);
    if (attempt >= 2) {
      maxDim = Math.round(maxDim * 0.78);
    }
    if (outputMime === 'image/png') {
      outputMime = 'image/jpeg';
    }
    blob = await renderToBlob(img, maxDim, outputMime, quality);
  }

  if (blob.size >= MAX_IMAGE_BYTES) {
    throw new Error(
      'Compressed image still exceeds the 2 MB limit. Please choose a smaller photograph.'
    );
  }

  return {
    blob,
    mimeType: blob.type || outputMime,
    originalBytes: file.size,
    compressedBytes: blob.size,
    width: img.naturalWidth,
    height: img.naturalHeight,
  };
}

/**
 * Formats byte sizes for human-readable UI feedback.
 * @param {number} bytes
 * @returns {string}
 */
export function formatByteSize(bytes) {
  if (typeof bytes !== 'number' || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
