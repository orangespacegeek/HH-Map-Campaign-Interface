/**
 * Post-battle report text. No DOM. Highlights are escaped for HTML and
 * mention syntax is neutralised for chat. Player names are omitted unless
 * the campaign setting is on.
 */

import { GAMES, SIDES } from "../data/campaign.js";
import { photographLines } from "./photos.js";
import { gridRitualFocus, ledger, momentumForGame, nextPrime, primeEntitlement, resolveWinner, sideName, warlordRestrictions } from "./rules.js";

export const DISCORD_LIMIT = 2000;

const MENTION = /@(everyone|here)|<@!?\d+>|<@&\d+>|<#\d+>/gi;

export function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Break Discord pings without changing how the words look. */
export function neutraliseMentions(text) {
  return String(text).replace(MENTION, (match) => {
    if (match.startsWith("@")) return `@\u200b${match.slice(1)}`;
    if (match.startsWith("<#")) return `<#\u200b${match.slice(2)}`;
    return `<@\u200b${match.slice(2)}`;
  });
}

export function discordWarning(markdown) {
  if (typeof markdown !== "string") return null;
  if (markdown.length <= DISCORD_LIMIT) return null;
  return `This Markdown is ${markdown.length} characters, over Discord's ${DISCORD_LIMIT}-character limit.`;
}

function sideLabel(state, side) {
  const legion = SIDES[side].name;
  if (!state.settings?.showPlayerNames) return legion;
  const name = state.settings.names?.[side]?.trim() ?? "";
  if (!name) return legion;
  return `${legion} (${name})`;
}

function pointsText(value) {
  return Number.isInteger(value) ? String(value) : "not recorded";
}

function resultText(winner, umLabel, wbLabel) {
  if (winner === "um") return `${umLabel} win`;
  if (winner === "wb") return `${wbLabel} win`;
  if (winner === "draw") return "Draw";
  return "Not yet played";
}

export function reportCard(state, gameId) {
  const game = GAMES.find((item) => item.id === gameId);
  const record = state.games?.[String(gameId)];
  if (!game || !record) throw new Error("Unknown game.");
  const umLabel = sideLabel(state, "um");
  const wbLabel = sideLabel(state, "wb");
  const winner = resolveWinner(record);
  const gained = momentumForGame(record);
  const row = ledger(state)[gameId - 1];
  const listLine = (label, url) => `${label}: ${url || "(none)"}`;
  return {
    kicker: "Journal Tactica",
    series: "The Horus Heresy · Battle of Calth",
    heading: `Game ${game.roman}. ${game.title}`,
    mission: game.mission,
    lines: [
      { label: "Mission", text: game.mission },
      { label: "Narrative twist", text: game.twists.map((twist) => `• ${twist}`).join("\n") },
      { label: "Result", text: resultText(winner, umLabel, wbLabel) },
      { label: "Victory points", text: `${umLabel} ${pointsText(record.vpUm)} · ${wbLabel} ${pointsText(record.vpWb)}` },
      {
        label: "Narrative objectives",
        text: `${umLabel} ${record.objectiveUm ? "achieved" : "not achieved"} · ${wbLabel} ${record.objectiveWb ? "achieved" : "not achieved"}`,
      },
      {
        label: "Momentum this game",
        text: gained ? `${umLabel} +${gained.um} · ${wbLabel} +${gained.wb}` : "Not scored yet",
      },
      { label: "Running total", text: `${umLabel} ${row.totalUm} · ${wbLabel} ${row.totalWb}` },
      { label: "Army lists", text: `${listLine(umLabel, record.lists.um)}\n${listLine(wbLabel, record.lists.wb)}` },
      { label: "Photographs", text: photographLines(record.photos) },
      { label: "Shared album", text: record.album || "(none)" },
      { label: "Narrative / highlights", text: record.highlights?.trim() ? record.highlights.trim() : "(none)" },
      { label: "Prime advantage", text: primeLine(state, gameId, umLabel, wbLabel) },
      { label: "Next battle", text: nextBattleLine(state, gameId, umLabel, wbLabel) },
      ...korPhaeronReport(state, gameId),
      ...(gameId === 5 || gameId === 6 ? [{ label: "Ritual Foci", text: ritualLine(state, gameId) }] : []),
    ],
    photoIds: (record.photos ?? []).filter((photo) => photo.include).slice(0, 4).map((photo) => ({
      id: photo.id,
      caption: photo.caption,
    })),
  };
}

