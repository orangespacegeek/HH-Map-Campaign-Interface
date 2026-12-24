// Calth tracker UI, now saved through the campaign server.
// Approach notes: https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-frontend.md
import { CAMPAIGN, GAMES, SIDES, TRACKING_RULES } from "../data/campaign.js";
import {
  addCharacter,
  addPhoto,
  casualtyOutcome,
  characterStatuses,
  defaultSettings,
  deletePhoto,
  derivedWinner,
  emptyState,
  externalLinkProps,
  fateFromState,
  gridRitualFocus,
  ledger,
  momentumForGame,
  nextPrime,
  parseVictoryPoints,
  primeEntitlement,
  removeCharacter,
  reorderPhoto,
  resolveWinner,
  setAlbum,
  setArmyList,
  setKorPhaeronWounded,
  setPhoto,
  setPrimeAdvantage,
  setReportSettings,
  setScore,
  warlordRestrictions,
} from "./rules.js";
import { preparePhoto } from "./photo-image.js";
import { MAX_PHOTOS, allPhotoIds, includedForReport } from "./photos.js";
import { cloneState, createSaveQueue, shouldApplySave } from "./save-queue.js";
import { buildMarkdown, buildPlainText, discordWarning, presentReport } from "./report.js";
import { drawReportCard, loadReportFonts } from "./report-image.js";
import {
  confirmImport,
  deletePhotoFile,
  downloadExport,
  loadPhoto,
  loadState,
  previewImport,
  clearBrowserBackup,
  readBrowserBackup,
  saveState,
  uploadPhoto,
} from "./server-api.js";

const photoUrls = new Map();
const storageLine = "Results and photographs are saved on the campaign server.";
const saves = createSaveQueue();

const app = document.querySelector("#app");

let state = emptyState();
let canSave = false;
let storageProblem = "Loading the campaign from the server…";
let flash = null;
let openDetails = new Set();
let reportGame = null;
let copyFallback = null;
let rendering = false;
let importPreview = null;
let browserBackup = null;

render();
bootCampaign();

function handleApiError(error) {
  if (error && error.status === 401) {
    location.href = "/login.html?next=/calth";
    return "Sign in as the campaign admin to open this tracker.";
  }
  if (error && error.status === 403) {
    location.href = "/calth/denied.html";
    return "This tracker is only for the campaign admin.";
  }
  return (error && error.message) || "The request failed.";
}

async function bootCampaign() {
  browserBackup = readBrowserBackup();
  try {
    state = await loadState();
    canSave = true;
    storageProblem = null;
    await hydratePhotos();
  } catch (error) {
    canSave = false;
    storageProblem = handleApiError(error);
  }
  render();
}

function commit(result) {
  if (!result.ok) {
    flash = { type: "error", text: result.error };
    render();
    return;
  }
  state = result.state;
  const warnings = result.warnings?.filter(Boolean) ?? [];
  if (!canSave) {
    warnings.push("This edit is on screen, but it has not been saved to the server.");
    flash = { type: "warn", text: warnings.join(" ") };
    render();
    return;
  }
  flash = warnings.length ? { type: "warn", text: warnings.join(" ") } : { type: "ok", text: "Saving…" };
  render();
  saves.markEdit();
  saves.enqueue(() => persistState(warnings));
}

async function persistState(warnings = []) {
  const started = saves.current();
  const snapshot = cloneState(state);
  try {
    const saved = await saveState(snapshot);
    if (shouldApplySave(started, saves.current())) {
      state = saved;
      flash = warnings.length ? { type: "warn", text: warnings.join(" ") } : { type: "ok", text: "Saved." };
    }
  } catch (error) {
    flash = { type: "error", text: "The edit is still on screen, but it was not saved. " + handleApiError(error) };
  }
  render();
}

function render() {
  const y = window.scrollY;
  for (const node of document.querySelectorAll("details[open]")) {
    if (node.id) openDetails.add(node.id);
  }
  rendering = true;
  const tree = el("div", { class: "wrap" }, [
    renderMast(),
    storageProblem ? el("p", { class: "flash error", role: "alert" }, [storageProblem]) : null,
    flash && !reportGame ? el("p", { class: `flash ${flash.type}`, role: "status" }, [flash.text]) : null,
    browserBackup ? renderBrowserImport() : null,
    importPreview ? renderImportPreview() : null,
    renderLedger(),
    renderCharacters(),
    renderNames(),
    renderRules(),
    el("div", { class: "games" }, GAMES.map(renderGame)),
    reportGame ? renderReport(reportGame) : null,
    el("footer", { class: "footer" }, [
      el("p", {}, [
        "Results, notes and army list links are saved on the campaign server. Export a backup to keep a copy. An optional ninth game, Calth That Was, is described in the campaign document and is not tracked here.",
      ]),
    ]),
  ]);
  app.replaceChildren(tree);
  rendering = false;
  window.scrollTo(0, y);
}

