"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");
const ADMIN_PW = "test-admin-pw-123";
const AEOLUS = 2;
const MARINAS = 3;

function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-fortify-"));
  const port = 28000 + Math.floor(Math.random() * 20000);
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
  return { status: res.status, json };
}

async function adminToken(ctx) {
  const res = await api(ctx, null, "POST", "/api/auth/login", { login: "admin", password: ADMIN_PW });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json.token;
}

async function inviteAndSignup(ctx, admin, name, allegiance, start) {
  const inv = await api(ctx, admin, "POST", "/api/auth/invites", { note: name });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  const res = await api(ctx, null, "POST", "/api/auth/signup", {
    invite_code: inv.json.invite.code,
    login: name,
    password: "botpass-xyz",
    player_name: name,
    display_name: name,
    allegiance,
    start_sys_id: start
  });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return { token: res.json.token, player_id: res.json.player_id };
}

function durability(systems, sysId) {
  const sys = systems.find((s) => Number(s.sys_id) === sysId);
  assert.ok(sys, "missing system " + sysId);
  return Number(sys.sys_durability);
}

test("fortify requires the player's own active force, and admin may skip that check", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await inviteAndSignup(ctx, admin, "fort_loyal", "Loyalist", AEOLUS);
    const traitor = await inviteAndSignup(ctx, admin, "fort_traitor", "Traitor", 4);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/reset", { confirm: "RESET" })).status, 200);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/begin", {})).status, 200);

    const forces = (await api(ctx, admin, "GET", "/api/forces")).json;
    const loyalForces = forces.filter((f) => f.player_id === loyal.player_id);
    const traitorForce = forces.find((f) => f.player_id === traitor.player_id);
    assert.equal(loyalForces.length, 2);
    assert.ok(loyalForces.every((f) => Number(f.sys_id) === AEOLUS && f.status === "active"));

    const absent = await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: MARINAS });
    assert.equal(absent.status, 400, JSON.stringify(absent.json));
    assert.match(absent.json.error, /active force/);
    assert.equal(durability((await api(ctx, admin, "GET", "/api/systems")).json, MARINAS), 5);

    assert.equal(
      (await api(ctx, admin, "PUT", "/api/forces/" + traitorForce.force_id, { sys_id: MARINAS })).status,
      200
    );
    const opposed = await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: MARINAS });
    assert.equal(opposed.status, 400, JSON.stringify(opposed.json));
    assert.match(opposed.json.error, /active force/);

    const present = await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: AEOLUS });
    assert.equal(present.status, 200, JSON.stringify(present.json));
    assert.equal(present.json.system.sys_durability, 6);

    for (const force of loyalForces) {
      const destroyed = await api(ctx, admin, "PUT", "/api/forces/" + force.force_id, { status: "destroyed" });
      assert.equal(destroyed.status, 200, JSON.stringify(destroyed.json));
    }
    const inactive = await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: AEOLUS });
    assert.equal(inactive.status, 400, JSON.stringify(inactive.json));
    assert.match(inactive.json.error, /active force/);
    assert.equal(durability((await api(ctx, admin, "GET", "/api/systems")).json, AEOLUS), 6);

    const override = await api(ctx, admin, "POST", "/api/actions/fortify", {
      sys_id: MARINAS,
      player_id: loyal.player_id,
      spend: false
    });
    assert.equal(override.status, 200, JSON.stringify(override.json));
    assert.equal(override.json.system.sys_durability, 6);
  } finally {
    await ctx.stop();
  }
});

