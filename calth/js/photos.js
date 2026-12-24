/**
 * Photograph metadata. The picture bytes live in IndexedDB, not here.
 * Longest-edge maths and JPEG orientation/GPS tags are pure so they can
 * be tested without a canvas. Re-encoding through a canvas, which drops
 * EXIF, runs in the browser.
 */

export const PHOTO_MAX_EDGE = 1600;
export const PHOTO_QUALITY = 0.8;
export const REPORT_PHOTO_LIMIT = 4;
export const MAX_PHOTOS = 24;
export const MAX_CAPTION = 200;

const PHOTO_ID = /^[A-Za-z0-9_-]{1,40}$/;

export function fittedSize(width, height, maxEdge = PHOTO_MAX_EDGE) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { error: "The picture has no size." };
  }
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width: Math.round(width), height: Math.round(height) };
  const scale = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** EXIF orientations 5–8 swap the axes. 1 is the default when the file has no tag. */
export function orientedDimensions(width, height, orientation = 1) {
  const turn = Number.isInteger(orientation) && orientation >= 5 && orientation <= 8;
  return turn ? { width: height, height: width } : { width, height };
}

/**
 * Read the orientation tag and whether a GPS IFD is present.
 * Returns orientation 1 and gps false when the file is not a JPEG or has no Exif.
 */
export function readJpegMetadata(bytes) {
  const fallback = { orientation: 1, gps: false };
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return fallback;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return fallback;
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) return fallback;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) return fallback;
    const size = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (size < 2 || offset + 2 + size > bytes.length) return fallback;
    if (marker === 0xe1) {
      const parsed = readExif(bytes.subarray(offset + 4, offset + 2 + size));
      return parsed ?? fallback;
    }
    offset += 2 + size;
  }
  return fallback;
}

function readExif(segment) {
  if (segment.length < 16) return null;
  const sig = [0x45, 0x78, 0x69, 0x66, 0, 0];
  for (let i = 0; i < sig.length; i += 1) if (segment[i] !== sig[i]) return null;
  const little = segment[6] === 0x49 && segment[7] === 0x49;
  const big = segment[6] === 0x4d && segment[7] === 0x4d;
  if (!little && !big) return null;
  const view = new DataView(segment.buffer, segment.byteOffset, segment.byteLength);
  const u16 = (at) => view.getUint16(at, little);
  const u32 = (at) => view.getUint32(at, little);
  if (u16(8) !== 42) return null;
  const ifd = u32(10);
  const base = 6;
  if (base + ifd + 2 > segment.length) return null;
  const count = u16(base + ifd);
  let orientation = 1;
  let gps = false;
  for (let i = 0; i < count; i += 1) {
    const entry = base + ifd + 2 + i * 12;
    if (entry + 12 > segment.length) return null;
    const tag = u16(entry);
    const type = u16(entry + 2);
    if (tag === 0x0112 && type === 3) {
      const value = u16(entry + 8);
      if (value >= 1 && value <= 8) orientation = value;
    }
    if (tag === 0x8825) gps = true;
  }
  return { orientation, gps };
}

export function includedForReport(photos) {
  const included = [];
  const overflow = [];
  for (const photo of photos ?? []) {
    if (!photo.include) continue;
    if (included.length < REPORT_PHOTO_LIMIT) included.push(photo);
    else overflow.push(photo);
  }
  return { included, overflow };
}

export function photographLines(photos) {
  const { included } = includedForReport(photos);
  if (!included.length) return "(none)";
  return included.map((photo, index) => `${index + 1}. ${photo.caption.trim() || "(no caption)"}`).join("\n");
}

export function parsePhotoList(value) {
  if (value == null) return { photos: [] };
  if (!Array.isArray(value)) return { error: "Photographs must be a list." };
  if (value.length > MAX_PHOTOS) return { error: `A game can hold ${MAX_PHOTOS} photographs.` };
  const photos = [];
  const seen = new Set();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: "A photograph record is invalid." };
    for (const key of Object.keys(item)) {
      if (key !== "id" && key !== "caption" && key !== "include") return { error: "A photograph record has an unknown field." };
    }
    if (typeof item.id !== "string" || !PHOTO_ID.test(item.id) || seen.has(item.id)) {
      return { error: "A photograph has a bad id." };
    }
    seen.add(item.id);
    if (typeof item.caption !== "string") return { error: "A photograph caption must be text." };
    const caption = item.caption.trim();
    if (caption.length > MAX_CAPTION) return { error: `A caption must be ${MAX_CAPTION} characters or fewer.` };
    if (/[\u0000-\u001F]/.test(caption)) return { error: "A caption contains invalid characters." };
    if (typeof item.include !== "boolean") return { error: "Each photograph needs an include flag." };
    photos.push({ id: item.id, caption, include: item.include });
  }
  return { photos };
}

export function appendPhoto(photos, photo) {
  const parsed = parsePhotoList(photos);
  if (parsed.error) return parsed;
  if (parsed.photos.length >= MAX_PHOTOS) return { error: `A game can hold ${MAX_PHOTOS} photographs.` };
  const next = parsePhotoList([...(parsed.photos), { id: photo.id, caption: photo.caption ?? "", include: photo.include !== false }]);
  return next;
}

export function updatePhoto(photos, id, patch) {
  const parsed = parsePhotoList(photos);
  if (parsed.error) return parsed;
  const index = parsed.photos.findIndex((photo) => photo.id === id);
  if (index < 0) return { error: "That photograph is not on this game." };
  const current = parsed.photos[index];
  const candidate = {
    ...current,
    caption: Object.hasOwn(patch, "caption") ? patch.caption : current.caption,
    include: Object.hasOwn(patch, "include") ? patch.include : current.include,
  };
  const list = parsed.photos.slice();
  list[index] = candidate;
  return parsePhotoList(list);
}

export function removePhoto(photos, id) {
  const parsed = parsePhotoList(photos);
  if (parsed.error) return parsed;
  const list = parsed.photos.filter((photo) => photo.id !== id);
  if (list.length === parsed.photos.length) return { error: "That photograph is not on this game." };
  return { photos: list };
}

export function movePhoto(photos, id, direction) {
  const parsed = parsePhotoList(photos);
  if (parsed.error) return parsed;
  const index = parsed.photos.findIndex((photo) => photo.id === id);
  if (index < 0) return { error: "That photograph is not on this game." };
  const target = index + direction;
  if (target < 0 || target >= parsed.photos.length) return { photos: parsed.photos };
  const list = parsed.photos.slice();
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item);
  return { photos: list };
}

export function extensionForType(type) {
  if (type === "image/webp") return "webp";
  if (type === "image/jpeg") return "jpg";
  return null;
}

export function typeForExtension(ext) {
  if (ext === "webp") return "image/webp";
  if (ext === "jpg") return "image/jpeg";
  return null;
}

export function allPhotoIds(state) {
  const ids = [];
  for (let id = 1; id <= 8; id += 1) {
    for (const photo of state.games?.[String(id)]?.photos ?? []) ids.push(photo.id);
  }
  return ids;
}
