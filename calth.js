"use strict";

/**
 * Battle of Calth storage and admin API.
 * Files live under DATA_DIR/calth/ and never mix with Sunset Heresy collections.
 * Approach notes: https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-storage.md
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");

const STATE_VERSION = 5;
const GAME_COUNT = 8;
const MAX_NOTES = 4000;
const MAX_NAME = 80;
const MAX_IMPORT_CHARS = 500000;
const MAX_PHOTOS_PER_GAME = 24;
const MAX_CAPTION = 200;
const PHOTO_ID = /^[A-Za-z0-9_-]{1,40}$/;
const PHOTO_FILE = /^([A-Za-z0-9_-]{1,40})\.(jpg|jpeg|png|webp)$/;
const ZIP_PHOTO_PATH = /^photos\/([A-Za-z0-9_-]{1,40})\.(jpg|jpeg|png|webp)$/;
const GAME_FIELDS = [
  "vpUm",
  "vpWb",
  "winnerOverride",
  "objectiveUm",
  "objectiveWb",
  "notes",
  "highlights",
  "photos",
  "album",
  "lists",
  "characters",
  "primeUnit",
  "primeNote",
  "primeFor",
  "korPhaeronWounded"
];
const RETIRED_FIELDS = [
  "catchUpUm",
  "catchUpWb",
  "prizeSpentIn",
  "arutanOpened",
  "titanCrewSpentIn",
  "depletedUm",
  "depletedWb"
];
const IMPORT_TOKEN_MS = 15 * 60 * 1000;
const ORPHAN_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const pendingImports = new Map();

const PHOTO_MAX_DEFAULT = 5 * 1024 * 1024;
const PHOTOS_TOTAL_DEFAULT = 80 * 1024 * 1024;
const PHOTOS_COUNT_DEFAULT = 192;
const IMPORT_MAX_DEFAULT = 32 * 1024 * 1024;
const ZIP_UNCOMPRESSED_DEFAULT = 64 * 1024 * 1024;

function envBytes(name, fallback, min, max) {
  const raw = Number(process.env[name]);
  if (Number.isFinite(raw) && raw >= min) return Math.min(Math.floor(raw), max);
  return fallback;
}

function photoMaxBytes() {
  return envBytes("CALTH_PHOTO_MAX_BYTES", PHOTO_MAX_DEFAULT, 1024, 16 * 1024 * 1024);
}

function photosTotalMaxBytes() {
  return envBytes("CALTH_PHOTOS_MAX_BYTES", PHOTOS_TOTAL_DEFAULT, 4096, 256 * 1024 * 1024);
}

function photosMaxCount() {
  return envBytes("CALTH_PHOTOS_MAX_COUNT", PHOTOS_COUNT_DEFAULT, 1, 512);
}

function importMaxBytes() {
  return envBytes("CALTH_IMPORT_MAX_BYTES", IMPORT_MAX_DEFAULT, 1024, 64 * 1024 * 1024);
}

function zipUncompressedMaxBytes() {
  return envBytes("CALTH_ZIP_MAX_BYTES", ZIP_UNCOMPRESSED_DEFAULT, 4096, 128 * 1024 * 1024);
}

function emptyGame() {
  return {
    vpUm: null,
    vpWb: null,
    winnerOverride: null,
    objectiveUm: false,
    objectiveWb: false,
    notes: "",
    highlights: "",
    photos: [],
    album: "",
    lists: { um: "", wb: "" },
    characters: [],
    primeUnit: "",
    primeNote: "",
    primeFor: null,
    korPhaeronWounded: false
  };
}

function defaultSettings() {
  return { showPlayerNames: false, names: { um: "", wb: "" } };
}

function emptyState() {
  const games = {};
  for (let id = 1; id <= GAME_COUNT; id += 1) games[String(id)] = emptyGame();
  return { version: STATE_VERSION, games, settings: defaultSettings() };
}

function isNeverSlain(name) {
  if (typeof name !== "string") return false;
  const words = name.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const has = (word) => words.includes(word);
  if (has("guilliman") || has("ventanus") || has("erebus")) return true;
  return has("kor") && has("phaeron");
}

function isAllowedListUrl(value) {
  if (value === "") return true;
  if (typeof value !== "string") return false;
  if (value !== value.trim() || /\s/.test(value)) return false;
  let url;
  try {
    url = new URL(value);
  } catch (_) {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  return !!url.hostname;
}

function normalizeListUrl(value) {
  if (typeof value !== "string") {
    return { ok: false, error: "Army list links must be empty or an http(s) URL." };
  }
  const url = value.trim();
  if (!isAllowedListUrl(url)) {
    return {
      ok: false,
      error: "Army list links must be empty or an http(s) URL. Other links, including javascript:, are rejected."
    };
  }
  return { ok: true, url };
}

function derivedWinner(game) {
  if (!game || !Number.isInteger(game.vpUm) || !Number.isInteger(game.vpWb)) return null;
  if (game.vpUm > game.vpWb) return "um";
  if (game.vpWb > game.vpUm) return "wb";
  return "draw";
}

function resolveWinner(game) {
  if (!game) return null;
  if (game.winnerOverride === "um" || game.winnerOverride === "wb" || game.winnerOverride === "draw") {
    return game.winnerOverride;
  }
  return derivedWinner(game);
}

function primeEntitlement(state, gameNumber) {
  if (!Number.isInteger(gameNumber) || gameNumber <= 1 || gameNumber > GAME_COUNT) {
    return { side: null, kind: gameNumber === 1 ? "first" : "none" };
  }
  const winner = resolveWinner(state.games[String(gameNumber - 1)]);
  if (winner === "um" || winner === "wb") return { side: winner, kind: "winner" };
  if (winner === "draw") return { side: null, kind: "draw" };
  return { side: null, kind: "pending" };
}

function casualtyOutcome(name, roll) {
  if (typeof name !== "string" || !name.trim()) return { ok: false, error: "Enter a character name." };
  if (!Number.isInteger(roll) || roll < 1 || roll > 6) return { ok: false, error: "Enter a D6 from 1 to 6." };
  const spared = isNeverSlain(name);
  if (roll === 1 && spared) return { ok: true, result: "wounded" };
  if (roll === 1) return { ok: true, result: "slain" };
  if (roll <= 3) return { ok: true, result: "wounded" };
  return { ok: true, result: "recovered" };
}

function cleanProse(value, label) {
  if (typeof value !== "string") return { error: label + " must be text." };
  const text = value.trim();
  if (text.length > MAX_NOTES) return { error: label + " are limited to 4,000 characters." };
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) return { error: label + " contain invalid characters." };
  return { text };
}

function cleanOptionalName(value, label) {
  if (typeof value !== "string") return { error: label + " must be text." };
  const name = value.trim();
  if (name.length > MAX_NAME) return { error: label + " must be " + MAX_NAME + " characters or fewer." };
  if (/[\u0000-\u001F]/.test(name)) return { error: label + " contains invalid characters." };
  return { name };
}

function cleanName(value, label) {
  if (typeof value !== "string") return { error: label + " must be text." };
  const name = value.trim();
  if (!name) return { error: label + " is required." };
  if (name.length > MAX_NAME) return { error: label + " must be " + MAX_NAME + " characters or fewer." };
  if (/[\u0000-\u001F]/.test(name)) return { error: label + " contains invalid characters." };
  return { name };
}

function parsePhotoList(value) {
  if (value == null) return { photos: [] };
  if (!Array.isArray(value)) return { error: "Photographs must be a list." };
  if (value.length > MAX_PHOTOS_PER_GAME) return { error: "A game can hold " + MAX_PHOTOS_PER_GAME + " photographs." };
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
    if (caption.length > MAX_CAPTION) return { error: "A caption must be " + MAX_CAPTION + " characters or fewer." };
    if (/[\u0000-\u001F]/.test(caption)) return { error: "A caption contains invalid characters." };
    if (typeof item.include !== "boolean") return { error: "Each photograph needs an include flag." };
    photos.push({ id: item.id, caption, include: item.include });
  }
  return { photos };
}

function invalid(errors, message) {
  errors.push(message);
}

function copyScore(src, game, id, errors) {
  for (const key of ["vpUm", "vpWb"]) {
    const value = src[key];
    if (value == null) game[key] = null;
    else if (!Number.isInteger(value) || value < 0 || value > 999) {
      invalid(errors, "Game " + id + " " + key + " must be a whole number from 0 to 999, or null.");
    } else game[key] = value;
  }
  if (src.winnerOverride == null) game.winnerOverride = null;
  else if (src.winnerOverride === "um" || src.winnerOverride === "wb" || src.winnerOverride === "draw") {
    game.winnerOverride = src.winnerOverride;
  } else invalid(errors, "Game " + id + " result override is not valid.");
  if (typeof src.objectiveUm !== "boolean" || typeof src.objectiveWb !== "boolean") {
    invalid(errors, "Game " + id + " narrative objectives must be yes or no.");
  } else {
    game.objectiveUm = src.objectiveUm;
    game.objectiveWb = src.objectiveWb;
  }
  const notes = cleanProse(src.notes == null ? "" : src.notes, "Notes");
  if (src.notes == null) game.notes = "";
  else if (notes.error) invalid(errors, "Game " + id + ": " + notes.error);
  else game.notes = notes.text;
  if (src.highlights == null) game.highlights = "";
  else {
    const highlights = cleanProse(src.highlights, "Narrative highlights");
    if (highlights.error) invalid(errors, "Game " + id + ": " + highlights.error);
    else game.highlights = highlights.text;
  }
  const photos = parsePhotoList(src.photos);
  if (photos.error) invalid(errors, "Game " + id + ": " + photos.error);
  else game.photos = photos.photos;
  if (src.album == null || src.album === "") game.album = "";
  else {
    const album = normalizeListUrl(src.album);
    if (!album.ok) invalid(errors, "Game " + id + " shared album: " + album.error);
    else game.album = album.url;
  }
}

function copySettings(input, state, errors) {
  const settings = input.settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    invalid(errors, "Campaign settings are missing.");
    return;
  }
  for (const key of Object.keys(settings)) {
    if (key !== "showPlayerNames" && key !== "names") invalid(errors, 'Unknown setting "' + key + '".');
  }
  if (typeof settings.showPlayerNames !== "boolean") invalid(errors, "Show player names must be yes or no.");
  else state.settings.showPlayerNames = settings.showPlayerNames;
  const names = settings.names;
  if (!names || typeof names !== "object" || Array.isArray(names)) {
    invalid(errors, "Player names are missing.");
    return;
  }
  for (const key of Object.keys(names)) {
    if (key !== "um" && key !== "wb") invalid(errors, 'Unknown player name "' + key + '".');
  }
  for (const side of ["um", "wb"]) {
    if (typeof names[side] !== "string") {
      invalid(errors, (side === "um" ? "Ultramarines" : "Word Bearers") + " player name must be text.");
      continue;
    }
    const cleaned = cleanOptionalName(names[side], (side === "um" ? "Ultramarines" : "Word Bearers") + " player name");
    if (cleaned.error) invalid(errors, cleaned.error);
    else state.settings.names[side] = cleaned.name;
  }
}

function copyLists(src, game, id, errors) {
  const lists = src.lists;
  if (!lists || typeof lists !== "object" || Array.isArray(lists)) {
    invalid(errors, "Game " + id + " is missing its army list links.");
    return;
  }
  for (const key of Object.keys(lists)) {
    if (key !== "um" && key !== "wb") invalid(errors, "Game " + id + ' has an unknown army list "' + key + '".');
  }
  if (!Object.prototype.hasOwnProperty.call(lists, "um") || !Object.prototype.hasOwnProperty.call(lists, "wb")) {
    invalid(errors, "Game " + id + " needs an Ultramarines list link and a Word Bearers list link. Empty is allowed.");
  }
  for (const side of ["um", "wb"]) {
    const value = lists[side];
    if (typeof value !== "string") {
      invalid(errors, "Game " + id + " " + (side === "um" ? "Ultramarines" : "Word Bearers") + " list link must be text.");
      continue;
    }
    const parsed = normalizeListUrl(value);
    if (!parsed.ok) invalid(errors, "Game " + id + " " + (side === "um" ? "Ultramarines" : "Word Bearers") + " list link: " + parsed.error);
    else game.lists[side] = parsed.url;
  }
}

function copyCharacters(src, game, id, errors) {
  if (!Array.isArray(src.characters)) {
    invalid(errors, "Game " + id + " character rolls must be a list.");
    return;
  }
  if (src.characters.length > 20) invalid(errors, "Game " + id + " has too many character rolls.");
  const seen = new Set();
  for (const character of src.characters) {
    if (!character || typeof character !== "object") {
      invalid(errors, "Game " + id + " has a character roll that is not an object.");
      continue;
    }
    if (typeof character.id !== "string" || !PHOTO_ID.test(character.id) || seen.has(character.id)) {
      invalid(errors, "Game " + id + " has a character roll with a bad id.");
      continue;
    }
    seen.add(character.id);
    if (character.side !== "um" && character.side !== "wb") {
      invalid(errors, "Game " + id + " has a character roll without a side.");
      continue;
    }
    const cleaned = cleanName(character.name, "Character name");
    const outcome = casualtyOutcome(cleaned.name || "", character.roll);
    if (cleaned.error || !outcome.ok) {
      invalid(errors, "Game " + id + " has a character roll with a bad name or D6.");
      continue;
    }
    game.characters.push({ id: character.id, name: cleaned.name, side: character.side, roll: character.roll });
  }
}

function copyFlags(src, game, id, errors) {
  if (src.primeUnit == null) game.primeUnit = "";
  else {
    const unit = cleanOptionalName(src.primeUnit, "Prime advantage unit");
    if (unit.error) invalid(errors, "Game " + id + ": " + unit.error);
    else game.primeUnit = unit.name;
  }
  if (src.primeNote == null) game.primeNote = "";
  else {
    const note = cleanProse(src.primeNote, "Prime advantage note");
    if (note.error) invalid(errors, "Game " + id + ": " + note.error);
    else game.primeNote = note.text;
  }
  if (src.primeFor == null) game.primeFor = null;
  else if (src.primeFor === "um" || src.primeFor === "wb") game.primeFor = src.primeFor;
  else invalid(errors, "Game " + id + " Prime advantage side is not valid.");
  if (typeof src.korPhaeronWounded !== "boolean") invalid(errors, "Game " + id + " Kor Phaeron flag must be yes or no.");
  else game.korPhaeronWounded = src.korPhaeronWounded;
  if (id !== 4 && game.korPhaeronWounded) invalid(errors, "Only Game 4 can mark Kor Phaeron wounded for the campaign.");
}

function validateState(input) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["Campaign file must be a JSON object."] };
  }
  for (const key of Object.keys(input)) {
    if (key !== "version" && key !== "games" && key !== "settings") invalid(errors, 'Unknown field "' + key + '".');
  }
  if (input.version !== STATE_VERSION) {
    invalid(errors, "Unsupported campaign file version (" + String(input.version) + "). This server reads version " + STATE_VERSION + ".");
  }
  if (!input.games || typeof input.games !== "object" || Array.isArray(input.games)) {
    invalid(errors, "Campaign file is missing its eight games.");
    return { ok: false, errors: errors.slice(0, 20) };
  }
  for (let id = 1; id <= GAME_COUNT; id += 1) {
    if (!Object.prototype.hasOwnProperty.call(input.games, String(id))) invalid(errors, "Game " + id + " is missing.");
  }
  for (const key of Object.keys(input.games)) {
    if (!/^([1-8])$/.test(key)) invalid(errors, 'Unknown game "' + key + '".');
  }

  const state = emptyState();
  for (let id = 1; id <= GAME_COUNT; id += 1) {
    const src = input.games[String(id)];
    if (!src || typeof src !== "object" || Array.isArray(src)) {
      invalid(errors, "Game " + id + " must be an object.");
      continue;
    }
    for (const key of Object.keys(src)) {
      if (!GAME_FIELDS.includes(key)) invalid(errors, "Game " + id + ' has an unknown field "' + key + '".');
    }
    const game = state.games[String(id)];
    copyScore(src, game, id, errors);
    copyLists(src, game, id, errors);
    copyCharacters(src, game, id, errors);
    copyFlags(src, game, id, errors);
  }

  copySettings(input, state, errors);
  if (errors.length) return { ok: false, errors: errors.slice(0, 20) };

  const photoIds = new Set();
  for (let id = 1; id <= GAME_COUNT; id += 1) {
    const game = state.games[String(id)];
    const entitled = primeEntitlement(state, id);
    const picked = Boolean(game.primeUnit || game.primeNote || game.primeFor);
    if (id === 1 && picked) invalid(errors, "Game 1 cannot record a Prime advantage pick.");
    if (picked && game.primeFor !== entitled.side) {
      invalid(errors, "Game " + id + "'s Prime advantage pick does not match the previous game's winner.");
    }
    for (const photo of game.photos) {
      if (photoIds.has(photo.id)) invalid(errors, "Photo " + photo.id + " is listed on more than one game.");
      photoIds.add(photo.id);
    }
  }
  if (errors.length) return { ok: false, errors: errors.slice(0, 20) };
  return { ok: true, errors: [], state };
}

function migrateGame(game) {
  if (!game || typeof game !== "object" || Array.isArray(game)) return game;
  const next = { ...game };
  for (const key of RETIRED_FIELDS) delete next[key];
  if (!Array.isArray(next.photos)) next.photos = [];
  if (typeof next.album !== "string") next.album = "";
  if (typeof next.primeUnit !== "string") next.primeUnit = "";
  if (typeof next.primeNote !== "string") next.primeNote = "";
  if (next.primeFor !== "um" && next.primeFor !== "wb") next.primeFor = null;
  return next;
}

function migrateState(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  if (data.version !== 1 && data.version !== 2 && data.version !== 3 && data.version !== 4) return data;
  const games = {};
  const source = data.games;
  if (source && typeof source === "object" && !Array.isArray(source)) {
    for (const key of Object.keys(source)) games[key] = migrateGame(source[key]);
  }
  return {
    version: STATE_VERSION,
    games,
    settings: data.version === 1 ? defaultSettings() : data.settings || defaultSettings()
  };
}

function importStateObject(data) {
  return validateState(migrateState(data));
}

function importStateText(json) {
  if (typeof json !== "string") return { ok: false, errors: ["Campaign file must be JSON text."] };
  if (json.length > MAX_IMPORT_CHARS) return { ok: false, errors: ["Campaign file is too large."] };
  let data;
  try {
    data = JSON.parse(json);
  } catch (_) {
    return { ok: false, errors: ["Campaign file is not valid JSON."] };
  }
  return importStateObject(data);
}

function allPhotoIds(state) {
  const ids = [];
  for (let id = 1; id <= GAME_COUNT; id += 1) {
    for (const photo of (state.games && state.games[String(id)] && state.games[String(id)].photos) || []) {
      ids.push(photo.id);
    }
  }
  return ids;
}

function detectImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

function mimeMatches(declared, detected) {
  if (!declared) return true;
  const mime = String(declared).split(";")[0].trim().toLowerCase();
  if (!mime || mime === "application/octet-stream") return true;
  if (mime === "image/jpg") return detected.mime === "image/jpeg";
  return mime === detected.mime;
}

function crc32(buf) {
  return zlib.crc32(buf) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { dosTime, dosDate };
}

function packZip(files) {
  const now = dosDateTime(new Date());
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(now.dosTime, 10);
    local.writeUInt16LE(now.dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const localFull = Buffer.concat([local, name, data]);
    locals.push(localFull);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(now.dosTime, 12);
    central.writeUInt16LE(now.dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, name]));
    offset += localFull.length;
  }
  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralDir, eocd]);
}

function findEocd(buf) {
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

// Zip path checks. Directory entries are allowed when the path is otherwise safe.
// https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-storage.md
function zipEntryPath(name) {
  if (typeof name !== "string") return "";
  return name.endsWith("/") ? name.slice(0, -1) : name;
}

function isZipDirectory(name) {
  return typeof name === "string" && name.endsWith("/") && name.length > 1;
}

function unsafeZipName(name) {
  const pathName = zipEntryPath(name);
  if (!pathName || pathName.includes("\0") || pathName.includes("\\") || pathName.startsWith("/") || /^[A-Za-z]:/.test(pathName)) {
    return true;
  }
  const parts = pathName.split("/");
  return parts.some((part) => !part || part === "." || part === "..");
}

function unpackZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return { ok: false, error: "That file is not a zip backup." };
  const eocd = findEocd(buf);
  if (eocd < 0) return { ok: false, error: "That file is not a zip backup." };
  const entries = buf.readUInt16LE(eocd + 10);
  const centralSize = buf.readUInt32LE(eocd + 12);
  const centralOffset = buf.readUInt32LE(eocd + 16);
  if (entries > 256) return { ok: false, error: "Zip backup has too many files." };
  if (centralOffset + centralSize > buf.length) return { ok: false, error: "That file is not a zip backup." };

  const files = Object.create(null);
  let uncompressed = 0;
  let cursor = centralOffset;
  for (let i = 0; i < entries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      return { ok: false, error: "That file is not a zip backup." };
    }
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const crc = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const size = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.slice(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;
    if (flags & 0x1) return { ok: false, error: "Encrypted zip backups are not accepted." };
    if (method !== 0 && method !== 8) return { ok: false, error: "Zip backup uses an unsupported compression method." };
    if (unsafeZipName(name)) return { ok: false, error: "Zip backup contains an unsafe path." };
    if (Object.prototype.hasOwnProperty.call(files, name)) return { ok: false, error: "Zip backup stores the same file twice." };
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      return { ok: false, error: "That file is not a zip backup." };
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) return { ok: false, error: "That file is not a zip backup." };
    const compressed = buf.slice(dataStart, dataEnd);
    let data;
    try {
      data = method === 0 ? compressed : zlib.inflateRawSync(compressed, { maxOutputLength: zipUncompressedMaxBytes() });
    } catch (_) {
      return { ok: false, error: "Zip backup could not be decompressed." };
    }
    if (data.length !== size) return { ok: false, error: "Zip backup file size does not match." };
    if (crc32(data) !== crc) return { ok: false, error: "Zip backup file checksum does not match." };
    uncompressed += data.length;
    if (uncompressed > zipUncompressedMaxBytes()) return { ok: false, error: "Zip backup is too large." };
    if (isZipDirectory(name)) continue;
    files[name] = data;
  }
  return { ok: true, files };
}

function createCalthApi(deps) {
  const DATA = deps.DATA;
  const getSession = deps.getSession;
  const requireRole = deps.requireRole;
  const send = deps.send;
  const httpError = deps.httpError;
  const atomicWrite = deps.atomicWrite;
  const corsHeaders = deps.corsHeaders;

  function calthRoot() {
    return path.join(DATA, "calth");
  }

  function statePath() {
    return path.join(calthRoot(), "state.json");
  }

  function photosDir() {
    return path.join(calthRoot(), "photos");
  }

  function ensureCalthDirs() {
    fs.mkdirSync(photosDir(), { recursive: true });
  }

  function resolvedInside(root, filePath) {
    if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true });
    const rootReal = fs.realpathSync(root);
    const parent = path.dirname(filePath);
    if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
    const parentReal = fs.realpathSync(parent);
    const resolved = path.resolve(parentReal, path.basename(filePath));
    const rel = path.relative(rootReal, resolved);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw httpError(500, "Refusing to write outside the Calth data directory");
    }
    return resolved;
  }

  function readStoredState() {
    const fp = statePath();
    if (!fs.existsSync(fp)) return { empty: true, state: emptyState() };
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
    } catch (_) {
      throw httpError(500, "Calth state could not be read");
    }
    const checked = importStateObject(parsed);
    if (!checked.ok) throw httpError(500, "Calth state is not valid");
    return { empty: false, state: checked.state };
  }

  function writeState(state) {
    ensureCalthDirs();
    const dest = resolvedInside(calthRoot(), statePath());
    atomicWrite(dest, JSON.stringify(state, null, 2) + "\n");
  }

  function listPhotoFiles() {
    const dir = photosDir();
    if (!fs.existsSync(dir)) return [];
    const out = [];
    for (const name of fs.readdirSync(dir)) {
      const match = PHOTO_FILE.exec(name);
      if (!match) continue;
      const fp = path.join(dir, name);
      let st;
      try {
        st = fs.statSync(fp);
      } catch (_) {
        continue;
      }
      if (!st.isFile()) continue;
      out.push({ id: match[1], ext: match[2], name, path: fp, size: st.size, mtimeMs: st.mtimeMs });
    }
    return out;
  }

  function findPhoto(id) {
    if (!PHOTO_ID.test(id)) return null;
    const matches = listPhotoFiles().filter((file) => file.id === id);
    return matches[0] || null;
  }

  function photosTotalSize() {
    return listPhotoFiles().reduce((sum, file) => sum + file.size, 0);
  }

  function requireAdmin(req, res) {
    const auth = getSession(req);
    const gate = requireRole(auth, ["campaign_admin"]);
    if (!gate.ok) {
      send(res, gate.status, { error: gate.error });
      return null;
    }
    return auth;
  }

  function sendBytes(req, res, status, buf, headers) {
    res.writeHead(status, {
      ...(corsHeaders ? corsHeaders(req) : {}),
      "X-Content-Type-Options": "nosniff",
      ...headers
    });
    res.end(buf);
  }

  function readRawBody(req, limit, tooBigMessage) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      let settled = false;
      let tooBig = false;
      function fail(err) {
        if (settled) return;
        settled = true;
        reject(err);
      }
      req.on("data", (chunk) => {
        if (settled || tooBig) return;
        size += chunk.length;
        if (size > limit) {
          tooBig = true;
          fail(httpError(413, tooBigMessage));
          setImmediate(() => {
            if (!req.destroyed) req.destroy();
          });
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        if (settled) return;
        settled = true;
        resolve(Buffer.concat(chunks));
      });
      req.on("error", (err) => {
        if (settled) return;
        if (err && (err.code === "ECONNRESET" || err.code === "EPIPE")) return;
        fail(err);
      });
    });
  }

  function parseMultipart(buf, contentType) {
    const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || "");
    if (!match) return { ok: false, error: "Upload is missing a multipart boundary." };
    const boundary = Buffer.from("--" + (match[1] || match[2]).trim());
    const parts = [];
    let start = buf.indexOf(boundary);
    if (start < 0) return { ok: false, error: "Upload is not valid multipart data." };
    start += boundary.length;
    while (start < buf.length) {
      if (buf[start] === 0x2d && buf[start + 1] === 0x2d) break;
      if (buf[start] === 0x0d && buf[start + 1] === 0x0a) start += 2;
      const next = buf.indexOf(boundary, start);
      if (next < 0) break;
      let part = buf.slice(start, next);
      if (part.length >= 2 && part[part.length - 2] === 0x0d && part[part.length - 1] === 0x0a) {
        part = part.slice(0, -2);
      }
      const split = part.indexOf("\r\n\r\n");
      if (split >= 0) {
        const headerText = part.slice(0, split).toString("utf8");
        const body = part.slice(split + 4);
        const headers = {};
        for (const line of headerText.split("\r\n")) {
          const idx = line.indexOf(":");
          if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
        }
        parts.push({ headers, body });
      }
      start = next + boundary.length;
    }
    const file = parts.find((part) => {
      const disp = part.headers["content-disposition"] || "";
      return /name="(?:photo|file|image)"/i.test(disp) || /filename=/i.test(disp);
    });
    if (!file) return { ok: false, error: "Upload is missing a photograph file." };
    return { ok: true, body: file.body, mime: file.headers["content-type"] || "" };
  }

  function savePhotoBuffer(buf, declaredMime) {
    if (!buf || !buf.length) throw httpError(400, "Photograph is empty.");
    if (buf.length > photoMaxBytes()) throw httpError(413, "Photograph is too large.");
    const detected = detectImage(buf);
    if (!detected) throw httpError(400, "Photograph must be a JPEG, PNG, or WebP image.");
    if (!mimeMatches(declaredMime, detected)) {
      throw httpError(400, "Photograph type does not match the file contents.");
    }
    ensureCalthDirs();
    const existing = listPhotoFiles();
    if (existing.length >= photosMaxCount()) throw httpError(413, "Calth already has the maximum number of photographs.");
    if (photosTotalSize() + buf.length > photosTotalMaxBytes()) {
      throw httpError(413, "Calth photographs would exceed the total size limit.");
    }
    let id;
    do {
      id = "p" + crypto.randomBytes(12).toString("hex");
    } while (findPhoto(id));
    const dest = resolvedInside(photosDir(), path.join(photosDir(), id + "." + detected.ext));
    if (path.basename(dest) !== id + "." + detected.ext) {
      throw httpError(500, "Refusing to write outside the Calth data directory");
    }
    atomicWrite(dest, buf);
    return { id, mime: detected.mime, size: buf.length, url: "/api/calth/photos/" + id };
  }

  function photoReferenced(id) {
    return allPhotoIds(readStoredState().state).includes(id);
  }

  function missingReferencedPhotos(state) {
    return allPhotoIds(state).filter((id) => !findPhoto(id));
  }

  function newMissingReferencedPhotos(nextState, previousState) {
    const previousIds = new Set(previousState ? allPhotoIds(previousState) : []);
    return missingReferencedPhotos(nextState).filter((id) => !previousIds.has(id));
  }

  function dropPhotoReference(state, id) {
    const next = JSON.parse(JSON.stringify(state));
    for (let gameId = 1; gameId <= GAME_COUNT; gameId += 1) {
      const game = next.games[String(gameId)];
      game.photos = game.photos.filter((photo) => photo.id !== id);
    }
    return next;
  }

  function readPreviousStateForCleanup() {
    try {
      return readStoredState().state;
    } catch (_) {
      return null;
    }
  }

  function deletePhotoFile(id) {
    const file = findPhoto(id);
    if (!file) return false;
    const resolved = resolvedInside(photosDir(), file.path);
    fs.unlinkSync(resolved);
    return true;
  }

  // Referenced photos only. Missing files are reported, never skipped.
  // https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-storage.md
  function collectReferencedPhotos(state) {
    const photos = [];
    const missing = [];
    for (const id of allPhotoIds(state)) {
      const file = findPhoto(id);
      if (!file) {
        missing.push(id);
        continue;
      }
      const data = fs.readFileSync(file.path);
      const detected = detectImage(data);
      if (!detected) {
        missing.push(id);
        continue;
      }
      photos.push({
        id,
        mime: detected.mime,
        ext: detected.ext === "jpeg" ? "jpg" : detected.ext,
        data
      });
    }
    return { photos, missing };
  }

  function readPhotoRecord(file) {
    const data = fs.readFileSync(file.path);
    const detected = detectImage(data);
    if (!detected) return null;
    return {
      id: file.id,
      mime: detected.mime,
      ext: detected.ext === "jpeg" ? "jpg" : detected.ext,
      data
    };
  }

  // Drop detached or stale unreferenced photographs. Keep fresh uploads.
  // https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-storage.md
  function cleanupOrphanPhotos(nextState, previousState) {
    if (!previousState) return;
    const keep = new Set(allPhotoIds(nextState));
    const previouslyReferenced = new Set(allPhotoIds(previousState));
    const cutoff = Date.now() - ORPHAN_GRACE_MS;
    for (const file of listPhotoFiles()) {
      if (keep.has(file.id)) continue;
      if (!previouslyReferenced.has(file.id) && file.mtimeMs >= cutoff) continue;
      try {
        fs.unlinkSync(resolvedInside(photosDir(), file.path));
      } catch (_) {}
    }
  }

  function packCalthZip(state, photos) {
    const files = [{ name: "state.json", data: Buffer.from(JSON.stringify(state, null, 2) + "\n", "utf8") }];
    for (const photo of photos) {
      files.push({ name: "photos/" + photo.id + "." + photo.ext, data: photo.data });
    }
    return packZip(files);
  }

  function parseCalthZip(buf) {
    const unpacked = unpackZip(buf);
    if (!unpacked.ok) return unpacked;
    const names = Object.keys(unpacked.files);
    if (!unpacked.files["state.json"]) return { ok: false, error: "The backup has no state.json." };
    const photos = [];
    const found = new Map();
    for (const name of names) {
      if (name === "state.json") continue;
      const match = ZIP_PHOTO_PATH.exec(name);
      if (!match) return { ok: false, error: 'Unexpected file "' + name + '".' };
      if (found.has(match[1])) return { ok: false, error: "Photo " + match[1] + " is stored twice." };
      const data = unpacked.files[name];
      if (data.length > photoMaxBytes()) return { ok: false, error: "A photograph in the backup is too large." };
      const detected = detectImage(data);
      if (!detected) return { ok: false, error: "A photograph in the backup is not a JPEG, PNG, or WebP image." };
      const expectedExt = match[2] === "jpeg" ? "jpg" : match[2];
      if (detected.ext !== expectedExt && !(detected.ext === "jpg" && match[2] === "jpeg")) {
        return { ok: false, error: "A photograph in the backup does not match its file type." };
      }
      found.set(match[1], { id: match[1], mime: detected.mime, ext: detected.ext, data });
      photos.push({ id: match[1], mime: detected.mime, ext: detected.ext, data });
    }
    const imported = importStateText(unpacked.files["state.json"].toString("utf8"));
    if (!imported.ok) return { ok: false, error: imported.errors[0] };
    const expected = new Set(allPhotoIds(imported.state));
    for (const id of expected) {
      if (!found.has(id)) return { ok: false, error: "Photo " + id + " is missing from the backup." };
    }
    for (const id of found.keys()) {
      if (!expected.has(id)) return { ok: false, error: "Photo " + id + " is in the zip but not in the campaign." };
    }
    if (photos.length > photosMaxCount()) return { ok: false, error: "Zip backup has too many photographs." };
    const total = photos.reduce((sum, photo) => sum + photo.data.length, 0);
    if (total > photosTotalMaxBytes()) return { ok: false, error: "Zip backup photographs are too large." };
    return { ok: true, kind: "zip", state: imported.state, photos };
  }

  function parseImportPayload(buf, contentType) {
    const type = String(contentType || "").split(";")[0].trim().toLowerCase();
    const looksZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b;
    if (type === "application/zip" || type === "application/x-zip-compressed" || looksZip) {
      return parseCalthZip(buf);
    }
    if (type && type !== "application/json" && type !== "text/json" && type !== "application/octet-stream") {
      return { ok: false, error: "Import must be a Calth JSON export or a zip backup." };
    }
    const text = buf.toString("utf8");
    const imported = importStateText(text);
    if (!imported.ok) return { ok: false, error: imported.errors[0] };
    return { ok: true, kind: "json", state: imported.state, photos: null };
  }

  function previewSummary(payload) {
    const games = payload.state.games;
    let played = 0;
    let photos = 0;
    for (let id = 1; id <= GAME_COUNT; id += 1) {
      const game = games[String(id)];
      if (resolveWinner(game)) played += 1;
      photos += game.photos.length;
    }
    return {
      kind: payload.kind,
      version: payload.state.version,
      games: GAME_COUNT,
      played,
      photos,
      photo_files: payload.photos ? payload.photos.length : 0,
      missing_photos: payload.kind === "json" ? missingReferencedPhotos(payload.state) : []
    };
  }

  function purgePendingImports(now) {
    for (const [token, row] of pendingImports) {
      if (row.expiresAt <= now) pendingImports.delete(token);
    }
    while (pendingImports.size > 8) {
      const oldest = pendingImports.keys().next().value;
      pendingImports.delete(oldest);
    }
  }

  function rememberImport(accountId, payload) {
    const now = Date.now();
    purgePendingImports(now);
    for (const [token, row] of pendingImports) {
      if (row.accountId === accountId) pendingImports.delete(token);
    }
    const token = crypto.randomBytes(24).toString("hex");
    const expiresAt = now + IMPORT_TOKEN_MS;
    pendingImports.set(token, { accountId, payload, expiresAt });
    return { import_token: token, expires_at: new Date(expiresAt).toISOString() };
  }

  function takeImport(accountId, token) {
    purgePendingImports(Date.now());
    if (!token || typeof token !== "string") return null;
    const row = pendingImports.get(token);
    if (!row || row.accountId !== accountId) return null;
    pendingImports.delete(token);
    return row.payload;
  }

  function removePath(target) {
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch (_) {}
  }

  const IMPORT_STAGING_DIR = /^photos-import-[0-9a-f]+$/;
  const PREVIOUS_PHOTOS_DIR = /^photos\.prev-([0-9a-f]+)$/;

  function isRealDirectory(target) {
    try {
      return fs.lstatSync(target).isDirectory();
    } catch (_) {
      return false;
    }
  }

  // Remove folders left by crashed zip imports. Never drop the only photo copy.
  // https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-storage.md
  function cleanupInterruptedImports() {
    const root = calthRoot();
    let names;
    try {
      names = fs.readdirSync(root);
    } catch (_) {
      return;
    }
    const live = photosDir();
    const previous = [];
    for (const name of names) {
      const target = path.join(root, name);
      if (!isRealDirectory(target)) continue;
      if (IMPORT_STAGING_DIR.test(name)) {
        removePath(target);
        continue;
      }
      const match = PREVIOUS_PHOTOS_DIR.exec(name);
      if (match) previous.push({ target, token: match[1], mtimeMs: fs.statSync(target).mtimeMs });
    }
    if (!previous.length) return;
    if (!fs.existsSync(live)) {
      const staged = previous.filter((row) => fs.existsSync(statePath() + ".import-" + row.token));
      const candidates = staged.length ? staged : previous;
      candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      try {
        fs.renameSync(candidates[0].target, live);
        previous.splice(previous.indexOf(candidates[0]), 1);
      } catch (_) {
        return;
      }
    }
    if (!isRealDirectory(live)) return;
    for (const row of previous) removePath(row.target);
  }

  // Stage photos and state, then swap. Roll back if a step fails.
  // https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-storage.md
  function applyZipImport(payload) {
    ensureCalthDirs();
    const dir = photosDir();
    const liveState = statePath();
    const token = crypto.randomBytes(4).toString("hex");
    const staging = path.join(calthRoot(), "photos-import-" + token);
    const stagedState = liveState + ".import-" + token;
    const previousPhotos = dir + ".prev-" + token;
    const previousState = liveState + ".prev-" + token;
    let movedPhotos = false;
    let swappedPhotos = false;
    let movedState = false;
    let swappedState = false;
    try {
      fs.mkdirSync(staging, { recursive: true });
      for (const photo of payload.photos || []) {
        if (!PHOTO_ID.test(photo.id)) throw httpError(400, "A photograph has a bad id.");
        fs.writeFileSync(path.join(staging, photo.id + "." + photo.ext), photo.data);
      }
      atomicWrite(stagedState, JSON.stringify(payload.state, null, 2) + "\n");
      if (fs.existsSync(dir)) {
        fs.renameSync(dir, previousPhotos);
        movedPhotos = true;
      }
      fs.renameSync(staging, dir);
      swappedPhotos = true;
      if (fs.existsSync(liveState)) {
        fs.renameSync(liveState, previousState);
        movedState = true;
      }
      fs.renameSync(stagedState, liveState);
      swappedState = true;
      if (movedPhotos) removePath(previousPhotos);
      if (movedState) removePath(previousState);
    } catch (err) {
      try {
        if (swappedState && fs.existsSync(liveState)) fs.unlinkSync(liveState);
        if (movedState && fs.existsSync(previousState)) fs.renameSync(previousState, liveState);
        if (swappedPhotos && fs.existsSync(dir)) removePath(dir);
        if (movedPhotos && fs.existsSync(previousPhotos)) fs.renameSync(previousPhotos, dir);
      } catch (_) {}
      removePath(staging);
      try {
        if (fs.existsSync(stagedState)) fs.unlinkSync(stagedState);
      } catch (_) {}
      throw err;
    }
  }

  function applyImport(payload) {
    if (payload.kind === "zip") applyZipImport(payload);
    else {
      const previous = readPreviousStateForCleanup();
      writeState(payload.state);
      cleanupOrphanPhotos(payload.state, previous);
    }
    return { ok: true, preview: previewSummary(payload) };
  }

  function queryPreview(req) {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      return url.searchParams.get("preview") === "1" || url.searchParams.get("dry_run") === "1";
    } catch (_) {
      return false;
    }
  }

  async function handleState(req, res, method) {
    if (method === "GET") {
      return send(res, 200, readStoredState().state);
    }
    if (method === "PUT") {
      const raw = await readRawBody(req, Math.max(importMaxBytes(), 1024 * 1024), "Calth state is too large");
      let body;
      try {
        body = raw.length ? JSON.parse(raw.toString("utf8")) : null;
      } catch (_) {
        return send(res, 400, { error: "Invalid JSON body" });
      }
      const checked = importStateObject(body);
      if (!checked.ok) return send(res, 400, { error: checked.errors[0] });
      const previous = readPreviousStateForCleanup();
      const missing = newMissingReferencedPhotos(checked.state, previous);
      if (missing.length) {
        return send(res, 409, {
          error: "Campaign state references photograph files that are not on the server.",
          missing_photos: missing
        });
      }
      writeState(checked.state);
      cleanupOrphanPhotos(checked.state, previous);
      return send(res, 200, checked.state);
    }
    return send(res, 405, { error: "Method not allowed" });
  }

  async function handlePhotos(req, res, parts, method) {
    if (parts.length === 2 && method === "POST") {
      const raw = await readRawBody(req, photoMaxBytes() + 64 * 1024, "Photograph is too large.");
      const type = String(req.headers["content-type"] || "");
      let buf = raw;
      let mime = type;
      if (/^multipart\/form-data/i.test(type)) {
        const parsed = parseMultipart(raw, type);
        if (!parsed.ok) return send(res, 400, { error: parsed.error });
        buf = parsed.body;
        mime = parsed.mime;
      }
      const saved = savePhotoBuffer(buf, mime);
      return send(res, 201, saved);
    }
    if (parts.length === 3) {
      const id = parts[2];
      if (!PHOTO_ID.test(id)) return send(res, 400, { error: "Photograph id is not valid." });
      if (method === "GET") {
        const file = findPhoto(id);
        if (!file) return send(res, 404, { error: "Photograph not found" });
        const resolved = resolvedInside(photosDir(), file.path);
        const data = fs.readFileSync(resolved);
        const detected = detectImage(data);
        if (!detected) return send(res, 404, { error: "Photograph not found" });
        return sendBytes(req, res, 200, data, {
          "Content-Type": detected.mime,
          "Cache-Control": "private, no-store",
          "Content-Length": String(data.length)
        });
      }
      if (method === "DELETE") {
        let stored;
        try {
          stored = readStoredState();
        } catch (_) {
          return send(res, 500, { error: "Calth state could not be read" });
        }
        const referenced = allPhotoIds(stored.state).includes(id);
        const file = findPhoto(id);
        if (referenced && !file) {
          writeState(dropPhotoReference(stored.state, id));
          return send(res, 200, { ok: true, deleted: id, cleared_reference: true });
        }
        if (referenced) {
          return send(res, 409, { error: "Remove this photograph from the campaign before deleting the file." });
        }
        if (!deletePhotoFile(id)) return send(res, 404, { error: "Photograph not found" });
        return send(res, 200, { ok: true, deleted: id });
      }
      return send(res, 405, { error: "Method not allowed" });
    }
    return send(res, 404, { error: "Not found" });
  }

  function handleExport(req, res) {
    const stored = readStoredState();
    const collected = collectReferencedPhotos(stored.state);
    if (collected.missing.length) {
      return send(res, 409, {
        error: "Calth export is missing photograph files.",
        missing_photos: collected.missing
      });
    }
    const photos = collected.photos;
    const day = new Date().toISOString().slice(0, 10);
    if (!allPhotoIds(stored.state).length) {
      return send(res, 200, stored.state, {
        "Content-Disposition": 'attachment; filename="calth-campaign-' + day + '.json"'
      });
    }
    const zip = packCalthZip(stored.state, photos);
    return sendBytes(req, res, 200, zip, {
      "Content-Type": "application/zip",
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="calth-campaign-' + day + '.zip"',
      "Content-Length": String(zip.length)
    });
  }

  async function handleImport(req, res) {
    const auth = getSession(req);
    const raw = await readRawBody(req, importMaxBytes(), "Calth import is too large");
    const type = String(req.headers["content-type"] || "");
    if (/application\/json/i.test(type) || (!type && raw[0] === 0x7b)) {
      let body = null;
      try {
        body = raw.length ? JSON.parse(raw.toString("utf8")) : null;
      } catch (_) {
        return send(res, 400, { error: "Invalid JSON body" });
      }
      if (body && typeof body === "object" && !Array.isArray(body) && (body.confirm != null || body.import_token != null)) {
        if (body.confirm !== "IMPORT") {
          return send(res, 400, { error: 'Send { "confirm": "IMPORT", "import_token": "..." } to import the Calth campaign' });
        }
        const payload = takeImport(auth.account.account_id, body.import_token);
        if (!payload) return send(res, 400, { error: "Upload the Calth backup again. That preview is no longer available." });
        const result = applyImport(payload);
        return send(res, 200, result);
      }
    }
    const parsed = parseImportPayload(raw, type);
    if (!parsed.ok) return send(res, 400, { error: parsed.error });
    if (!queryPreview(req)) {
      return send(res, 400, { error: "Preview the Calth import first with ?preview=1, then confirm the write." });
    }
    const pending = rememberImport(auth.account.account_id, parsed);
    return send(res, 200, {
      ok: true,
      import_token: pending.import_token,
      expires_at: pending.expires_at,
      preview: previewSummary(parsed)
    });
  }

  async function handle(req, res, parts, method) {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    // HEAD is answered like GET; Node omits the body.
    if (method === "HEAD") method = "GET";
    if (parts.length === 2 && parts[1] === "state") return handleState(req, res, method);
    if (parts[1] === "photos") return handlePhotos(req, res, parts, method);
    if (parts.length === 2 && parts[1] === "export" && method === "GET") return handleExport(req, res);
    if (parts.length === 2 && parts[1] === "import" && method === "POST") return handleImport(req, res);
    if (parts.length === 2 && (parts[1] === "export" || parts[1] === "import")) {
      return send(res, 405, { error: "Method not allowed" });
    }
    return send(res, 404, { error: "Not found" });
  }

  function snapshotForAdminBackup() {
    const stored = readStoredState();
    const collected = collectReferencedPhotos(stored.state);
    return { state: stored.state, photos: collected.photos, empty: stored.empty && collected.photos.length === 0 };
  }

  // Combined backup. Damaged Calth files are included raw or marked, never fatal.
  // https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-storage.md
  function packAdminArchive(sunsetBackup) {
    const files = [
      { name: "sunset-heresy-backup.json", data: Buffer.from(JSON.stringify(sunsetBackup, null, 2) + "\n", "utf8") }
    ];
    const fp = statePath();
    let parsed = null;
    if (!fs.existsSync(fp)) {
      files.push({
        name: "calth/state.json",
        data: Buffer.from(JSON.stringify(emptyState(), null, 2) + "\n", "utf8")
      });
      parsed = { ok: true, state: emptyState() };
    } else {
      const raw = fs.readFileSync(fp);
      files.push({ name: "calth/state.json", data: raw });
      try {
        parsed = importStateObject(JSON.parse(raw.toString("utf8")));
      } catch (_) {
        parsed = { ok: false };
      }
      if (!parsed.ok) {
        files.push({
          name: "calth/STATE_UNREADABLE.txt",
          data: Buffer.from("Calth state.json could not be read as a valid campaign file.\n", "utf8")
        });
        for (const file of listPhotoFiles()) {
          const photo = readPhotoRecord(file);
          if (photo) files.push({ name: "calth/photos/" + photo.id + "." + photo.ext, data: photo.data });
        }
        return packZip(files);
      }
    }
    const collected = collectReferencedPhotos(parsed.state);
    for (const photo of collected.photos) {
      files.push({ name: "calth/photos/" + photo.id + "." + photo.ext, data: photo.data });
    }
    if (collected.missing.length) {
      files.push({
        name: "calth/MISSING_PHOTOS.txt",
        data: Buffer.from(collected.missing.join("\n") + "\n", "utf8")
      });
    }
    return packZip(files);
  }

  cleanupInterruptedImports();

  return {
    handle,
    emptyState,
    packAdminArchive,
    snapshotForAdminBackup,
    unpackZip,
    packZip
  };
}

module.exports = {
  createCalthApi,
  emptyState,
  packZip,
  unpackZip
};
