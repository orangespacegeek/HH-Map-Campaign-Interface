/**
 * Pure campaign rules for the Battle of Calth tracker.
 * Approach notes: https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-frontend.md
 * No DOM and no storage. STATE_VERSION is 5. Older files are migrated
 * inside importState before validation. A later shape should bump the
 * version and migrate older files forward there, rather than guessing.
 */

import { SIDES, gameById } from "../data/campaign.js";
import { appendPhoto, movePhoto, parsePhotoList, removePhoto, updatePhoto } from "./photos.js";

export const STATE_VERSION = 5;
export const GAME_COUNT = 8;
export const MAX_NOTES = 4000;
export const MAX_NAME = 80;
export const MAX_IMPORT_CHARS = 500_000;

export const FATE_TEXT = {
  pyrrhic: "Historical Pyrrhic loyalist victory.",
  contested: "Calth contested.",
  crushed: "Alternate history: Ventanus's survivors are crushed underground.",
};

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
  "korPhaeronWounded",
];

export function sideName(side) {
  return SIDES[side]?.name ?? side;
}

export function emptyGame() {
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
    korPhaeronWounded: false,
  };
}

export function defaultSettings() {
  return { showPlayerNames: false, names: { um: "", wb: "" } };
}

export function emptyState() {
  const games = {};
  for (let id = 1; id <= GAME_COUNT; id += 1) games[String(id)] = emptyGame();
  return { version: STATE_VERSION, games, settings: defaultSettings() };
}

export function isNeverSlain(name) {
  if (typeof name !== "string") return false;
  const words = name.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const has = (word) => words.includes(word);
  if (has("guilliman") || has("ventanus") || has("erebus")) return true;
  return has("kor") && has("phaeron");
}

export function isAllowedListUrl(value) {
  if (value === "") return true;
  if (typeof value !== "string") return false;
  if (value !== value.trim() || /\s/.test(value)) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (!url.hostname) return false;
  return true;
}

export function normalizeListUrl(value) {
  if (typeof value !== "string") {
    return { ok: false, error: "Army list links must be empty or an http(s) URL." };
  }
  const url = value.trim();
  if (!isAllowedListUrl(url)) {
    return {
      ok: false,
      error: "Army list links must be empty or an http(s) URL. Other links, including javascript:, are rejected.",
    };
  }
  return { ok: true, url };
}

/** Props for a list link. Null when there is nothing safe to open. */
export function externalLinkProps(url) {
  if (typeof url !== "string" || url === "" || !isAllowedListUrl(url)) return null;
  return { href: url, target: "_blank", rel: "noopener noreferrer" };
}

export function parseVictoryPoints(raw) {
  if (raw == null || raw === "") return { ok: true, value: null };
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) return { ok: false, error: "Victory points must be a whole number from 0 to 999, or blank." };
  const value = Number(text);
  if (!Number.isInteger(value) || value > 999) {
    return { ok: false, error: "Victory points must be a whole number from 0 to 999, or blank." };
  }
  return { ok: true, value };
}

export function derivedWinner(game) {
  if (!game || !Number.isInteger(game.vpUm) || !Number.isInteger(game.vpWb)) return null;
  if (game.vpUm > game.vpWb) return "um";
  if (game.vpWb > game.vpUm) return "wb";
  return "draw";
}

export function resolveWinner(game) {
  if (!game) return null;
  if (game.winnerOverride === "um" || game.winnerOverride === "wb" || game.winnerOverride === "draw") {
    return game.winnerOverride;
  }
  return derivedWinner(game);
}

export function momentumForGame(game) {
  const winner = resolveWinner(game);
  if (!winner) return null;
  return {
    winner,
    um: (winner === "um" ? 2 : winner === "draw" ? 1 : 0) + (game.objectiveUm ? 1 : 0),
    wb: (winner === "wb" ? 2 : winner === "draw" ? 1 : 0) + (game.objectiveWb ? 1 : 0),
  };
}