function renderMast() {
  const fate = fateFromState(state);
  const anyResult = ledger(state).some((row) => row.gained);
  const lead = !anyResult
    ? "No games recorded yet. A gap of zero reads as Calth contested."
    : fate.gap === 0
      ? "The sides are level."
      : fate.gap > 0
        ? `Ultramarines lead by ${fate.gap}.`
        : `Word Bearers lead by ${Math.abs(fate.gap)}.`;
  return el("header", { class: "masthead" }, [
    el("p", { class: "kicker" }, [CAMPAIGN.edition]),
    el("h1", {}, [CAMPAIGN.title]),
    el("p", { class: "deck" }, [`${CAMPAIGN.matchup}. Eight linked games, from the Campanile strike to the Underworld War.`]),
    el("hr", { class: "ornament" }),
    el("div", { class: "scoreboard", role: "group", "aria-label": "Momentum" }, [
      scoreCard("um", fate.um),
      el("div", { class: "versus" }, ["vs"]),
      scoreCard("wb", fate.wb),
    ]),
    el("section", { class: "fate", id: "fate", "aria-label": "Fate of Calth" }, [
      el("p", { class: "kicker" }, [fate.provisional ? "Provisional reading, before Game 8" : "Fate of Calth"]),
      el("h2", { class: "fate-outcome" }, [fate.text]),
      el("p", {}, [lead]),
      el("p", { class: "fine" }, [
        fate.provisional
          ? "This reading uses Momentum so far. It becomes the Fate of Calth once Game 8 has a result."
          : "Game 8 is recorded. This is the Fate of Calth.",
      ]),
    ]),
    el("div", { class: "toolbar" }, [
      el("button", { type: "button", onclick: onExport }, ["Export backup"]),
      el("button", { type: "button", onclick: onImportClick }, ["Import backup"]),
      el("button", { type: "button", class: "danger", onclick: onReset }, ["Reset"]),
    ]),
    el("p", { class: "fine storage-note" }, [storageLine]),
    el("p", { class: "fine storage-note" }, ["Export downloads JSON when there are no photographs, or a zip when photographs are stored on the server."]),
    el("input", {
      id: "import-file",
      type: "file",
      accept: "application/json,.json,application/zip,.zip",
      hidden: "hidden",
      onchange: onImportFile,
    }),
  ]);
}

function renderBrowserImport() {
  return el("section", { class: "flash warn", id: "browser-import" }, [
    el("p", {}, ["This browser still has a Calth campaign from the old on-device tracker. Import it to the server? Photographs stored only in that browser are not included. Export a zip from the old app if you still need those pictures."]),
    el("div", { class: "toolbar" }, [
      el("button", { type: "button", onclick: importBrowserBackup }, ["Import browser copy"]),
      el("button", { type: "button", onclick: dismissBrowserBackup }, ["Not now"]),
    ]),
  ]);
}

function renderImportPreview() {
  const preview = importPreview.preview || {};
  const missing = preview.missing_photos || [];
  return el("section", { class: "flash warn", id: "import-preview" }, [
    el("h2", {}, ["Import preview"]),
    el("p", {}, [`Kind: ${preview.kind || "unknown"}. Games played: ${preview.played ?? "—"}. Photographs listed: ${preview.photos ?? 0}.`]),
    missing.length
      ? el("p", { role: "alert" }, ["Missing photographs: " + missing.join(", ") + ". JSON import can keep those references. Export stays blocked until the files exist or the references are removed."])
      : el("p", {}, ["No missing photographs."]),
    el("div", { class: "toolbar" }, [
      el("button", { type: "button", onclick: confirmPendingImport }, ["Confirm import"]),
      el("button", { type: "button", onclick: cancelImportPreview }, ["Cancel"]),
    ]),
  ]);
}

function scoreCard(side, total) {
  return el("div", { class: `side-card ${side}` }, [
    el("span", { class: "label" }, [SIDES[side].name]),
    el("span", { class: "score-num" }, [String(total)]),
    el("span", { class: "fine" }, ["Momentum"]),
  ]);
}

function renderLedger() {
  const rows = ledger(state);
  return el("section", { class: "panel", "aria-labelledby": "ledger-title" }, [
    el("h2", { id: "ledger-title" }, ["Ledger"]),
    el(
      "ol",
      { class: "ledger" },
      rows.map((row) => {
        const game = GAMES[row.game - 1];
        const gained = row.gained ? ` · this game +${row.gained.um}/+${row.gained.wb}` : "";
        return el("li", {}, [
          el(
            "a",
            {
              href: `#game-${game.id}`,
              onclick: () => {
                const details = document.getElementById(`game-${game.id}`);
                if (details) details.open = true;
              },
            },
            [
              el("span", { class: "ledger-roman" }, [game.roman]),
              el("span", { class: "ledger-name" }, [game.name]),
              el("span", { class: "ledger-score" }, [`UM ${row.totalUm} · WB ${row.totalWb}${gained}`]),
            ],
          ),
        ]);
      }),
    ),
  ]);
}

function renderCharacters() {
  const statuses = characterStatuses(state);
  return el("section", { class: "panel", "aria-labelledby": "characters-title" }, [
    el("h2", { id: "characters-title" }, ["Character status"]),
    statuses.length
      ? el(
          "ul",
          { class: "rules-list" },
          statuses.map((status) =>
            el("li", {}, [
              `${status.name} (${SIDES[status.side].name}): ${status.current.detail}`,
            ]),
          ),
        )
      : el("p", { class: "muted" }, ["No named characters have been removed as casualties."]),
  ]);
}

function renderRules() {
  return el("details", { class: "fold", id: "rules", open: openDetails.has("rules") ? "open" : null }, [
    el("summary", {}, ["How the tracker scores"]),
    el(
      "ol",
      { class: "rules-list" },
      TRACKING_RULES.map((rule) => el("li", {}, [el("strong", {}, [`${rule.title}. `]), rule.text])),
    ),
  ]);
}

