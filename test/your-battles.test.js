"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { forceIdsForPlayer, isOwnBattle, isUnreported, opponentForce, rowAction, showSection, sortYourBattles } = require("../js/your-battles.js");

const ROOT = path.join(__dirname, "..");

function functionBody(src, name) {
  const marker = "function " + name + "(";
  const start = src.indexOf(marker);
  assert.ok(start >= 0, name);
  const brace = src.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < src.length; i++) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

test("your battles are the signed-in player's forces, with current and unreported first", () => {
  const forces = [
    { force_id: 1, player_id: 7, status: "active" },
    { force_id: 4, player_id: 7, status: "destroyed" },
    { force_id: 2, player_id: 8, status: "active" },
    { force_id: 3, player_id: 9, status: "active" }
  ];
  const mine = forceIdsForPlayer(forces, 7);
  assert.deepEqual([...mine].sort((a, b) => a - b), [1, 4]);
  assert.equal(forceIdsForPlayer(forces, null).size, 0);

  const games = [
    { game_id: 1, turn: 2, result: "attacker_win", result_state: "applied", attacker_id: 7, attacker_force_id: 2, defender_force_id: 3 },
    { game_id: 2, turn: 3, result: "in_progress", result_state: "open", attacker_force_id: 1, defender_force_id: 2 },
    { game_id: 3, turn: 3, result: "attacker_win", result_state: "pending", attacker_force_id: "4", defender_force_id: 3 },
    { game_id: 4, turn: 1, result: "in_progress", result_state: "open", attacker_force_id: 3, defender_force_id: 1 },
    { game_id: 5, turn: 1, result: "no_report", result_state: "pending", attacker_force_id: 2, defender_force_id: 3 },
    { game_id: 6, turn: 3, result: "no_report", result_state: "applied", attacker_force_id: 1, defender_force_id: 2 },
    { game_id: 8, turn: 3, result: "", result_state: "open", attacker_force_id: 1, defender_force_id: 2 }
  ];
  assert.equal(isOwnBattle(games[0], mine), false);
  assert.equal(isUnreported(games[2]), false);
  assert.equal(isUnreported(games[4]), true);
  assert.equal(isUnreported(games[5]), false);
  const ordered = sortYourBattles(games.filter((game) => isOwnBattle(game, mine)), 3).map((game) => game.game_id);
  assert.deepEqual(ordered, [8, 2, 6, 3, 4]);

  assert.deepEqual(opponentForce(games[1], mine), { kind: "force", forceId: 2 });
  assert.deepEqual(opponentForce(games[3], mine), { kind: "force", forceId: 3 });
  assert.deepEqual(opponentForce({ attacker_force_id: 1, defender_force_id: 4 }, mine), { kind: "both" });
  assert.equal(opponentForce(games[0], mine).kind, "none");
});

test("an unreported battle says Report and a reported result says Review", () => {
  assert.equal(rowAction({ result: "in_progress", result_state: "open" }), "Report");
  assert.equal(rowAction({ result: "", result_state: "open" }), "Report");
  assert.equal(rowAction({ result: "no_report", result_state: "pending" }), "Report");
  assert.equal(rowAction({ result: "attacker_win", result_state: "pending" }), "Review");
  assert.equal(rowAction({ result: "defender_win", result_state: "applied" }), "Review");
  assert.equal(rowAction({ result: "draw", result_state: "disputed" }), "Review");
  assert.equal(rowAction({ result: "no_show", result_state: "pending" }), "Review");
  assert.equal(rowAction({ result: "unable_to_schedule", result_state: "applied" }), "Review");
  assert.equal(rowAction({ result: "no_report", result_state: "applied" }), "Review");
});

test("players always get the section; admins only when they command a force", () => {
  const forces = [{ force_id: 1, player_id: 5 }];
  assert.equal(showSection("player", 5, forces), true);
  assert.equal(showSection("player", null, []), true);
  assert.equal(showSection("visitor", 5, forces), false);
  assert.equal(showSection(undefined, null, forces), false);
  assert.equal(showSection("campaign_admin", null, forces), false);
  assert.equal(showSection("campaign_admin", 9, forces), false);
  assert.equal(showSection("campaign_admin", 5, forces), true);
});

test("the battles page leads with your battles and renames Edit to Report", () => {
  const games = fs.readFileSync(path.join(ROOT, "games.html"), "utf8");
  assert.match(games, /<script src="js\/your-battles\.js"><\/script>/);
  assert.match(games, /id="your-battles" class="your-battles" hidden/);
  assert.match(games, />Your battles</);
  assert.match(games, /You have no battles yet\./);
  assert.match(games, /YourBattles\.showSection\(SH\.role, playerId, forces\)/);
  assert.match(games, /const liftOut = showMine && SH\.role === "player"/);
  assert.match(games, /YourBattles\.sortYourBattles\(/);
  assert.match(games, /section\.hidden = true/);
  assert.match(games, /const action = YourBattles\.rowAction\(g\)/);
  assert.match(games, /aria-label="\$\{action\} battle #\$\{id\}" title="\$\{action\}">\$\{action\}/);
  assert.match(games, /\$\{YourBattles\.rowAction\(g\)\} Battle #\$\{g\.game_id\}/);
  const list = functionBody(games, "render");
  assert.match(list, /reportButton\(g\)/);
  assert.match(games, /Battle #\$\{esc\(g\.game_id\)\}/);
  assert.doesNotMatch(games, /Edit Battle/);
  assert.doesNotMatch(games, />Edit</);

  const card = functionBody(games, "yourBattleCard");
  assert.match(card, /<dt>System<\/dt>/);
  assert.match(card, /<dt>Opponent<\/dt>/);
  assert.match(card, /<dt>Status<\/dt>/);
  assert.match(card, /<dt>Result<\/dt>/);
  assert.match(card, /reportButton\(g\)/);
  assert.doesNotMatch(card, /\.notes|contact|player_name|realName|invite/);
  assert.match(games, /html\[data-theme="journal-tactica"\] \.your-battles-title/);
});
