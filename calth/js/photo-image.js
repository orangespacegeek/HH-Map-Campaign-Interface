// Resize a picture and drop EXIF by painting it onto a canvas.
// Approach notes: https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-frontend.md

import { PHOTO_QUALITY, fittedSize, orientedDimensions, readJpegMetadata } from "./photos.js";

export async function preparePhoto(file) {
  const original = new Uint8Array(await file.arrayBuffer());
  const meta = readJpegMetadata(original);
  const decoded = await decodeImage(original, file.type || "image/jpeg");
  const orientation = pixelsAreUnrotated(decoded, original, meta.orientation) ? meta.orientation : 1;
  const oriented = orientedDimensions(decoded.width, decoded.height, orientation);
  const fitted = fittedSize(oriented.width, oriented.height);
  if (fitted.error) throw new Error(fitted.error);
  const canvas = document.createElement("canvas");
  canvas.width = fitted.width;
  canvas.height = fitted.height;
  const ctx = canvas.getContext("2d");
  drawOriented(ctx, decoded, orientation, fitted.width, fitted.height);
  decoded.close?.();
  const type = await supportsWebp() ? "image/webp" : "image/jpeg";
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, PHOTO_QUALITY));
  if (!blob) throw new Error("This picture could not be saved.");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type, width: fitted.width, height: fitted.height };
}

async function decodeImage(bytes, type) {
  const blob = new Blob([bytes], { type });
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch {
      /* fall through to an image element */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    return await loadImage(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function readJpegSize(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 8 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) return null;
    const size = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (size < 2 || offset + 2 + size > bytes.length) return null;
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: (bytes[offset + 5] << 8) | bytes[offset + 6], width: (bytes[offset + 7] << 8) | bytes[offset + 8] };
    }
    offset += 2 + size;
  }
  return null;
}

export function pixelsAreUnrotated(image, bytes, orientation) {
  if (!orientation || orientation === 1) return false;
  if (orientation < 5 || orientation > 8) return false;
  const stored = readJpegSize(bytes);
  if (!stored || stored.width === stored.height) return false;
  return image.width === stored.width && image.height === stored.height;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("This picture could not be read."));
    image.src = url;
  });
}

export function drawOriented(ctx, image, orientation, width, height) {
  ctx.save();
  switch (orientation) {
    case 2:
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
      break;
    case 3:
      ctx.translate(width, height);
      ctx.rotate(Math.PI);
      break;
    case 4:
      ctx.translate(0, height);
      ctx.scale(1, -1);
      break;
    case 5:
      ctx.rotate(Math.PI / 2);
      ctx.scale(1, -1);
      break;
    case 6:
      ctx.translate(width, 0);
      ctx.rotate(Math.PI / 2);
      break;
    case 7:
      ctx.translate(width, height);
      ctx.rotate(-Math.PI / 2);
      ctx.scale(1, -1);
      break;
    case 8:
      ctx.translate(0, height);
      ctx.rotate(-Math.PI / 2);
      break;
    default:
      break;
  }
  const swapped = orientation >= 5 && orientation <= 8;
  ctx.drawImage(image, 0, 0, swapped ? height : width, swapped ? width : height);
  ctx.restore();
}

async function supportsWebp() {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.8));
  return Boolean(blob && blob.type === "image/webp");
}
