"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");

function extractFunction(source, name) {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0, "missing " + name);
  let depth = 0;
  let started = false;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") {
      depth += 1;
      started = true;
    } else if (ch === "}") {
      depth -= 1;
      if (started && depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail("unclosed " + name);
}

test("a date with no time is midnight in the local zone, and phase logs collapse by default", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const names = [
    "resultLabel",
    "localDeadlineInput",
    "deadlineInstant",
    "deadlineFields",
    "actionPhase",
    "phaseActionEntries",
    "readPhaseLogOpen",
    "phaseLogIsOpen"
  ];
  const src = names.map((name) => extractFunction(html, name)).join("\n");
  const helpers = new Function(src + "\nreturn { deadlineInstant, deadlineFields, phaseActionEntries, actionPhase, phaseLogIsOpen, readPhaseLogOpen };")();

  const midnight = new Date(2026, 5, 1, 0, 0, 0, 0).toISOString();
  assert.equal(helpers.deadlineInstant("2026-06-01", ""), midnight);
  assert.equal(helpers.deadlineInstant("2026-06-01", "00:00"), midnight);
  assert.equal(helpers.deadlineInstant("2026-06-01", "00:00:00"), midnight);
  assert.equal(helpers.deadlineInstant("2026-06-01", "15:45"), new Date(2026, 5, 1, 15, 45, 0, 0).toISOString());
  assert.equal(helpers.deadlineInstant("", "00:00"), null);
  assert.equal(helpers.deadlineInstant("06/01/2026", "00:00"), null);
  assert.equal(helpers.deadlineInstant("2026-06-01", "noon"), null);

  const fields = helpers.deadlineFields(midnight);
  assert.equal(fields.date, "2026-06-01");
  assert.equal(fields.time, "00:00");
  assert.deepEqual(helpers.deadlineFields(""), { date: "", time: "00:00" });
  assert.deepEqual(helpers.deadlineFields(null), { date: "", time: "00:00" });

  assert.equal(helpers.phaseLogIsOpen("Battles", "Battles"), true);
  assert.equal(helpers.phaseLogIsOpen("Logistics", "Battles"), false);
  assert.equal(helpers.phaseLogIsOpen("Muster", "Battles"), false);
  const previous = global.localStorage;
  global.localStorage = {
    getItem() {
      return JSON.stringify({ Logistics: true, Battles: false });
    }
  };
  try {
    assert.equal(helpers.phaseLogIsOpen("Logistics", "Battles"), true);
    assert.equal(helpers.phaseLogIsOpen("Battles", "Battles"), false);
    assert.equal(helpers.phaseLogIsOpen("Movement", "Battles"), false);
  } finally {
    if (previous === undefined) delete global.localStorage;
    else global.localStorage = previous;
  }

  const grouped = helpers.phaseActionEntries({
    turn: 3,
    phase: "Battles",
    phase_log: [
      {
        at: "2026-10-01T00:00:00.000Z",
        from: { turn: 3, phase: "Logistics" },
        to: { turn: 3, phase: "Movement" },
        notes: ["Advanced to Movement phase"]
      },
      {
        at: "2026-09-01T00:00:00.000Z",
        from: { turn: 2, phase: "Battles" },
        to: { turn: 3, phase: "Logistics" },
        notes: ["Started turn 3"]
      }
    ]
  }, {
    actionRows: [{
      display_name: "Commander",
      log: [
        { at: "2026-10-08T04:18:55.809Z", note: "Fortify Mezoa", remaining: 1 },
        { at: "2026-10-08T04:19:10.493Z", note: "Move force 12 → Bretz", remaining: 0 },
        { phase: "Logistics", note: "Reinforce force 3 in Aeolus" }
      ]
    }],
    games: [
      {
        game_id: 17,
        turn: 3,
        mission: "Onslaught",
        sys_id: 4,
        result: "attacker_win",
        notes: "secret-note",
        attacker_list: "List text stays off the log"
      },
      { game_id: 9, turn: 2, mission: "Old fight", sys_id: 4, result: "draw" }
    ],
    systems: [{ sys_id: 4, sys_name: "Mezoa" }],
    forces: [{ force_id: 12, force_name: "14th Grand Battalion", dest_sys_id: 8, status: "active", sys_id: 4 }]
  });
  assert.equal(grouped.current, "Battles");
  assert.equal(grouped.groups.Muster.length, 0);
  assert.equal(grouped.groups.Logistics.length, 3);
  assert.equal(grouped.groups.Logistics[0].text, "Advanced to Movement phase");
  assert.match(grouped.groups.Logistics[1].text, /^Commander — Fortify Mezoa$/);
  assert.match(grouped.groups.Logistics[2].text, /Reinforce force 3 in Aeolus/);
  assert.equal(grouped.groups.Movement.length, 1);
  assert.match(grouped.groups.Movement[0].text, /Move force 12/);
  assert.equal(grouped.groups.Movement[0].text.includes("14th"), false);
  assert.equal(grouped.groups.Battles.length, 1);
  assert.equal(grouped.groups.Battles[0].text, "Battle #17 · Onslaught at Mezoa · Attacker win");
  const dumped = JSON.stringify(grouped);
  assert.equal(dumped.includes("secret-note"), false);
  assert.equal(dumped.includes("List text stays off the log"), false);
  assert.equal(dumped.includes("Started turn 3"), false);
  assert.equal(dumped.includes("Old fight"), false);

  const visitor = helpers.phaseActionEntries({ turn: 3, phase: "Movement", phase_log: [
    { at: "2026-10-02T00:00:00.000Z", from: { turn: 3, phase: "Logistics" }, to: { turn: 3, phase: "Movement" }, notes: ["Advanced to Movement phase"] }
  ] }, {
    forces: [{ force_id: 12, force_name: "14th Grand Battalion", dest_sys_id: 8, status: "active" }],
    systems: [{ sys_id: 8, sys_name: "Bretz" }],
    games: [{ game_id: 17, turn: 3, mission: "Onslaught", sys_id: 4, result: "attacker_win" }],
    showPendingMoves: false
  });
  assert.equal(visitor.current, "Movement");
  assert.equal(visitor.groups.Movement.length, 0);
  assert.equal(visitor.groups.Logistics[0].text, "Advanced to Movement phase");
  assert.equal(visitor.groups.Battles.length, 1);
  assert.equal(JSON.stringify(visitor).includes("ordered to"), false);
  assert.equal(JSON.stringify(visitor).includes("Bretz"), false);
  const signedInMoves = helpers.phaseActionEntries({ turn: 3, phase: "Movement", phase_log: [] }, {
    forces: [{ force_id: 12, force_name: "14th Grand Battalion", dest_sys_id: 8, status: "active" }],
    systems: [{ sys_id: 8, sys_name: "Bretz" }],
    showPendingMoves: true
  });
  assert.equal(signedInMoves.groups.Movement.length, 1);
  assert.equal(signedInMoves.groups.Movement[0].text, "14th Grand Battalion ordered to Bretz");
  assert.equal(helpers.actionPhase({ note: "Hold refunds the move for force 4" }), "Movement");
  assert.equal(helpers.actionPhase({ note: "Generate Force (1/2) at Mezoa" }), "Logistics");

  assert.match(html, /id="phase-action-log"/);
  assert.match(html, /<details class="phase-log-section/);
  assert.match(html, /<summary>/);
  assert.match(html, /sh-phase-log-open/);
  assert.match(html, /phase-log-name/);
  assert.match(html, /phase-log-count/);
  assert.match(html, /No actions recorded\./);
  assert.match(html, /id="phase-ends-date"/);
  assert.match(html, /type="date"/);
  assert.match(html, /id="phase-ends-time"/);
  assert.match(html, /type="time"/);
  assert.match(html, /value="00:00"/);
  assert.match(html, /A date alone is midnight \(00:00\)/);
  assert.match(html, /if \(time && !String\(time\.value \|\| ""\)\.trim\(\)\) time\.value = "00:00"/);
  assert.doesNotMatch(html, /datetime-local/);
  assert.doesNotMatch(html, /id="phase-ends-at"/);
  assert.doesNotMatch(html, /data-theme="journal-tactica"/);
  const journal = fs.readFileSync(path.join(ROOT, "css", "journal-layout.css"), "utf8");
  assert.match(journal, /html\[data-theme="journal-tactica"\] \.phase-log-section summary/);
  assert.match(journal, /html\[data-theme="journal-tactica"\] \.deadline-field input/);
  const builder = extractFunction(html, "phaseActionEntries");
  assert.doesNotMatch(builder, /warlord_name|player_name|invite_code|\.contact|game\.notes/);
  const loader = extractFunction(html, "loadPhaseActionRows");
  assert.match(loader, /!SH\.isLoggedIn\(\)/);
  assert.match(loader, /actionsStatus/);
  assert.doesNotMatch(loader, /player_name|warlord_name|invite/);
  assert.match(html, /showPendingMoves: !!\(window\.SH && SH\.isLoggedIn\(\)\)/);
});

const ADMIN_PW = "test-admin-pw-123";

function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-moves-"));
  const port = 29000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      DATA_DIR: dataDir,
      CAMPAIGN_ADMIN_PASSWORD: ADMIN_PW,
      CAMPAIGN_ADMIN_FORCE_PASSWORD: "1",
      TRUST_PROXY: ""
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let log = "";
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server did not start\n" + log)), 8000);
    const onData = (chunk) => {
      log += chunk;
      if (log.includes("Health:")) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server exited " + code + "\n" + log));
    });
  });
  return {
    base: "http://127.0.0.1:" + port,
    ready,
    stop() {
      return new Promise((resolve) => {
        child.removeAllListeners("exit");
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 2000);
      });
    }
  };
}