function renderGame(game) {
  const record = state.games[String(game.id)];
  const row = ledger(state)[game.id - 1];
  const winner = resolveWinner(record);
  return el("details", { class: "game", id: `game-${game.id}`, open: openDetails.has(`game-${game.id}`) ? "open" : null }, [
    el("summary", {}, [
      el("span", { class: "roman" }, [game.roman]),
      el("span", { class: "game-name" }, [game.title]),
      el("span", { class: "game-meta" }, [`${game.mission} · ${game.points} pts · ${game.table}`]),
      el("span", { class: "chips" }, [
        el("span", { class: `chip ${game.attacker}` }, [`Attacker: ${SIDES[game.attacker].name}`]),
        game.zoneMortalis ? el("span", { class: "chip zm" }, ["Zone Mortalis"]) : null,
        el("span", { class: `chip ${winner ?? ""}` }, [resultLine(record)]),
      ]),
      el("span", { class: "running" }, [`After this game: UM ${row.totalUm} · WB ${row.totalWb}`]),
      el("span", { class: "chevron", "aria-hidden": "true" }, ["›"]),
    ]),
    el("div", { class: "game-body" }, [
      el("p", { class: "kicker" }, [game.phase]),
      el("p", { class: "moment" }, [game.moment]),
      el("dl", { class: "facts" }, [
        fact("Mission", game.mission, game.missionDetail),
        fact("Points", game.points, game.pointsNote),
        fact("Table", game.table, game.tableNote),
        fact("Attacker", SIDES[game.attacker].name, game.attackerNote),
      ]),
      el("h3", {}, ["Special rules"]),
      el("ul", {}, game.specialRules.map((line) => el("li", {}, [line]))),
      el("h3", {}, ["Narrative twist"]),
      el("ul", {}, game.twists.map((line) => el("li", {}, [line]))),
      el("h3", {}, ["Narrative objective"]),
      el("p", {}, [game.objective]),
      el("h3", {}, ["Points and carry-over"]),
      el("p", {}, [
        "Both sides play at the points printed above. Winning an earlier game does not add points, and the loser takes no penalty. A winner picks one unit for Prime advantage in the next battle. A draw gives neither side that pick. Game 8 has no next battle.",
      ]),
      ...ritualNotes(game),
      el("details", { class: "units", id: `units-${game.id}`, open: openDetails.has(`units-${game.id}`) ? "open" : null }, [
        el("summary", {}, ["Unique unit rules"]),
        el("ul", {}, game.uniqueUnits.map((line) => el("li", {}, [line]))),
      ]),
      renderRecord(game, record, row),
    ]),
  ]);
}

function fact(label, value, note) {
  return el("div", { class: "fact" }, [
    el("dt", {}, [label]),
    el("dd", {}, [el("strong", {}, [value]), note ? el("span", { class: "fine" }, [` ${note}`]) : null]),
  ]);
}

function ritualNotes(game) {
  if (game.id !== 5 && game.id !== 6) return [];
  const focus = gridRitualFocus(state);
  const notes = [];
  if (game.id === 5) notes.push(el("p", {}, [focus.rule]));
  notes.push(el("p", {}, [focus.text]));
  return notes;
}

function renderRecord(game, record, row) {
  const gained = momentumForGame(record);
  const bans = warlordRestrictions(state, game.id);
  return el("section", { class: "record", id: `record-${game.id}`, "aria-label": `Record sheet, ${game.name}` }, [
    el("h3", {}, ["Record sheet"]),
    el("p", { class: "fine" }, [
      gained
        ? `This game: Ultramarines +${gained.um}, Word Bearers +${gained.wb}. Running total UM ${row.totalUm}, WB ${row.totalWb}.`
        : "No Momentum until victory points or an override are recorded. Objectives still wait on that result.",
    ]),
    renderPrime(game, record),
    bans.length
      ? el("p", { id: `warlord-${game.id}` }, [`Cannot be Warlord this game: ${bans.map((ban) => `${ban.name} (${ban.reason})`).join(" ")}`])
      : null,
    el("div", { class: "vp-row" }, [
      vpField(game.id, "um", record.vpUm),
      vpField(game.id, "wb", record.vpWb),
    ]),
    el("label", { class: "field" }, [
      el("span", {}, ["Result override"]),
      overrideSelect(game.id, record),
    ]),
    el("p", { class: "fine" }, [resultExplanation(record)]),
    el("fieldset", {}, [
      el("legend", { class: "label" }, ["Narrative objective achieved"]),
      check(`obj-um-${game.id}`, game.objectiveUm, record.objectiveUm, () => commit(setScore(state, game.id, { objectiveUm: !record.objectiveUm }))),
      check(`obj-wb-${game.id}`, game.objectiveWb, record.objectiveWb, () => commit(setScore(state, game.id, { objectiveWb: !record.objectiveWb }))),
    ]),
    el("div", { class: "list-row" }, [
      listField(game.id, "um", record.lists.um),
      listField(game.id, "wb", record.lists.wb),
    ]),
    renderCharacterEditor(game.id, record.characters),
    renderGallery(game, record),
    el("label", { class: "field" }, [
      el("span", {}, ["Narrative / highlights"]),
      el("textarea", {
        id: `highlights-${game.id}`,
        maxlength: "4000",
        value: record.highlights ?? "",
        onchange: (event) => commit(setScore(state, game.id, { highlights: event.target.value })),
      }),
    ]),
    el("p", { class: "fine" }, ["Optional. This is the story text on the battle report."]),
    el("button", { type: "button", onclick: () => openReport(game.id) }, ["Battle report"]),
    el("label", { class: "field" }, [
      el("span", {}, ["Notes"]),
      el("textarea", {
        id: `notes-${game.id}`,
        maxlength: "4000",
        value: record.notes,
        onchange: (event) => commit(setScore(state, game.id, { notes: event.target.value })),
      }),
    ]),
  ]);
}