export function ledger(state) {
  let um = 0;
  let wb = 0;
  const rows = [];
  for (let id = 1; id <= GAME_COUNT; id += 1) {
    const gained = momentumForGame(state.games[String(id)]);
    if (gained) {
      um += gained.um;
      wb += gained.wb;
    }
    rows.push({ game: id, gained, totalUm: um, totalWb: wb });
  }
  return rows;
}

export function momentumBefore(state, gameNumber) {
  if (gameNumber <= 1) return { um: 0, wb: 0 };
  const prev = ledger(state)[gameNumber - 2];
  return { um: prev.totalUm, wb: prev.totalWb };
}

/** The mission's printed points. Earlier results never change this, for either side. */
export function missionPoints(state, gameNumber, side) {
  void state;
  void side;
  const game = gameById(gameNumber);
  return game ? game.points : null;
}

/** Carried bonus points. Always zero: nothing from an earlier game adds points. */
export function carriedBonusPoints() {
  return 0;
}

export function primeEntitlement(state, gameNumber) {
  if (!Number.isInteger(gameNumber) || gameNumber <= 1 || gameNumber > GAME_COUNT) {
    return { side: null, kind: gameNumber === 1 ? "first" : "none" };
  }
  const winner = resolveWinner(state.games[String(gameNumber - 1)]);
  if (winner === "um" || winner === "wb") return { side: winner, kind: "winner" };
  if (winner === "draw") return { side: null, kind: "draw" };
  return { side: null, kind: "pending" };
}

export function nextPrime(state, gameNumber) {
  if (gameNumber >= GAME_COUNT) return { kind: "last", side: null };
  const winner = resolveWinner(state.games[String(gameNumber)]);
  if (winner === "um" || winner === "wb") return { kind: "winner", side: winner };
  if (winner === "draw") return { kind: "draw", side: null };
  return { kind: "pending", side: null };
}

/**
 * Game 5 (the Grid) changes how many Ritual Foci the Word Bearers start
 * with in Game 6. It does not change either side's points.
 */
export function gridRitualFocus(state) {
  const winner = resolveWinner(state.games["5"]);
  const rule =
    "The Grid changes Game 6's ritual: an Ultramarines win means the Word Bearers start with one fewer Ritual Focus, and a Word Bearers win means they have one extra. A draw leaves the foci as printed. That change is not a points bonus.";
  if (winner === "um") {
    return {
      winner,
      change: -1,
      rule,
      text: "Ultramarines won Game 5, so the Word Bearers start Game 6 with one fewer Ritual Focus.",
    };
  }
  if (winner === "wb") {
    return {
      winner,
      change: 1,
      rule,
      text: "Word Bearers won Game 5, so they start Game 6 with one extra Ritual Focus.",
    };
  }
  if (winner === "draw") {
    return {
      winner,
      change: 0,
      rule,
      text: "Game 5 was a draw, so Game 6 starts with the Ritual Foci printed in the mission.",
    };
  }
  return {
    winner: null,
    change: 0,
    rule,
    text: "Game 5 has no result yet, so Game 6 starts with the Ritual Foci printed in the mission.",
  };
}

export function casualtyOutcome(name, roll) {
  if (typeof name !== "string" || !name.trim()) return { ok: false, error: "Enter a character name." };
  if (!Number.isInteger(roll) || roll < 1 || roll > 6) return { ok: false, error: "Enter a D6 from 1 to 6." };
  const spared = isNeverSlain(name);
  if (roll === 1 && spared) {
    return {
      ok: true,
      result: "wounded",
      slainPrevented: true,
      summary: "Wounded. Guilliman, Ventanus, Kor Phaeron and Erebus are never slain; a roll of 1 wounds them instead. Story only: they may still be Warlord, and the wound carries no penalty into the next game.",
    };
  }
  if (roll === 1) {
    return {
      ok: true,
      result: "slain",
      slainPrevented: false,
      summary: "Slain. Replace them with a successor stand-in. Story only.",
    };
  }
  if (roll <= 3) {
    return {
      ok: true,
      result: "wounded",
      slainPrevented: false,
      summary: "Wounded. Story only: they may still be Warlord, and the wound carries no penalty into the next game.",
    };
  }
  return { ok: true, result: "recovered", slainPrevented: false, summary: "Recovered." };
}