test("fortify rules name the own-force requirement and the map disables it", () => {
  const rulesMd = fs.readFileSync(path.join(ROOT, "campaign_rules.md"), "utf8");
  const rulesHtml = fs.readFileSync(path.join(ROOT, "rules.html"), "utf8");
  const server = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  const map = fs.readFileSync(path.join(ROOT, "js/map.js"), "utf8");

  assert.match(
    rulesMd,
    /Fortify:[\s\S]*own active Forces present in that system \(added as part of web app build\)/
  );
  assert.match(
    rulesHtml,
    /name">Fortify<\/div>[\s\S]*own active Forces in the system\./
  );
  assert.doesNotMatch(rulesHtml, /added as part of web app build/);
  assert.match(server, /campaign_rules\.md \(Logistics\): Fortify requires one of the acting player's own/);
  assert.match(server, /active forces in the system \(added as part of web app build\)/);
  assert.match(server, /if \(!present && auth\.account\.role !== "campaign_admin"\)/);
  assert.doesNotMatch(server, /judgment call|sensible; rules imply/);
  assert.match(map, /isAdmin \? mine\.length : own\.length/);
  assert.match(map, /fortify\.disabled = true/);
  assert.match(map, /Fortify needs one of your active forces in this system/);
  assert.match(server, /function fortifySysId\(value\)/);
  assert.match(server, /actingId is the player this request resolved to/);
});

test("fortify rejects the wrong system, junk ids, and a non-admin actor override", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await inviteAndSignup(ctx, admin, "gate_loyal", "Loyalist", AEOLUS);
    const other = await inviteAndSignup(ctx, admin, "gate_other", "Loyalist", MARINAS);
    const traitor = await inviteAndSignup(ctx, admin, "gate_traitor", "Traitor", 4);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/reset", { confirm: "RESET" })).status, 200);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/begin", {})).status, 200);

    const forces = (await api(ctx, admin, "GET", "/api/forces")).json;
    const loyalForce = forces.find((f) => f.player_id === loyal.player_id);
    const traitorForce = forces.find((f) => f.player_id === traitor.player_id);
    assert.ok(loyalForce);
    assert.ok(traitorForce);

    async function dur(sysId) {
      return durability((await api(ctx, admin, "GET", "/api/systems")).json, sysId);
    }
    async function remaining() {
      const status = await api(ctx, loyal.token, "GET", "/api/actions/status");
      assert.equal(status.status, 200, JSON.stringify(status.json));
      return status.json.actions_remaining;
    }

    assert.equal(await dur(AEOLUS), 5);
    assert.equal(await remaining(), 2);

    for (const sysId of ["2", -1, [2], 2.5, true, null, { sys_id: 2 }]) {
      const junk = await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: sysId });
      assert.equal(junk.status, 400, JSON.stringify({ sysId, body: junk.json }));
      assert.match(junk.json.error, /positive whole number/);
    }
    assert.equal(await dur(AEOLUS), 5);
    assert.equal(await remaining(), 2);

    const onlyOther = await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: MARINAS });
    assert.equal(onlyOther.status, 400, JSON.stringify(onlyOther.json));
    assert.match(onlyOther.json.error, /active force/);
    assert.equal(await dur(MARINAS), 5);

    const pretendedRole = await api(ctx, loyal.token, "POST", "/api/actions/fortify", {
      sys_id: MARINAS,
      role: "campaign_admin"
    });
    assert.equal(pretendedRole.status, 400, JSON.stringify(pretendedRole.json));
    assert.match(pretendedRole.json.error, /active force/);

    const spoofed = [
      { player_id: other.player_id, sys_id: AEOLUS },
      { player_id: other.player_id, sys_id: MARINAS },
      { actor: { player_id: other.player_id }, sys_id: MARINAS },
      { actor_id: traitor.player_id, sys_id: 4 },
      { acting_as: other.player_id, sys_id: MARINAS }
    ];
    for (const body of spoofed) {
      const denied = await api(ctx, loyal.token, "POST", "/api/actions/fortify", body);
      assert.equal(denied.status, 403, JSON.stringify({ body, response: denied.json }));
      assert.match(denied.json.error, /Fortify as yourself/);
    }
    assert.equal(await dur(AEOLUS), 5);
    assert.equal(await dur(MARINAS), 5);
    assert.equal(await remaining(), 2);

    assert.equal((await api(ctx, admin, "PUT", "/api/forces/" + loyalForce.force_id, { sys_id: 4 })).status, 200);
    const opposed = await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: 4 });
    assert.equal(opposed.status, 400, JSON.stringify(opposed.json));
    assert.match(opposed.json.error, /Traitor/);
    assert.equal(await dur(4), 6);
    assert.equal((await api(ctx, admin, "PUT", "/api/forces/" + loyalForce.force_id, { sys_id: AEOLUS })).status, 200);

    assert.equal((await api(ctx, admin, "PUT", "/api/forces/" + traitorForce.force_id, { sys_id: AEOLUS })).status, 200);
    const present = await api(ctx, loyal.token, "POST", "/api/actions/fortify", {
      sys_id: AEOLUS,
      player_id: loyal.player_id
    });
    assert.equal(present.status, 200, JSON.stringify(present.json));
    assert.equal(present.json.system.sys_durability, 6);
    assert.equal(present.json.actions_remaining, 1);
    assert.equal(await remaining(), 1);

    assert.equal((await api(ctx, admin, "PUT", "/api/systems/" + AEOLUS, { sys_durability: 10 })).status, 200);
    const capped = await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: AEOLUS });
    assert.equal(capped.status, 400, JSON.stringify(capped.json));
    assert.match(capped.json.error, /maximum durability \(10\)/);
    assert.equal(await dur(AEOLUS), 10);
    assert.equal(await remaining(), 1);

    assert.equal((await api(ctx, admin, "PUT", "/api/systems/" + AEOLUS, { sys_durability: 9 })).status, 200);
    const stillSpends = await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: AEOLUS, spend: false });
    assert.equal(stillSpends.status, 200, JSON.stringify(stillSpends.json));
    assert.equal(stillSpends.json.actions_remaining, 0);
    assert.equal(await dur(AEOLUS), 10);

    const budget = await api(ctx, admin, "POST", "/api/actions/fortify", {
      sys_id: MARINAS,
      player_id: loyal.player_id
    });
    assert.equal(budget.status, 409, JSON.stringify(budget.json));
    assert.match(budget.json.error, /No actions remaining/);
    assert.equal(await dur(MARINAS), 5);

    const override = await api(ctx, admin, "POST", "/api/actions/fortify", {
      sys_id: MARINAS,
      player_id: loyal.player_id,
      spend: false
    });
    assert.equal(override.status, 200, JSON.stringify(override.json));
    assert.equal(override.json.system.sys_durability, 6);
    assert.equal(await remaining(), 0);

    const adminOpposed = await api(ctx, admin, "POST", "/api/actions/fortify", {
      sys_id: 4,
      player_id: loyal.player_id,
      spend: false
    });
    assert.equal(adminOpposed.status, 400, JSON.stringify(adminOpposed.json));
    assert.match(adminOpposed.json.error, /Traitor/);

    assert.equal((await api(ctx, admin, "PUT", "/api/systems/" + MARINAS, { sys_durability: 10 })).status, 200);
    const adminCapped = await api(ctx, admin, "POST", "/api/actions/fortify", {
      sys_id: MARINAS,
      player_id: loyal.player_id,
      spend: false
    });
    assert.equal(adminCapped.status, 400, JSON.stringify(adminCapped.json));
    assert.match(adminCapped.json.error, /maximum durability \(10\)/);

    for (const playerId of [[loyal.player_id], -1, 1.5, "nope", true]) {
      const badActor = await api(ctx, admin, "POST", "/api/actions/fortify", {
        sys_id: AEOLUS,
        player_id: playerId,
        spend: false
      });
      assert.equal(badActor.status, 400, JSON.stringify({ playerId, body: badActor.json }));
      assert.match(badActor.json.error, /positive whole number/);
    }

    const backupDenied = await api(ctx, loyal.token, "GET", "/api/admin/backup");
    assert.equal(backupDenied.status, 403);
    const backup = (await api(ctx, admin, "GET", "/api/admin/backup")).json;
    const bag = backup.meta.player_actions[String(loyal.player_id)];
    assert.equal(bag.turn, 1);
    assert.equal(bag.used, 2);
    const notes = bag.log.map((entry) => entry.note);
    assert.deepEqual(notes.filter((note) => note.startsWith("Fortify ")), ["Fortify Aeolus", "Fortify Aeolus"]);
    assert.equal(notes.some((note) => note === "Fortify Marinas"), false);
    for (const entry of bag.log) {
      assert.equal(entry.phase, "Logistics");
      assert.equal(typeof entry.at, "string");
      assert.equal(typeof entry.remaining, "number");
      assert.equal(Object.prototype.hasOwnProperty.call(entry, "sys_id"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(entry, "player_id"), false);
    }
    const aeolus = backup.systems.find((row) => Number(row.sys_id) === AEOLUS);
    const stillThere = backup.forces.some(
      (force) =>
        Number(force.player_id) === loyal.player_id &&
        Number(force.sys_id) === AEOLUS &&
        force.status === "active"
    );
    assert.equal(aeolus.sys_name, "Aeolus");
    assert.equal(stillThere, true);
  } finally {
    await ctx.stop();
  }
});