function renderPrime(game, record) {
  const entitled = primeEntitlement(state, game.id);
  const upcoming = nextPrime(state, game.id);
  const blocks = [el("h3", { id: `prime-heading-${game.id}` }, ["Prime advantage unit (picked by last game's winner)"])];
  if (entitled.kind === "first") {
    blocks.push(el("p", { class: "fine" }, ["Game 1 has no previous battle, so nobody brings a Prime advantage unit."]));
  } else if (entitled.kind === "draw") {
    blocks.push(el("p", {}, ["The previous battle was a draw. Neither side picks a Prime advantage unit, and neither side takes a penalty."]));
  } else if (entitled.kind === "pending") {
    blocks.push(el("p", { class: "fine" }, ["Record a winner for the previous game before naming a Prime advantage unit."]));
  } else {
    blocks.push(el("p", {}, [`${SIDES[entitled.side].name} won the previous battle and may name one unit in this battle for Prime advantage. The other side takes no penalty and gains no points.`]));
    blocks.push(el("label", { class: "field" }, [
      el("span", {}, ["Unit"]),
      el("input", {
        id: `prime-unit-${game.id}`,
        type: "text",
        maxlength: "80",
        autocomplete: "off",
        value: record.primeUnit ?? "",
        onchange: (event) => commit(setPrimeAdvantage(state, game.id, { unit: event.target.value })),
      }),
    ]));
    blocks.push(el("label", { class: "field" }, [
      el("span", {}, ["Which Prime advantage (optional)"]),
      el("input", {
        id: `prime-note-${game.id}`,
        type: "text",
        maxlength: "4000",
        autocomplete: "off",
        value: record.primeNote ?? "",
        onchange: (event) => commit(setPrimeAdvantage(state, game.id, { note: event.target.value })),
      }),
    ]));
  }
  if (upcoming.kind === "last") {
    blocks.push(el("p", { class: "fine" }, ["This is the last battle, so no Prime advantage is carried forward."]));
  } else if (upcoming.kind === "winner") {
    blocks.push(el("p", {}, [`Next battle: ${SIDES[upcoming.side].name} picks a unit for Prime advantage.`]));
  } else if (upcoming.kind === "draw") {
    blocks.push(el("p", {}, ["Next battle: neither side picks a Prime advantage unit, because this battle was a draw."]));
  } else {
    blocks.push(el("p", { class: "fine" }, ["Next battle: no Prime advantage pick until this game has a winner."]));
  }
  if (game.id === 4) {
    blocks.push(check("kor-wound", "Kor Phaeron is Wounded for the rest of the campaign", record.korPhaeronWounded, () =>
      commit(setKorPhaeronWounded(state, !record.korPhaeronWounded)),
    ));
    blocks.push(el("p", { class: "fine" }, ["He cannot be Warlord in any later game. This is not a points change."]));
  }
  return el("div", { class: "prime-field" }, blocks);
}

function vpField(gameId, side, value) {
  return el("label", { class: "field" }, [
    el("span", {}, [`${SIDES[side].name} VP`]),
    el("input", {
      id: `vp-${side}-${gameId}`,
      type: "number",
      inputmode: "numeric",
      min: "0",
      max: "999",
      step: "1",
      value: value ?? "",
      onchange: (event) => {
        const parsed = parseVictoryPoints(event.target.value);
        if (!parsed.ok) {
          flash = { type: "error", text: parsed.error };
          render();
          return;
        }
        const patch = side === "um" ? { vpUm: parsed.value } : { vpWb: parsed.value };
        commit(setScore(state, gameId, patch));
      },
    }),
  ]);
}

function overrideSelect(gameId, record) {
  const select = el("select", {
    id: `override-${gameId}`,
    onchange: (event) => {
      const value = event.target.value;
      commit(setScore(state, gameId, { winnerOverride: value === "" ? null : value }));
    },
  }, [
    el("option", { value: "" }, ["From victory points"]),
    el("option", { value: "um" }, ["Ultramarines win"]),
    el("option", { value: "wb" }, ["Word Bearers win"]),
    el("option", { value: "draw" }, ["Draw"]),
  ]);
  select.value = record.winnerOverride ?? "";
  return select;
}

function listField(gameId, side, url) {
  const link = safeLink(url);
  return el("div", {}, [
    el("label", { class: "field" }, [
      el("span", {}, [`${SIDES[side].name} list`]),
      el("input", {
        id: `list-${side}-${gameId}`,
        type: "url",
        inputmode: "url",
        spellcheck: "false",
        placeholder: "https://www.newrecruit.eu/…",
        autocomplete: "off",
        value: url,
        onchange: (event) => commit(setArmyList(state, gameId, side, event.target.value)),
      }),
    ]),
    link ? el("p", { class: "list-link" }, [link]) : el("p", { class: "fine list-link" }, ["No list linked."]),
  ]);
}