function outcomeForStored(character) {
  const outcome = casualtyOutcome(character.name, character.roll);
  if (!outcome.ok) return null;
  return outcome;
}

export function characterStatuses(state) {
  const byKey = new Map();
  for (let id = 1; id <= GAME_COUNT; id += 1) {
    for (const character of state.games[String(id)].characters) {
      const outcome = outcomeForStored(character);
      if (!outcome) continue;
      const key = character.name.trim().toLowerCase();
      if (!byKey.has(key)) {
        byKey.set(key, { name: character.name.trim(), side: character.side, events: [] });
      }
      const entry = byKey.get(key);
      entry.name = character.name.trim();
      entry.side = character.side;
      entry.events.push({ game: id, roll: character.roll, ...outcome });
    }
  }

  const statuses = [];
  for (const entry of byKey.values()) {
    statuses.push({ ...entry, current: statusFromEvents(entry.events) });
  }

  if (state.games["4"].korPhaeronWounded) {
    const existing = statuses.find((status) => isNeverSlain(status.name) && /\bkor\b/i.test(status.name) && /\bphaeron\b/i.test(status.name));
    const campaign = {
      status: "wounded",
      campaign: true,
      detail: "Wounded for the rest of the campaign after Game 4. Cannot be Warlord.",
    };
    if (!existing) {
      statuses.push({ name: "Kor Phaeron", side: "wb", events: [], current: campaign });
    } else if (existing.current.status !== "slain") {
      existing.current = campaign;
    }
  }
  return statuses;
}

function statusFromEvents(events) {
  const slain = events.find((event) => event.result === "slain");
  if (slain) {
    return {
      status: "slain",
      campaign: false,
      detail: `Slain in Game ${slain.game}. A successor stand-in replaces them. Story only.`,
    };
  }
  const last = events[events.length - 1];
  if (last?.result === "wounded") {
    return {
      status: "wounded",
      campaign: false,
      detail: `Wounded in Game ${last.game}. Story only: they may still be Warlord, and the wound carries no penalty into the next game.`,
    };
  }
  if (last?.result === "recovered") {
    return {
      status: "active",
      campaign: false,
      detail: `Recovered after Game ${last.game}.`,
    };
  }
  return { status: "active", campaign: false, detail: "No lasting effect." };
}

/** Kor Phaeron cannot be Warlord after the Game 4 campaign wound. Other wounds do not restrict anyone. */
export function warlordRestrictions(state, gameNumber) {
  if (!Number.isInteger(gameNumber) || gameNumber <= 4 || gameNumber > GAME_COUNT) return [];
  if (!state.games["4"].korPhaeronWounded) return [];
  const named = characterStatuses(state).find((status) => /\bkor\b/i.test(status.name) && /\bphaeron\b/i.test(status.name));
  return [{
    name: named?.name ?? "Kor Phaeron",
    reason: "Wounded for the rest of the campaign after Game 4.",
  }];
}

export function fateReading(um, wb, game8Resolved) {
  const gap = um - wb;
  let outcome = "contested";
  if (gap >= 3) outcome = "pyrrhic";
  else if (gap <= -3) outcome = "crushed";
  return {
    outcome,
    gap,
    um,
    wb,
    provisional: !game8Resolved,
    text: FATE_TEXT[outcome],
  };
}

export function fateFromState(state) {
  const totals = ledger(state)[GAME_COUNT - 1];
  const game8Resolved = resolveWinner(state.games["8"]) != null;
  return fateReading(totals.totalUm, totals.totalWb, game8Resolved);
}