async function api(ctx, token, method, pathname, body) {
  const headers = { "Content-Type": "application/json", "X-SH-Request": "1" };
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(ctx.base + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, text };
}

test("a signed-out read omits pending moves, and a signed-in read still has them", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const adminLogin = await api(ctx, null, "POST", "/api/auth/login", { login: "admin", password: ADMIN_PW });
    assert.equal(adminLogin.status, 200, adminLogin.text);
    const admin = adminLogin.json.token;
    const invite = await api(ctx, admin, "POST", "/api/auth/invites", { note: "move-visibility" });
    assert.equal(invite.status, 201, invite.text);
    const signup = await api(ctx, null, "POST", "/api/auth/signup", {
      invite_code: invite.json.invite.code,
      login: "move_loyal",
      password: "botpass-xyz",
      player_name: "move_loyal",
      display_name: "move_loyal",
      allegiance: "Loyalist",
      start_sys_id: 2
    });
    assert.equal(signup.status, 201, signup.text);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/reset", { confirm: "RESET" })).status, 200);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/begin", {})).status, 200);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Movement", turn: 1 })).status, 200);
    const forces = (await api(ctx, signup.json.token, "GET", "/api/forces")).json;
    const mine = forces.find((force) => force.player_id === signup.json.player_id && force.status === "active");
    assert.ok(mine);
    const moved = await api(ctx, signup.json.token, "POST", "/api/actions/move", {
      force_id: mine.force_id,
      dest_sys_id: 1
    });
    assert.equal(moved.status, 200, moved.text);
    assert.equal(moved.json.force.dest_sys_id, 1);

    const anon = await api(ctx, null, "GET", "/api/public/forces");
    assert.equal(anon.status, 200, anon.text);
    assert.equal(anon.text.includes('"dest_sys_id"'), false);
    assert.ok(anon.json.every((force) => !Object.prototype.hasOwnProperty.call(force, "dest_sys_id")));
    const anonOwn = anon.json.find((force) => force.force_id === mine.force_id);
    assert.ok(anonOwn);
    assert.equal(anonOwn.force_name, mine.force_name);
    assert.equal(anonOwn.sys_id, mine.sys_id);

    for (const pathName of ["/api/public/meta", "/api/public/games", "/api/public/systems", "/api/public/players", "/api/public/counts", "/api/meta", "/api/games", "/api/systems"]) {
      const res = await api(ctx, null, "GET", pathName);
      assert.equal(res.status, 200, pathName + " " + res.text);
      assert.equal(res.text.includes('"dest_sys_id"'), false, pathName);
    }
    const meta = await api(ctx, null, "GET", "/api/public/meta");
    assert.ok(Array.isArray(meta.json.phase_log) && meta.json.phase_log.length > 0);
    assert.match(JSON.stringify(meta.json.phase_log), /Began the campaign|Logistics/);
    const games = await api(ctx, null, "GET", "/api/public/games");
    assert.ok(Array.isArray(games.json));

    const locked = await api(ctx, null, "GET", "/api/forces");
    assert.equal(locked.status, 401);
    assert.equal(locked.text.includes('"dest_sys_id"'), false);

    for (const token of [signup.json.token, admin]) {
      const pub = await api(ctx, token, "GET", "/api/public/forces");
      assert.equal(pub.status, 200, pub.text);
      const row = pub.json.find((force) => force.force_id === mine.force_id);
      assert.ok(row);
      assert.equal(row.dest_sys_id, 1);
      const full = await api(ctx, token, "GET", "/api/forces/" + mine.force_id);
      assert.equal(full.status, 200, full.text);
      assert.equal(full.json.dest_sys_id, 1);
    }
  } finally {
    await ctx.stop();
  }
});