function safeLink(url) {
  const props = externalLinkProps(url);
  if (!props) return null;
  const anchor = document.createElement("a");
  anchor.href = props.href;
  anchor.target = props.target;
  anchor.rel = props.rel;
  anchor.textContent = props.href;
  return anchor;
}

function renderCharacterEditor(gameId, characters) {
  return el("div", {}, [
    el("h3", {}, ["Characters removed as casualties"]),
    el("p", { class: "fine" }, ["Enter a D6, or roll one. 1 is slain, 2–3 Wounded, 4+ recovered. Guilliman, Ventanus, Kor Phaeron and Erebus are wounded on a 1, never slain. A wound is story only: it does not stop them being Warlord and applies no penalty in the next game."]),
    ...characters.map((character) => {
      const outcome = casualtyOutcome(character.name, character.roll);
      return el("div", { class: "casualty" }, [
        el("span", {}, [`${character.name} · ${SIDES[character.side].name} · D6 ${character.roll}`]),
        el("button", { type: "button", class: "small", onclick: () => commit(removeCharacter(state, gameId, character.id)) }, ["Remove"]),
        el("p", { class: "outcome fine" }, [outcome.ok ? outcome.summary : ""]),
      ]);
    }),
    el("div", { class: "grid-2" }, [
      el("label", { class: "field" }, [
        el("span", {}, ["Name"]),
        el("input", { id: `char-name-${gameId}`, type: "text", maxlength: "80", autocomplete: "off", placeholder: "Remus Ventanus" }),
      ]),
      el("label", { class: "field" }, [
        el("span", {}, ["Side"]),
        sideSelect(`char-side-${gameId}`),
      ]),
      el("label", { class: "field span-2" }, [
        el("span", {}, ["D6"]),
        el("input", { id: `char-roll-${gameId}`, type: "number", min: "1", max: "6", step: "1", inputmode: "numeric" }),
      ]),
    ]),
    el("div", { class: "toolbar" }, [
      el("button", { type: "button", onclick: () => saveRoll(gameId, null) }, ["Save roll"]),
      el("button", { type: "button", onclick: () => saveRoll(gameId, rollD6()) }, ["Roll D6"]),
    ]),
  ]);
}

function sideSelect(id) {
  const select = el("select", { id }, [
    el("option", { value: "um" }, ["Ultramarines"]),
    el("option", { value: "wb" }, ["Word Bearers"]),
  ]);
  select.value = "um";
  return select;
}

function saveRoll(gameId, rolled) {
  const name = document.getElementById(`char-name-${gameId}`)?.value ?? "";
  const side = document.getElementById(`char-side-${gameId}`)?.value ?? "um";
  const typed = document.getElementById(`char-roll-${gameId}`)?.value ?? "";
  const roll = rolled ?? Number(typed);
  const result = addCharacter(state, gameId, { name, side, roll });
  if (result.ok && result.outcome) {
    commit(result);
    flash = { type: "ok", text: `${name.trim()}: ${result.outcome.summary}` };
    render();
    return;
  }
  commit(result);
}

function rollD6() {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return (buffer[0] % 6) + 1;
}

function check(id, label, checked, onchange) {
  return el("label", { class: "check", for: id }, [
    el("input", { id, type: "checkbox", checked: checked ? "checked" : null, onchange }),
    el("span", {}, [label]),
  ]);
}

function resultLine(record) {
  const winner = resolveWinner(record);
  if (!winner) return "Not yet played";
  const vp =
    Number.isInteger(record.vpUm) && Number.isInteger(record.vpWb) ? ` ${record.vpUm}–${record.vpWb}` : "";
  const mark = record.winnerOverride ? " · override" : "";
  return `${winnerLabel(winner)}${vp}${mark}`;
}

function resultExplanation(record) {
  const derived = derivedWinner(record);
  const winner = resolveWinner(record);
  const fromPoints = derived ? `Victory points: ${winnerLabel(derived)}.` : "Victory points are incomplete.";
  if (record.winnerOverride && record.winnerOverride !== derived) {
    return `${fromPoints} Override: ${winnerLabel(winner)}.`;
  }
  return winner ? `${fromPoints} Recorded result: ${winnerLabel(winner)}.` : fromPoints;
}

function winnerLabel(winner) {
  if (winner === "um") return "Ultramarines win";
  if (winner === "wb") return "Word Bearers win";
  if (winner === "draw") return "Draw";
  return "No result";
}

async function onExport() {
  try {
    const file = await downloadExport();
    downloadBlob(file.blob, file.filename);
    flash = { type: "ok", text: "Backup downloaded." };
  } catch (error) {
    flash = { type: "error", text: handleApiError(error) };
  }
  render();
}

function onImportClick() {
  const input = document.getElementById("import-file");
  if (input) input.click();
}

async function onImportFile(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    importPreview = await previewImport(file);
    flash = { type: "ok", text: "Review the import preview before confirming." };
  } catch (error) {
    importPreview = null;
    flash = { type: "error", text: handleApiError(error) };
  }
  render();
}

function cancelImportPreview() {
  importPreview = null;
  flash = { type: "warn", text: "Import cancelled. The campaign on the server was left as it was." };
  render();
}