function fail(state, error) {
  return { ok: false, error, state, warnings: [] };
}

function gameRecord(state, gameNumber) {
  if (!Number.isInteger(gameNumber) || gameNumber < 1 || gameNumber > GAME_COUNT) return null;
  return state.games[String(gameNumber)];
}

function applyConsistency(state, warnings) {
  for (let id = 1; id <= GAME_COUNT; id += 1) {
    const game = state.games[String(id)];
    const entitled = primeEntitlement(state, id);
    const picked = Boolean(game.primeUnit || game.primeNote || game.primeFor);
    if (picked && game.primeFor !== entitled.side) {
      game.primeUnit = "";
      game.primeNote = "";
      game.primeFor = null;
      warnings.push(
        entitled.kind === "draw"
          ? `The Prime advantage pick on Game ${id} was cleared because the previous battle was a draw.`
          : `The Prime advantage pick on Game ${id} was cleared because the previous winner changed.`,
      );
    }
    if (id !== 4) game.korPhaeronWounded = false;
  }
  return state;
}

function finalize(original, draft, warnings) {
  applyConsistency(draft, warnings);
  const checked = validateState(draft);
  if (!checked.ok) return fail(original, checked.errors[0]);
  return { ok: true, error: null, state: checked.state, warnings };
}

export function setScore(state, gameNumber, patch) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  const draft = structuredClone(state);
  const game = draft.games[String(gameNumber)];
  if (Object.hasOwn(patch, "vpUm")) {
    if (patch.vpUm != null && (!Number.isInteger(patch.vpUm) || patch.vpUm < 0 || patch.vpUm > 999)) {
      return fail(state, "Victory points must be a whole number from 0 to 999, or blank.");
    }
    game.vpUm = patch.vpUm ?? null;
  }
  if (Object.hasOwn(patch, "vpWb")) {
    if (patch.vpWb != null && (!Number.isInteger(patch.vpWb) || patch.vpWb < 0 || patch.vpWb > 999)) {
      return fail(state, "Victory points must be a whole number from 0 to 999, or blank.");
    }
    game.vpWb = patch.vpWb ?? null;
  }
  if (Object.hasOwn(patch, "winnerOverride")) {
    const override = patch.winnerOverride;
    if (override != null && override !== "um" && override !== "wb" && override !== "draw") {
      return fail(state, "The result override must be Ultramarines, Word Bearers, draw, or automatic.");
    }
    game.winnerOverride = override ?? null;
  }
  if (Object.hasOwn(patch, "objectiveUm")) game.objectiveUm = Boolean(patch.objectiveUm);
  if (Object.hasOwn(patch, "objectiveWb")) game.objectiveWb = Boolean(patch.objectiveWb);
  if (Object.hasOwn(patch, "notes")) {
    const notes = cleanProse(patch.notes, "Notes");
    if (notes.error) return fail(state, notes.error);
    game.notes = notes.text;
  }
  if (Object.hasOwn(patch, "highlights")) {
    const highlights = cleanProse(patch.highlights, "Narrative highlights");
    if (highlights.error) return fail(state, highlights.error);
    game.highlights = highlights.text;
  }
  return finalize(state, draft, []);
}

export function setAlbum(state, gameNumber, value) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  const parsed = normalizeListUrl(value);
  if (!parsed.ok) return fail(state, parsed.error);
  const draft = structuredClone(state);
  draft.games[String(gameNumber)].album = parsed.url;
  return finalize(state, draft, []);
}

export function addPhoto(state, gameNumber, photo) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  const draft = structuredClone(state);
  const next = appendPhoto(draft.games[String(gameNumber)].photos, photo);
  if (next.error) return fail(state, next.error);
  draft.games[String(gameNumber)].photos = next.photos;
  return finalize(state, draft, []);
}

export function setPhoto(state, gameNumber, id, patch) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  const draft = structuredClone(state);
  const next = updatePhoto(draft.games[String(gameNumber)].photos, id, patch);
  if (next.error) return fail(state, next.error);
  draft.games[String(gameNumber)].photos = next.photos;
  return finalize(state, draft, []);
}

