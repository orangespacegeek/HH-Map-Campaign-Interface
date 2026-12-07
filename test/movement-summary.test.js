"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildMovementSummaryDiscord,
  collectMovementReport,
  movementMapUrl,
  movementSummaryPostedTurn
} = require("../server.js");

function projectMoves(forces) {
  return forces.map((force) => {
    if (!force || force.status !== "active") return force;
    if (force.dest_sys_id == null || force.dest_sys_id === "") return force;
    return { ...force, sys_id: Number(force.dest_sys_id), dest_sys_id: null };
  });
}

function summarise(before, systems, turn, mapUrl) {
  const report = collectMovementReport(before, projectMoves(before), systems, turn);
  return buildMovementSummaryDiscord(report, mapUrl || "");
}

const SAMPLE_SYSTEMS = [
  { sys_id: 2, sys_name: "Aeolus", sys_loyal: 4, sys_traitor: 1, sys_controller: "Loyalist" },
  { sys_id: 1, sys_name: "Ajale Sector", sys_loyal: 3, sys_traitor: 3, sys_controller: "Contested" },
  { sys_id: 4, sys_name: "Mezoa", sys_loyal: 2, sys_traitor: 6, sys_controller: "Traitor" },
  { sys_id: 7, sys_name: "Bretz", sys_loyal: 5, sys_traitor: 2, sys_controller: "Loyalist" },
  { sys_id: 5, sys_name: "Electris", sys_loyal: 1, sys_traitor: 1, sys_controller: "Contested" }
];

function sampleForces() {
  return [
    {
      force_id: 1,
      force_name: "Raven Guard Spear",
      legion: "XIX Raven Guard",
      allegiance: "Loyalist",
      status: "active",
      sys_id: 2,
      dest_sys_id: 1,
      player_name: "Rob",
      warlord_name: "Corax",
      notes: "private note for Rob",
      contact: "rob@example.com"
    },
    {
      force_id: 2,
      force_name: "Ironfire",
      legion: "IV Iron Warriors",
      allegiance: "Traitor",
      status: "active",
      sys_id: 4,
      dest_sys_id: 1,
      discord_user_id: "111111111111111111"
    },
    {
      force_id: 3,
      force_name: "Siege Cadre",
      legion: "IV Iron Warriors",
      allegiance: "Traitor",
      status: "active",
      sys_id: 4,
      dest_sys_id: 7
    },
    {
      force_id: 4,
      force_name: "Held Garrison",
      legion: "XIX Raven Guard",
      allegiance: "Loyalist",
      status: "active",
      sys_id: 2,
      dest_sys_id: null
    },
    {
      force_id: 5,
      force_name: "Outriders",
      legion: "XIII Ultramarines",
      allegiance: "Loyalist",
      status: "active",
      sys_id: 2,
      dest_sys_id: 5
    },
    {
      force_id: 6,
      force_name: "Broken Cadre",
      legion: "IV Iron Warriors",
      allegiance: "Traitor",
      status: "destroyed",
      sys_id: 4,
      dest_sys_id: 7,
      notes: "destroyed-secret"
    }
  ];
}

const SAMPLE_MESSAGE = [
  "**Turn 3 — Movement concluded**",
  "",
  "Major movements:",
  "• Ironfire (IV Iron Warriors): Mezoa → Ajale Sector — contested, battle likely",
  "• Raven Guard Spear (XIX Raven Guard): Aeolus → Ajale Sector — contested, battle likely",
  "• Siege Cadre (IV Iron Warriors): Mezoa → Bretz — enemy-held",
  "• Outriders (XIII Ultramarines): Aeolus → Electris — contested",
  "",
  "Contested systems:",
  "• Ajale Sector — Loyalist 1, Traitor 1 — contested, battle likely",
  "• Bretz — Loyalist 0, Traitor 1 — enemy-held",
  "• Electris — Loyalist 1, Traitor 0 — contested",
  "",
  "Map: https://campaign.example/campaign_map.html"
].join("\n");

test("movement summary flags contested and enemy-held moves and counts meetings", () => {
  const message = summarise(sampleForces(), SAMPLE_SYSTEMS, 3, "https://campaign.example/campaign_map.html");
  assert.equal(message.mentions.length, 0);
  assert.equal(message.content, SAMPLE_MESSAGE);
  assert.equal(message.content.includes("Rob"), false);
  assert.equal(message.content.includes("Corax"), false);
  assert.equal(message.content.includes("private note"), false);
  assert.equal(message.content.includes("rob@example.com"), false);
  assert.equal(message.content.includes("111111111111111111"), false);
  assert.equal(message.content.includes("destroyed-secret"), false);
  assert.equal(message.content.includes("Broken Cadre"), false);
  assert.equal(message.content.includes("Held Garrison"), false);
  assert.equal(message.content.includes("<@"), false);
  assert.equal(message.content.includes("@everyone"), false);
});

test("a phase with no moves still says so, and an existing meeting is counted", () => {
  const forces = [
    {
      force_id: 1,
      force_name: "Spear",
      legion: "XIX Raven Guard",
      allegiance: "Loyalist",
      status: "active",
      sys_id: 1,
      dest_sys_id: null,
      notes: "stay-secret"
    },
    {
      force_id: 2,
      force_name: "Ironfire",
      legion: "IV Iron Warriors",
      allegiance: "Traitor",
      status: "active",
      sys_id: 1,
      dest_sys_id: ""
    }
  ];
  const message = summarise(forces, SAMPLE_SYSTEMS, 4, "");
  assert.equal(
    message.content,
    [
      "**Turn 4 — Movement concluded**",
      "",
      "No forces changed systems.",
      "",
      "Contested systems:",
      "• Ajale Sector — Loyalist 1, Traitor 1 — contested, battle likely"
    ].join("\n")
  );
  assert.equal(message.content.includes("Map:"), false);
  assert.equal(message.content.includes("stay-secret"), false);
  assert.equal(message.content.includes("Spear"), false);
});