function korPhaeronReport(state, gameId) {
  if (gameId === 4 && state.games?.["4"]?.korPhaeronWounded) {
    return [{
      label: "Kor Phaeron",
      text: "Kor Phaeron is Wounded for the rest of the campaign and cannot be Warlord in any later game.",
    }];
  }
  const bans = warlordRestrictions(state, gameId);
  if (!bans.length) return [];
  return [{
    label: "Kor Phaeron",
    text: bans.map((ban) => `${ban.name} cannot be Warlord this game. He is ${ban.reason}`).join(" "),
  }];
}

function ritualLine(state, gameId) {
  const focus = gridRitualFocus(state);
  if (gameId === 5) return `${focus.rule} ${focus.text}`;
  return focus.text;
}

function labelFor(side, umLabel, wbLabel) {
  if (side === "um") return umLabel;
  if (side === "wb") return wbLabel;
  return sideName(side);
}

function primeLine(state, gameId, umLabel, wbLabel) {
  const entitled = primeEntitlement(state, gameId);
  const record = state.games[String(gameId)];
  if (entitled.kind === "first") return "No previous battle, so nobody brings a Prime advantage unit.";
  if (entitled.kind === "draw") return "The previous battle was a draw, so neither side picks a Prime advantage unit.";
  if (entitled.kind !== "winner") return "No Prime advantage pick until the previous game has a winner.";
  const who = labelFor(entitled.side, umLabel, wbLabel);
  const unit = record.primeUnit?.trim() || "(not chosen yet)";
  const note = record.primeNote?.trim() ? ` — ${record.primeNote.trim()}` : "";
  return `${who} picks one unit: ${unit}${note}. The other side takes no penalty and gains no points.`;
}

function nextBattleLine(state, gameId, umLabel, wbLabel) {
  const next = nextPrime(state, gameId);
  if (next.kind === "last") return "No further battle, so no Prime advantage is carried forward.";
  if (next.kind === "winner") return `${labelFor(next.side, umLabel, wbLabel)} picks a unit for Prime advantage.`;
  if (next.kind === "draw") return "Neither side picks a Prime advantage unit, because this battle was a draw.";
  return "No Prime advantage pick until this game has a winner.";
}

function present(card) {
  return {
    ...card,
    heading: neutraliseMentions(card.heading),
    lines: card.lines.map((line) => ({ label: line.label, text: neutraliseMentions(line.text) })),
    photoIds: (card.photoIds ?? []).map((photo) => ({ id: photo.id, caption: neutraliseMentions(photo.caption || "") })),
  };
}

export function presentReport(state, gameId) {
  return present(reportCard(state, gameId));
}

export function buildMarkdown(state, gameId) {
  const card = presentReport(state, gameId);
  const chunks = [`**${card.kicker}**`, card.series, `**${card.heading}**`, ""];
  for (const line of card.lines) {
    const body = line.text.includes("\n") ? `\n${line.text}` : ` ${line.text}`;
    chunks.push(`**${line.label}.**${body}`, "");
  }
  return `${chunks.join("\n").trim()}\n`;
}

export function buildPlainText(state, gameId) {
  const card = presentReport(state, gameId);
  const chunks = [card.kicker, card.series, card.heading, ""];
  for (const line of card.lines) chunks.push(`${line.label}: ${line.text}`, "");
  return `${chunks.join("\n").trim()}\n`;
}