export function deletePhoto(state, gameNumber, id) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  const draft = structuredClone(state);
  const next = removePhoto(draft.games[String(gameNumber)].photos, id);
  if (next.error) return fail(state, next.error);
  draft.games[String(gameNumber)].photos = next.photos;
  return finalize(state, draft, []);
}

export function reorderPhoto(state, gameNumber, id, direction) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  const draft = structuredClone(state);
  const next = movePhoto(draft.games[String(gameNumber)].photos, id, direction);
  if (next.error) return fail(state, next.error);
  draft.games[String(gameNumber)].photos = next.photos;
  return finalize(state, draft, []);
}

export function setReportSettings(state, patch) {
  const draft = structuredClone(state);
  if (!draft.settings) draft.settings = defaultSettings();
  if (Object.hasOwn(patch, "showPlayerNames")) draft.settings.showPlayerNames = Boolean(patch.showPlayerNames);
  if (Object.hasOwn(patch, "nameUm")) {
    const name = cleanOptionalName(patch.nameUm, "Ultramarines player name");
    if (name.error) return fail(state, name.error);
    draft.settings.names.um = name.name;
  }
  if (Object.hasOwn(patch, "nameWb")) {
    const name = cleanOptionalName(patch.nameWb, "Word Bearers player name");
    if (name.error) return fail(state, name.error);
    draft.settings.names.wb = name.name;
  }
  return finalize(state, draft, []);
}

function cleanProse(value, label) {
  if (typeof value !== "string") return { error: `${label} must be text.` };
  const text = value.trim();
  if (text.length > MAX_NOTES) return { error: `${label} are limited to 4,000 characters.` };
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) return { error: `${label} contain invalid characters.` };
  return { text };
}

function cleanOptionalName(value, label) {
  if (typeof value !== "string") return { error: `${label} must be text.` };
  const name = value.trim();
  if (name.length > MAX_NAME) return { error: `${label} must be ${MAX_NAME} characters or fewer.` };
  if (/[\u0000-\u001F]/.test(name)) return { error: `${label} contains invalid characters.` };
  return { name };
}

export function setArmyList(state, gameNumber, side, value) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  if (side !== "um" && side !== "wb") return fail(state, "Choose Ultramarines or Word Bearers.");
  const parsed = normalizeListUrl(value);
  if (!parsed.ok) return fail(state, parsed.error);
  const draft = structuredClone(state);
  draft.games[String(gameNumber)].lists[side] = parsed.url;
  return finalize(state, draft, []);
}

export function setPrimeAdvantage(state, gameNumber, patch) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  if (gameNumber === 1) return fail(state, "Game 1 has no previous battle, so nobody picks a Prime advantage unit.");
  const current = state.games[String(gameNumber)];
  const unit = Object.hasOwn(patch, "unit") ? patch.unit : current.primeUnit;
  const note = Object.hasOwn(patch, "note") ? patch.note : current.primeNote;
  const cleanedUnit = cleanOptionalName(typeof unit === "string" ? unit : "", "Prime advantage unit");
  if (cleanedUnit.error) return fail(state, cleanedUnit.error);
  const cleanedNote = cleanProse(typeof note === "string" ? note : "", "Prime advantage note");
  if (cleanedNote.error) return fail(state, cleanedNote.error);
  const entitled = primeEntitlement(state, gameNumber);
  if ((cleanedUnit.name || cleanedNote.text) && !entitled.side) {
    if (entitled.kind === "draw") return fail(state, "A draw gives neither side a Prime advantage pick. The loser takes no penalty either.");
    return fail(state, "Nobody picks a Prime advantage unit until the previous game has a winner.");
  }
  const draft = structuredClone(state);
  const game = draft.games[String(gameNumber)];
  game.primeUnit = cleanedUnit.name;
  game.primeNote = cleanedNote.text;
  game.primeFor = cleanedUnit.name || cleanedNote.text ? entitled.side : null;
  return finalize(state, draft, []);
}