async function confirmPendingImport() {
  const token = importPreview?.import_token;
  if (!token) return;
  await saves.enqueue(async () => {
    if (importPreview?.import_token !== token) return;
    try {
      await confirmImport(token);
      importPreview = null;
      state = await loadState();
      canSave = true;
      saves.markEdit();
      forgetBrowserBackup();
      revokePhotoUrls();
      await hydratePhotos();
      flash = { type: "ok", text: "Import confirmed. The campaign on the server has been replaced." };
    } catch (error) {
      flash = { type: "error", text: handleApiError(error) };
    }
    render();
  });
}

async function importBrowserBackup() {
  if (!browserBackup) return;
  const file = new File([browserBackup], "calth-campaign.json", { type: "application/json" });
  try {
    importPreview = await previewImport(file);
    flash = { type: "ok", text: "Review the browser copy before confirming the import." };
  } catch (error) {
    flash = { type: "error", text: handleApiError(error) };
  }
  render();
}

function forgetBrowserBackup() {
  browserBackup = null;
  clearBrowserBackup();
}

function dismissBrowserBackup() {
  forgetBrowserBackup();
  render();
}

function revokePhotoUrls() {
  for (const url of photoUrls.values()) URL.revokeObjectURL(url);
  photoUrls.clear();
}

async function onReset() {
  const confirmed = window.confirm(
    "Erase the campaign saved on the server? Export a backup first if you still want it.",
  );
  if (!confirmed) return;
  await saves.enqueue(async () => {
    const previous = state;
    const started = saves.markEdit();
    state = emptyState();
    try {
      const saved = await saveState(cloneState(state));
      if (shouldApplySave(started, saves.current())) {
        state = saved;
        revokePhotoUrls();
        openDetails = new Set();
        flash = { type: "ok", text: "The campaign on the server has been reset." };
      } else {
        await hydratePhotos();
      }
    } catch (error) {
      if (shouldApplySave(started, saves.current())) state = previous;
      flash = { type: "error", text: "Reset failed. The campaign on screen was left as it was. " + handleApiError(error) };
    }
    render();
  });
}

function renderNames() {
  const settings = state.settings ?? defaultSettings();
  return el("details", { class: "fold", id: "report-names", open: openDetails.has("report-names") ? "open" : null }, [
    el("summary", {}, ["Battle report names"]),
    el("p", { class: "fine" }, ["Reports name the legions only, unless you turn this on. The names are saved with the campaign and are left off the report while this is off."]),
    check("show-names", "Show player names on battle reports", settings.showPlayerNames, () => {
      commit(setReportSettings(state, { showPlayerNames: !settings.showPlayerNames }));
    }),
    settings.showPlayerNames
      ? el("div", { class: "grid-2" }, [
          nameField("um", "Ultramarines player", settings.names.um),
          nameField("wb", "Word Bearers player", settings.names.wb),
        ])
      : null,
  ]);
}

function nameField(side, label, value) {
  return el("label", { class: "field" }, [
    el("span", {}, [label]),
    el("input", {
      id: `player-${side}`,
      type: "text",
      maxlength: "80",
      autocomplete: "off",
      value: value ?? "",
      onchange: (event) => {
        const patch = side === "um" ? { nameUm: event.target.value } : { nameWb: event.target.value };
        commit(setReportSettings(state, patch));
      },
    }),
  ]);
}

function openReport(gameId) {
  reportGame = gameId;
  copyFallback = null;
  render();
  document.getElementById("battle-report")?.scrollTo(0, 0);
}

function closeReport() {
  reportGame = null;
  copyFallback = null;
  render();
}

function renderReport(gameId) {
  const card = presentReport(state, gameId);
  const markdown = buildMarkdown(state, gameId);
  const warning = discordWarning(markdown);
  return el("div", { class: "report-overlay", id: "battle-report", role: "dialog", "aria-modal": "true", "aria-labelledby": "report-title" }, [
    el("div", { class: "report-sheet" }, [
      el("div", { class: "report-actions no-print" }, [
        el("button", { type: "button", onclick: () => copyReport("markdown") }, ["Copy Markdown"]),
        el("button", { type: "button", onclick: () => copyReport("plain") }, ["Copy plain text"]),
        el("button", { type: "button", onclick: () => window.print() }, ["Print"]),
        el("button", { type: "button", onclick: () => downloadReportPng(gameId) }, ["Download PNG"]),
        el("button", { type: "button", class: "danger", onclick: closeReport }, ["Close"]),
      ]),
      warning ? el("p", { class: "flash warn no-print", role: "status" }, [warning]) : null,
      flash ? el("p", { class: `flash ${flash.type} no-print`, role: "status" }, [flash.text]) : null,
      copyFallback
        ? el("label", { class: "field copy-fallback no-print" }, [
            el("span", {}, ["Clipboard is unavailable. Select this text and copy it."]),
            el("textarea", { id: "copy-fallback", readonly: "readonly", value: copyFallback }),
          ])
        : null,
      renderReportCard(card),
    ]),
  ]);
}