test("movement lines cap at 15 with an and-N-more line", () => {
  const systems = [
    { sys_id: 1, sys_name: "Home", sys_controller: "Traitor" },
    { sys_id: 2, sys_name: "Enemy", sys_controller: "Loyalist" }
  ];
  const forces = [];
  for (let n = 1; n <= 16; n++) {
    forces.push({
      force_id: n,
      force_name: "Force " + String(n).padStart(2, "0"),
      legion: "Legion",
      allegiance: "Traitor",
      status: "active",
      sys_id: 1,
      dest_sys_id: 2
    });
  }
  const message = summarise(forces, systems, 2, "");
  const movesHeader = message.content.indexOf("Major movements:");
  const systemsHeader = message.content.indexOf("Contested systems:");
  const moves = message.content.slice(movesHeader, systemsHeader);
  const bullets = moves.split("\n").filter((line) => line.startsWith("• "));
  assert.equal(bullets.length, 15);
  assert.match(moves, /and 1 more/);
  assert.equal(moves.includes("Force 16"), false);
  assert.equal(moves.includes("Force 15"), true);
  assert.match(bullets[0], /enemy-held/);
  assert.match(message.content, /• Enemy — Loyalist 0, Traitor 16 — enemy-held/);
  assert.ok(message.content.length <= 2000);
});

test("a long movement list stays within one Discord message", () => {
  const systems = [
    { sys_id: 1, sys_name: "H".repeat(40), sys_controller: "Traitor" },
    { sys_id: 2, sys_name: "E".repeat(40), sys_controller: "Loyalist" }
  ];
  const forces = [];
  for (let n = 1; n <= 30; n++) {
    forces.push({
      force_id: n,
      force_name: "N".repeat(80) + String(n).padStart(2, "0"),
      legion: "L".repeat(60),
      allegiance: "Traitor",
      status: "active",
      sys_id: 1,
      dest_sys_id: 2
    });
  }
  const message = summarise(forces, systems, 9, "https://campaign.example/campaign_map.html");
  assert.ok(message.content.length <= 1900, String(message.content.length));
  assert.match(message.content, /Movement concluded/);
  assert.match(message.content, /and \d+ more/);
  const more = message.content.match(/and (\d+) more/g) || [];
  assert.ok(more.length >= 1);
  const hiddenMoves = Number(more[0].replace(/\D/g, ""));
  assert.ok(hiddenMoves > 15, more[0]);
});

test("force names cannot ping everyone or smuggle a mention", () => {
  const systems = [
    { sys_id: 1, sys_name: "Home", sys_controller: "Loyalist" },
    { sys_id: 2, sys_name: "@everyone", sys_controller: "Traitor" }
  ];
  const message = summarise(
    [
      {
        force_id: 1,
        force_name: "@everyone <@123> alert",
        legion: "@here",
        allegiance: "Loyalist",
        status: "active",
        sys_id: 1,
        dest_sys_id: 2
      }
    ],
    systems,
    1,
    ""
  );
  assert.equal(message.content.includes("@everyone"), false);
  assert.equal(message.content.includes("@here"), false);
  assert.equal(message.content.includes("<@"), false);
  assert.match(message.content, /@ everyone/);
  assert.match(message.content, /enemy-held/);
});

test("the movement summary marker matches the occupation marker rule", () => {
  assert.equal(movementSummaryPostedTurn(null), 0);
  assert.equal(movementSummaryPostedTurn({}), 0);
  assert.equal(movementSummaryPostedTurn({ movement_summary_posted_turn: 0 }), 0);
  assert.equal(movementSummaryPostedTurn({ movement_summary_posted_turn: "nope" }), 0);
  assert.equal(movementSummaryPostedTurn({ movement_summary_posted_turn: 2 }), 2);
  assert.equal(movementSummaryPostedTurn({ movement_summary_posted_turn: "4" }), 4);
});

test("PUBLIC_BASE_URL becomes a map link and a bad value is omitted", () => {
  const previous = process.env.PUBLIC_BASE_URL;
  try {
    delete process.env.PUBLIC_BASE_URL;
    assert.equal(movementMapUrl(), "");
    process.env.PUBLIC_BASE_URL = "https://campaign.example";
    assert.equal(movementMapUrl(), "https://campaign.example/campaign_map.html");
    process.env.PUBLIC_BASE_URL = "https://campaign.example/";
    assert.equal(movementMapUrl(), "https://campaign.example/campaign_map.html");
    process.env.PUBLIC_BASE_URL = "https://campaign.example/play";
    assert.equal(movementMapUrl(), "https://campaign.example/play/campaign_map.html");
    process.env.PUBLIC_BASE_URL = "https://campaign.example/campaign_map.html";
    assert.equal(movementMapUrl(), "https://campaign.example/campaign_map.html");
    process.env.PUBLIC_BASE_URL = "javascript:alert(1)";
    assert.equal(movementMapUrl(), "");
    process.env.PUBLIC_BASE_URL = "https://user:pass@campaign.example";
    assert.equal(movementMapUrl(), "");
    process.env.PUBLIC_BASE_URL = "not a url";
    assert.equal(movementMapUrl(), "");
  } finally {
    if (previous == null) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = previous;
  }
});
