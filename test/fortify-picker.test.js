"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { controllerOf, durabilityOf, fortifySystems, fortifyPickerState } = require("../js/fortify-systems.js");

const loyal = { player_id: 1, allegiance: "Loyalist" };
const other = { player_id: 2, allegiance: "Loyalist" };
const traitor = { player_id: 3, allegiance: "Traitor" };

function sys(id, name, loyalScore, traitorScore, durability, controller) {
  return {
    sys_id: id,
    sys_name: name,
    sys_loyal: loyalScore,
    sys_traitor: traitorScore,
    sys_controller: controller,
    sys_durability: durability
  };
}

const systems = [
  sys(2, "North Hold", 4, 1, 5, "Loyalist"),
  sys(2, "North Hold duplicate", 4, 1, 5, "Loyalist"),
  sys(3, "East Hold", 2, 0, 5, "Loyalist"),
  sys(4, "South Hold", 2, 6, 6, "Traitor"),
  sys(5, "Tied Hold", 1, 1, 4, "Loyalist"),
  sys(7, "High Hold", 5, 2, 10, "Loyalist"),
  sys(8, "Open Hold", 3, 0, null, "Loyalist"),
  sys(9, "Nine Hold", 3, 0, 9, "Loyalist")
];

const forces = [
  { force_id: 1, player_id: 1, status: "active", sys_id: 2 },
  { force_id: 2, player_id: 1, status: "active", sys_id: 2 },
  { force_id: 3, player_id: 1, status: "destroyed", sys_id: 8 },
  { force_id: 4, player_id: 1, status: "active", sys_id: 4 },
  { force_id: 5, player_id: 1, status: "active", sys_id: 7 },
  { force_id: 7, player_id: 2, status: "active", sys_id: 3 },
  { force_id: 8, player_id: 3, status: "active", sys_id: 2 },
  { force_id: 9, player_id: 1, status: "active", sys_id: "9" }
];

test("fortify picker keeps only allegiance-controlled systems under durability 10 with that player's active force", () => {
  assert.equal(controllerOf(systems[0]), "Loyalist");
  assert.equal(controllerOf(systems[3]), "Traitor");
  assert.equal(controllerOf(systems[4]), "Contested");
  assert.equal(durabilityOf({ sys_durability: null }), 5);
  assert.equal(durabilityOf({ sys_durability: "" }), 5);
  assert.equal(durabilityOf({ sys_durability: 10 }), 10);

  const choices = fortifySystems(systems, forces, loyal).map((row) => row.sys_id);
  assert.deepEqual(choices, [2, 9]);

  const state = fortifyPickerState(systems, forces, loyal, "player");
  assert.equal(state.disabled, false);
  assert.deepEqual(state.systems.map((row) => row.sys_id), [2, 9]);
  assert.equal(state.reason, "");

  const empty = fortifyPickerState(systems, forces, { player_id: 8, allegiance: "Loyalist" }, "player");
  assert.equal(empty.disabled, true);
  assert.equal(empty.optionLabel, "No system to fortify");
  assert.match(empty.reason, /active force in an allegiance-controlled system with durability under 10/);

  const adminWaiting = fortifyPickerState(systems, forces, null, "campaign_admin");
  assert.equal(adminWaiting.disabled, true);
  assert.equal(adminWaiting.optionLabel, "Select a player");

  const adminForOther = fortifyPickerState(systems, forces, other, "campaign_admin");
  assert.deepEqual(adminForOther.systems.map((row) => row.sys_id), [3]);

  const adminForTraitor = fortifyPickerState(systems, forces, traitor, "campaign_admin");
  assert.deepEqual(adminForTraitor.systems.map((row) => row.sys_id), []);
  assert.match(adminForTraitor.reason, /That player needs an active force/);

  const needsSide = fortifyPickerState(systems, forces, { player_id: 1, allegiance: "needs side" }, "player");
  assert.equal(needsSide.disabled, true);
  assert.match(needsSide.reason, /Loyalist or Traitor/);
});

test("forces page fortify picker uses the shared filter instead of every system", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "forces.html"), "utf8");
  assert.match(html, /js\/fortify-systems\.js/);
  assert.match(html, /id="act-fortify-player"/);
  assert.match(html, /FortifySystems\.fortifyPickerState\(/);
  assert.match(html, /extra\.player_id = Number\(actor\.player_id\)/);
  assert.match(html, /extra\.spend = false/);
  assert.doesNotMatch(html, /getElementById\("act-fortify-sys"\),\s*systemsLive/);
});