export function setKorPhaeronWounded(state, wounded) {
  const draft = structuredClone(state);
  draft.games["4"].korPhaeronWounded = Boolean(wounded);
  return finalize(state, draft, []);
}

let idSeq = 0;
export function makeId(prefix) {
  idSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSeq.toString(36)}`;
}

export function addCharacter(state, gameNumber, { name, side, roll }) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  if (side !== "um" && side !== "wb") return fail(state, "Choose Ultramarines or Word Bearers.");
  const outcome = casualtyOutcome(name, roll);
  if (!outcome.ok) return fail(state, outcome.error);
  const cleaned = cleanName(name, "Character name");
  if (cleaned.error) return fail(state, cleaned.error);
  const draft = structuredClone(state);
  const list = draft.games[String(gameNumber)].characters;
  if (list.length >= 20) return fail(state, "This game already has 20 character rolls.");
  list.push({ id: makeId("c"), name: cleaned.name, side, roll });
  const result = finalize(state, draft, []);
  if (result.ok) result.outcome = outcome;
  return result;
}

export function removeCharacter(state, gameNumber, characterId) {
  if (!gameRecord(state, gameNumber)) return fail(state, "Unknown game.");
  const draft = structuredClone(state);
  const list = draft.games[String(gameNumber)].characters;
  const next = list.filter((item) => item.id !== characterId);
  if (next.length === list.length) return fail(state, "That character roll is not on this game.");
  draft.games[String(gameNumber)].characters = next;
  return finalize(state, draft, []);
}

function cleanName(value, label) {
  if (typeof value !== "string") return { error: `${label} must be text.` };
  const name = value.trim();
  if (!name) return { error: `${label} is required.` };
  if (name.length > MAX_NAME) return { error: `${label} must be ${MAX_NAME} characters or fewer.` };
  if (/[\u0000-\u001F]/.test(name)) return { error: `${label} contains invalid characters.` };
  return { name };
}

function invalid(errors, message) {
  errors.push(message);
}

export function validateState(input) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["Campaign file must be a JSON object."] };
  }
  const topKeys = Object.keys(input);
  for (const key of topKeys) {
    if (key !== "version" && key !== "games" && key !== "settings") invalid(errors, `Unknown field "${key}".`);
  }
  if (input.version !== STATE_VERSION) {
    invalid(errors, `Unsupported campaign file version (${String(input.version)}). This app reads version ${STATE_VERSION}.`);
  }
  if (!input.games || typeof input.games !== "object" || Array.isArray(input.games)) {
    invalid(errors, "Campaign file is missing its eight games.");
    return { ok: false, errors: errors.slice(0, 20) };
  }
  const keys = Object.keys(input.games);
  for (let id = 1; id <= GAME_COUNT; id += 1) {
    if (!Object.hasOwn(input.games, String(id))) invalid(errors, `Game ${id} is missing.`);
  }
  for (const key of keys) {
    if (!/^([1-8])$/.test(key)) invalid(errors, `Unknown game "${key}".`);
  }

  const state = emptyState();
  for (let id = 1; id <= GAME_COUNT; id += 1) {
    const src = input.games[String(id)];
    if (!src || typeof src !== "object" || Array.isArray(src)) {
      invalid(errors, `Game ${id} must be an object.`);
      continue;
    }
    for (const key of Object.keys(src)) {
      if (!GAME_FIELDS.includes(key)) invalid(errors, `Game ${id} has an unknown field "${key}".`);
    }
    const game = state.games[String(id)];
    copyScore(src, game, id, errors);
    copyLists(src, game, id, errors);
    copyCharacters(src, game, id, errors);
    copyFlags(src, game, id, errors);
  }

  copySettings(input, state, errors);

  if (errors.length) return { ok: false, errors: errors.slice(0, 20) };

  for (let id = 1; id <= GAME_COUNT; id += 1) {
    const game = state.games[String(id)];
    const entitled = primeEntitlement(state, id);
    const picked = Boolean(game.primeUnit || game.primeNote || game.primeFor);
    if (id === 1 && picked) invalid(errors, "Game 1 cannot record a Prime advantage pick.");
    if (picked && game.primeFor !== entitled.side) {
      invalid(errors, `Game ${id}'s Prime advantage pick does not match the previous game's winner.`);
    }
  }
  if (errors.length) return { ok: false, errors: errors.slice(0, 20) };
  return { ok: true, errors: [], state };
}

function copyScore(src, game, id, errors) {
  for (const key of ["vpUm", "vpWb"]) {
    const value = src[key];
    if (value == null) game[key] = null;
    else if (!Number.isInteger(value) || value < 0 || value > 999) invalid(errors, `Game ${id} ${key} must be a whole number from 0 to 999, or null.`);
    else game[key] = value;
  }
  if (src.winnerOverride == null) game.winnerOverride = null;
  else if (src.winnerOverride === "um" || src.winnerOverride === "wb" || src.winnerOverride === "draw") {
    game.winnerOverride = src.winnerOverride;
  } else invalid(errors, `Game ${id} result override is not valid.`);
  if (typeof src.objectiveUm !== "boolean" || typeof src.objectiveWb !== "boolean") {
    invalid(errors, `Game ${id} narrative objectives must be yes or no.`);
  } else {
    game.objectiveUm = src.objectiveUm;
    game.objectiveWb = src.objectiveWb;
  }
  const notes = cleanProse(src.notes ?? "", "Notes");
  if (src.notes == null) game.notes = "";
  else if (notes.error) invalid(errors, `Game ${id}: ${notes.error}`);
  else game.notes = notes.text;
  if (src.highlights == null) game.highlights = "";
  else {
    const highlights = cleanProse(src.highlights, "Narrative highlights");
    if (highlights.error) invalid(errors, `Game ${id}: ${highlights.error}`);
    else game.highlights = highlights.text;
  }
  const photos = parsePhotoList(src.photos);
  if (photos.error) invalid(errors, `Game ${id}: ${photos.error}`);
  else game.photos = photos.photos;
  if (src.album == null || src.album === "") game.album = "";
  else {
    const album = normalizeListUrl(src.album);
    if (!album.ok) invalid(errors, `Game ${id} shared album: ${album.error}`);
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
    if (key !== "showPlayerNames" && key !== "names") invalid(errors, `Unknown setting "${key}".`);
  }
  if (typeof settings.showPlayerNames !== "boolean") invalid(errors, "Show player names must be yes or no.");
  else state.settings.showPlayerNames = settings.showPlayerNames;
  const names = settings.names;
  if (!names || typeof names !== "object" || Array.isArray(names)) {
    invalid(errors, "Player names are missing.");
    return;
  }
  for (const key of Object.keys(names)) {
    if (key !== "um" && key !== "wb") invalid(errors, `Unknown player name "${key}".`);
  }
  for (const side of ["um", "wb"]) {
    if (typeof names[side] !== "string") {
      invalid(errors, `${sideName(side)} player name must be text.`);
      continue;
    }
    const cleaned = cleanOptionalName(names[side], `${sideName(side)} player name`);
    if (cleaned.error) invalid(errors, cleaned.error);
    else state.settings.names[side] = cleaned.name;
  }
}

function copyLists(src, game, id, errors) {
  const lists = src.lists;
  if (!lists || typeof lists !== "object" || Array.isArray(lists)) {
    invalid(errors, `Game ${id} is missing its army list links.`);
    return;
  }
  for (const key of Object.keys(lists)) {
    if (key !== "um" && key !== "wb") invalid(errors, `Game ${id} has an unknown army list "${key}".`);
  }
  if (!Object.hasOwn(lists, "um") || !Object.hasOwn(lists, "wb")) {
    invalid(errors, `Game ${id} needs an Ultramarines list link and a Word Bearers list link. Empty is allowed.`);
  }
  for (const side of ["um", "wb"]) {
    const value = lists[side];
    if (typeof value !== "string") {
      invalid(errors, `Game ${id} ${sideName(side)} list link must be text.`);
      continue;
    }
    const parsed = normalizeListUrl(value);
    if (!parsed.ok) invalid(errors, `Game ${id} ${sideName(side)} list link: ${parsed.error}`);
    else game.lists[side] = parsed.url;
  }
}

function copyCharacters(src, game, id, errors) {
  if (!Array.isArray(src.characters)) {
    invalid(errors, `Game ${id} character rolls must be a list.`);
    return;
  }
  if (src.characters.length > 20) invalid(errors, `Game ${id} has too many character rolls.`);
  const seen = new Set();
  for (const character of src.characters) {
    if (!character || typeof character !== "object") {
      invalid(errors, `Game ${id} has a character roll that is not an object.`);
      continue;
    }
    if (typeof character.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(character.id) || seen.has(character.id)) {
      invalid(errors, `Game ${id} has a character roll with a bad id.`);
      continue;
    }
    seen.add(character.id);
    if (character.side !== "um" && character.side !== "wb") {
      invalid(errors, `Game ${id} has a character roll without a side.`);
      continue;
    }
    const cleaned = cleanName(character.name, "Character name");
    const outcome = casualtyOutcome(cleaned.name ?? "", character.roll);
    if (cleaned.error || !outcome.ok) {
      invalid(errors, `Game ${id} has a character roll with a bad name or D6.`);
      continue;
    }
    game.characters.push({ id: character.id, name: cleaned.name, side: character.side, roll: character.roll });
  }
}

function copyFlags(src, game, id, errors) {
  if (src.primeUnit == null) game.primeUnit = "";
  else {
    const unit = cleanOptionalName(src.primeUnit, "Prime advantage unit");
    if (unit.error) invalid(errors, `Game ${id}: ${unit.error}`);
    else game.primeUnit = unit.name;
  }
  if (src.primeNote == null) game.primeNote = "";
  else {
    const note = cleanProse(src.primeNote, "Prime advantage note");
    if (note.error) invalid(errors, `Game ${id}: ${note.error}`);
    else game.primeNote = note.text;
  }
  if (src.primeFor == null) game.primeFor = null;
  else if (src.primeFor === "um" || src.primeFor === "wb") game.primeFor = src.primeFor;
  else invalid(errors, `Game ${id} Prime advantage side is not valid.`);
  if (typeof src.korPhaeronWounded !== "boolean") invalid(errors, `Game ${id} Kor Phaeron flag must be yes or no.`);
  else game.korPhaeronWounded = src.korPhaeronWounded;
  if (id !== 4 && game.korPhaeronWounded) invalid(errors, "Only Game 4 can mark Kor Phaeron wounded for the campaign.");
}

export function exportState(state) {
  const checked = validateState(state);
  if (!checked.ok) {
    const error = new Error(checked.errors.join(" "));
    error.errors = checked.errors;
    throw error;
  }
  return JSON.stringify(checked.state, null, 2);
}

const RETIRED_FIELDS = [
  "catchUpUm",
  "catchUpWb",
  "prizeSpentIn",
  "arutanOpened",
  "titanCrewSpentIn",
  "depletedUm",
  "depletedWb",
];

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

export function migrateState(data) {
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
    settings: data.version === 1 ? defaultSettings() : (data.settings ?? defaultSettings()),
  };
}

export function importState(json) {
  if (typeof json !== "string") return { ok: false, errors: ["Campaign file must be JSON text."] };
  if (json.length > MAX_IMPORT_CHARS) return { ok: false, errors: ["Campaign file is too large."] };
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, errors: ["Campaign file is not valid JSON."] };
  }
  return validateState(migrateState(data));
}