function renderReportCard(card) {
  const article = el("article", { class: "report-card" }, [
    el("p", { class: "report-kicker" }, [card.kicker]),
    el("p", { class: "report-series" }, [card.series]),
    el("h2", { id: "report-title" }, [card.heading]),
    el("div", { class: "report-rule", "aria-hidden": "true" }),
  ]);
  for (const line of card.lines) {
    article.append(el("h3", { class: "report-label" }, [line.label]));
    if (line.label === "Army lists") article.append(renderArmyLists(line.text));
    else if (line.label === "Shared album") article.append(renderLinkLine(line.text));
    else article.append(el("p", { class: "report-copy" }, [line.text]));
    if (line.label === "Photographs") {
      const pictures = renderReportPhotos(card.photoIds);
      if (pictures) article.append(pictures);
    }
  }
  return article;
}

function renderLinkLine(text) {
  const props = externalLinkProps(text);
  if (!props) return el("p", { class: "report-copy" }, [text || "(none)"]);
  const anchor = document.createElement("a");
  anchor.href = props.href;
  anchor.target = props.target;
  anchor.rel = props.rel;
  anchor.textContent = props.href;
  return el("p", { class: "report-copy" }, [anchor]);
}

function renderReportPhotos(photoIds) {
  const grid = el("div", { class: "report-photos" });
  let count = 0;
  for (const photo of photoIds ?? []) {
    const url = photoUrls.get(photo.id);
    if (!url) continue;
    count += 1;
    const image = document.createElement("img");
    image.src = url;
    image.alt = photo.caption || "Battle photograph";
    grid.append(el("figure", {}, [image, el("figcaption", {}, [photo.caption || "(no caption)"])]));
  }
  return count ? grid : null;
}

function renderArmyLists(text) {
  const box = el("div", {});
  for (const row of text.split("\n")) {
    const splitAt = row.indexOf(": ");
    const label = splitAt === -1 ? row : row.slice(0, splitAt);
    const value = splitAt === -1 ? "" : row.slice(splitAt + 2);
    const props = externalLinkProps(value);
    if (!props) {
      box.append(el("p", { class: "report-copy" }, [`${label}: (none)`]));
      continue;
    }
    const anchor = document.createElement("a");
    anchor.href = props.href;
    anchor.target = props.target;
    anchor.rel = props.rel;
    anchor.textContent = props.href;
    box.append(el("p", { class: "report-copy" }, [`${label}: `, anchor]));
  }
  return box;
}

async function copyReport(kind) {
  const text = kind === "markdown" ? buildMarkdown(state, reportGame) : buildPlainText(state, reportGame);
  const warning = kind === "markdown" ? discordWarning(text) : null;
  const copied = kind === "markdown" ? "Markdown copied." : "Plain text copied.";
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard is unavailable.");
    await navigator.clipboard.writeText(text);
    copyFallback = null;
    flash = { type: warning ? "warn" : "ok", text: copied };
  } catch {
    copyFallback = text;
    flash = {
      type: "warn",
      text: warning ? `${warning} The text is in the box below so you can copy it.` : "The text is in the box below so you can copy it.",
    };
  }
  render();
  const box = document.getElementById("copy-fallback");
  if (box) {
    box.focus();
    box.select();
  }
}

async function downloadReportPng(gameId) {
  try {
    await loadReportFonts();
    const card = presentReport(state, gameId);
    const pictures = [];
    for (const photo of card.photoIds) {
      const url = photoUrls.get(photo.id);
      if (!url) continue;
      pictures.push({ caption: photo.caption, image: await loadHtmlImage(url) });
    }
    const canvas = drawReportCard(card, pictures);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("The image could not be created.");
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `calth-game-${gameId}-report.png`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    flash = { type: "ok", text: "Report image downloaded." };
  } catch (error) {
    flash = { type: "error", text: error.message || "The image could not be created." };
  }
  render();
}

function renderGallery(game, record) {
  const photos = record.photos ?? [];
  const { overflow } = includedForReport(photos);
  const overflowIds = new Set(overflow.map((photo) => photo.id));
  return el("section", { class: "gallery", "aria-label": "Photographs" }, [
    el("h3", {}, ["Photographs"]),
    el("p", { class: "fine" }, [
      "Add pictures from the camera or the gallery. Tick the ones for the report. The card shows the first four ticked, in this order. Photographs are stored on the campaign server.",
    ]),
    el("label", { class: "field" }, [
      el("span", {}, ["Shared album"]),
      el("input", {
        id: `album-${game.id}`,
        type: "url",
        inputmode: "url",
        spellcheck: "false",
        placeholder: "https://photos.google.com/…",
        autocomplete: "off",
        value: record.album ?? "",
        onchange: (event) => commit(setAlbum(state, game.id, event.target.value)),
      }),
    ]),
    record.album ? el("p", { class: "list-link" }, [safeLink(record.album)]) : el("p", { class: "fine" }, ["No shared album."]),
    ...photos.map((photo, index) => renderPhotoCard(game.id, photo, index, photos.length, overflowIds.has(photo.id))),
    el("div", { class: "toolbar" }, [
      el("button", { type: "button", onclick: () => document.getElementById(`photos-${game.id}`)?.click() }, ["Add photographs"]),
      el("button", { type: "button", onclick: () => document.getElementById(`camera-${game.id}`)?.click() }, ["Take a photograph"]),
    ]),
    el("input", {
      id: `photos-${game.id}`,
      class: "visually-hidden",
      type: "file",
      accept: "image/*",
      multiple: "multiple",
      onchange: (event) => takeFiles(game.id, event),
    }),
    el("input", {
      id: `camera-${game.id}`,
      class: "visually-hidden",
      type: "file",
      accept: "image/*",
      capture: "environment",
      onchange: (event) => takeFiles(game.id, event),
    }),
  ]);
}

function renderPhotoCard(gameId, photo, index, total, pastLimit) {
  const url = photoUrls.get(photo.id);
  const image = document.createElement("img");
  image.alt = photo.caption || "Battle photograph";
  if (url) image.src = url;
  return el("article", { class: "photo-card" }, [
    url ? image : el("p", { class: "fine" }, ["This picture is not stored on the server."]),
    pastLimit ? el("p", { class: "fine" }, ["Ticked, but past the four the report can show. Move it up to include it."]) : null,
    el("label", { class: "field" }, [
      el("span", {}, ["Caption"]),
      el("input", {
        type: "text",
        maxlength: "200",
        value: photo.caption,
        onchange: (event) => commit(setPhoto(state, gameId, photo.id, { caption: event.target.value })),
      }),
    ]),
    check(`include-${photo.id}`, "Include in the report", photo.include, () => {
      commit(setPhoto(state, gameId, photo.id, { include: !photo.include }));
    }),
    el("div", { class: "toolbar" }, [
      el("button", { type: "button", disabled: index === 0 ? "disabled" : null, onclick: () => commit(reorderPhoto(state, gameId, photo.id, -1)) }, ["Move up"]),
      el("button", { type: "button", disabled: index === total - 1 ? "disabled" : null, onclick: () => commit(reorderPhoto(state, gameId, photo.id, 1)) }, ["Move down"]),
      el("button", { type: "button", class: "danger", onclick: () => removeGamePhoto(gameId, photo.id) }, ["Delete"]),
    ]),
  ]);
}

function takeFiles(gameId, event) {
  const files = [...(event.target.files ?? [])];
  event.target.value = "";
  addGamePhotos(gameId, files);
}

async function addGamePhotos(gameId, files) {
  if (!files.length) return;
  if (!canSave) {
    flash = { type: "error", text: "Photographs cannot be added until the campaign has loaded from the server." };
    render();
    return;
  }
  const problems = [];
  for (const file of files) {
    if (!file.type.startsWith("image/")) {
      problems.push(`${file.name || "A file"} is not an image.`);
      continue;
    }
    const listed = state.games?.[String(gameId)]?.photos?.length ?? 0;
    if (listed >= MAX_PHOTOS) {
      problems.push(`A game can hold ${MAX_PHOTOS} photographs.`);
      break;
    }
    let prepared = null;
    let saved = null;
    try {
      prepared = await preparePhoto(file);
      saved = await uploadPhoto(prepared.bytes, prepared.type);
    } catch (error) {
      problems.push(handleApiError(error) || "A picture could not be saved.");
      continue;
    }
    await saves.enqueue(async () => {
      const result = addPhoto(state, gameId, { id: saved.id, caption: "", include: true });
      if (!result.ok) {
        problems.push(result.error);
        try {
          await deletePhotoFile(saved.id);
        } catch (error) {
          if (!error || error.status !== 404) problems.push(handleApiError(error));
        }
        return;
      }
      state = result.state;
      saves.markEdit();
      photoUrls.set(saved.id, URL.createObjectURL(new Blob([prepared.bytes], { type: prepared.type })));
      await persistState();
    });
  }
  if (canSave) {
    await saves.enqueue(() => persistState());
  }
  if (problems.length) flash = { type: "error", text: problems.join(" ") };
  render();
}

async function removeGamePhoto(gameId, id) {
  await saves.enqueue(async () => {
    const result = deletePhoto(state, gameId, id);
    if (!result.ok) {
      flash = { type: "error", text: result.error };
      render();
      return;
    }
    const previous = state;
    const started = saves.markEdit();
    state = result.state;
    try {
      if (canSave) {
        const saved = await saveState(cloneState(state));
        if (shouldApplySave(started, saves.current())) state = saved;
      }
    } catch (error) {
      if (shouldApplySave(started, saves.current())) state = previous;
      flash = { type: "error", text: "The photograph is still listed. " + handleApiError(error) };
      render();
      return;
    }
    const url = photoUrls.get(id);
    if (url) URL.revokeObjectURL(url);
    photoUrls.delete(id);
    try {
      await deletePhotoFile(id);
      flash = { type: "ok", text: "Photograph deleted." };
    } catch (error) {
      if (error && error.status === 404) flash = { type: "ok", text: "Photograph deleted." };
      else flash = { type: "warn", text: "The photograph is no longer listed, but the file could not be deleted. " + handleApiError(error) };
    }
    render();
  });
}

async function hydratePhotos() {
  for (const id of allPhotoIds(state)) {
    if (photoUrls.has(id)) continue;
    try {
      const blob = await loadPhoto(id);
      photoUrls.set(id, URL.createObjectURL(blob));
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) {
        handleApiError(error);
        throw error;
      }
      /* missing photographs stay listed without a picture */
    }
  }
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function loadHtmlImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("A photograph could not be drawn."));
    image.src = url;
  });
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === "checked") node.checked = true;
    else if (key === "value") node.value = value;
    else node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && reportGame) closeReport();
});

document.addEventListener("toggle", (event) => {
  if (rendering) return;
  const target = event.target;
  if (!(target instanceof HTMLDetailsElement) || !target.id) return;
  if (target.open) openDetails.add(target.id);
  else openDetails.delete(target.id);
}, true);
