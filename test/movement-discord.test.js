"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");
const ADMIN_PW = "test-admin-pw-123";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startWebhook() {
  const posts = [];
  const options = { status: 204, delayMs: 0, hang: false };
  const sockets = new Set();
  const held = new Set();
  function finish(res, status) {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(status);
    res.end();
  }
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        body = { raw: Buffer.concat(chunks).toString("utf8") };
      }
      posts.push(body);
      if (options.hang) {
        held.add(res);
        return;
      }
      const status = options.status || 204;
      const delayMs = options.delayMs || 0;
      setTimeout(() => finish(res, status), delayMs);
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        posts,
        url: "http://127.0.0.1:" + addr.port + "/api/webhooks/test/hook",
        setStatus(code) {
          options.status = code;
        },
        setHang(on) {
          options.hang = !!on;
        },
        release() {
          const status = options.status || 204;
          for (const res of Array.from(held)) {
            held.delete(res);
            finish(res, status);
          }
        },
        stop() {
          sockets.forEach((socket) => socket.destroy());
          return new Promise((done) => server.close(() => done()));
        }
      });
    });
  });
}

function holdDailyNudge() {
  const now = new Date();
  const later = now.getUTCHours() * 60 + now.getUTCMinutes() + 90;
  if (later < 24 * 60) {
    const h = String(Math.floor(later / 60)).padStart(2, "0");
    const m = String(later % 60).padStart(2, "0");
    return { tz: "UTC", time: h + ":" + m };
  }
  return { tz: "Pacific/Kiritimati", time: "18:00" };
}

function startServer(options = {}) {
  const dataDir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), "hh-move-discord-"));
  const port = 34000 + Math.floor(Math.random() * 20000);
  const held = holdDailyNudge();
  const env = {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: String(port),
    DATA_DIR: dataDir,
    CAMPAIGN_ADMIN_PASSWORD: ADMIN_PW,
    CAMPAIGN_ADMIN_FORCE_PASSWORD: "1",
    TRUST_PROXY: "",
    AUTO_ADVANCE_INTERVAL_MS: String(options.intervalMs == null ? 60000 : options.intervalMs),
    DISCORD_CAMPAIGN_WEBHOOK: options.webhook || "",
    DISCORD_WEBHOOK_TIMEOUT_MS: options.timeoutMs == null ? "" : String(options.timeoutMs),
    PUBLIC_BASE_URL: options.publicBaseUrl == null ? "" : String(options.publicBaseUrl),
    DISCORD_DAILY_NUDGE_TIME: held.time,
    DISCORD_DAILY_NUDGE_TZ: held.tz
  };
  delete env.DISCORD_CLOCK_MS;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env,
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
    dataDir,
    ready,
    log() {
      return log;
    },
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

async function api(ctx, token, method, pathname, body, extraHeaders) {
  const headers = { "Content-Type": "application/json", "X-SH-Request": "1", ...(extraHeaders || {}) };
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

async function adminToken(ctx) {
  const login = await api(ctx, null, "POST", "/api/auth/login", { login: "admin", password: ADMIN_PW });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  return login.json.token;
}

async function signup(ctx, admin, name, allegiance, start) {
  const inv = await api(ctx, admin, "POST", "/api/auth/invites", { note: name });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  const res = await api(ctx, null, "POST", "/api/auth/signup", {
    invite_code: inv.json.invite.code,
    login: name,
    password: "botpass-xyz",
    player_name: "Real " + name,
    display_name: "Shown " + name,
    contact: name + "@example.com",
    allegiance,
    start_sys_id: start,
    notes: "player-note-" + name
  });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return { token: res.json.token, player_id: res.json.player_id, name };
}

async function waitFor(fn, timeout = 4000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = fn();
    if (last) return last;
    await sleep(20);
  }
  throw new Error("timed out: " + JSON.stringify(last));
}

function officialMovementPosts(hook) {
  return hook.posts.filter((post) => {
    const content = post.content || "";
    return content.includes("Movement concluded") && !content.startsWith("**Preview**");
  });
}

async function toMovement(ctx, admin) {
  assert.equal((await api(ctx, admin, "POST", "/api/campaign/reset", { confirm: "RESET" })).status, 200);
  const begun = await api(ctx, admin, "POST", "/api/campaign/begin", {});
  assert.equal(begun.status, 200, JSON.stringify(begun.json));
  const moved = await api(ctx, admin, "POST", "/api/campaign/advance", {});
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  assert.equal(moved.json.to.phase, "Movement");
}

function forcesFor(list, playerId) {
  return list
    .filter((force) => force.player_id === playerId && force.status === "active")
    .sort((a, b) => a.force_id - b.force_id);
}

test("ending Movement posts one summary and a second advance of that turn does not", async () => {
  const hook = await startWebhook();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-move-once-"));
  const ctx = startServer({
    webhook: hook.url,
    dataDir,
    publicBaseUrl: "https://campaign.example"
  });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "loyal_mover", "Loyalist", 2);
    const traitor = await signup(ctx, admin, "traitor_mover", "Traitor", 4);
    assert.equal(
      (await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
        display_name: "Shown loyal_mover",
        discord_user_id: "111111111111111111"
      })).status,
      200
    );
    await toMovement(ctx, admin);
    const forces = (await api(ctx, admin, "GET", "/api/forces")).json;
    const loyalForces = forcesFor(forces, loyal.player_id);
    const traitorForces = forcesFor(forces, traitor.player_id);
    assert.equal(loyalForces.length, 2);
    assert.equal(traitorForces.length, 2);
    assert.equal(loyalForces[0].sys_id, 2);
    assert.equal(traitorForces[0].sys_id, 4);
    for (const [force, name, legion] of [
      [loyalForces[0], "Raven Guard Spear", "XIX Raven Guard"],
      [loyalForces[1], "Held Garrison", "XIX Raven Guard"],
      [traitorForces[0], "Ironfire", "IV Iron Warriors"],
      [traitorForces[1], "Siege Cadre", "IV Iron Warriors"]
    ]) {
      const named = await api(ctx, admin, "PUT", "/api/forces/" + force.force_id, {
        force_name: name,
        legion,
        notes: "CANARY-NOTE"
      });
      assert.equal(named.status, 200, JSON.stringify(named.json));
    }
    assert.equal(
      (await api(ctx, loyal.token, "POST", "/api/actions/move", {
        force_id: loyalForces[0].force_id,
        dest_sys_id: 1
      })).status,
      200
    );
    assert.equal(
      (await api(ctx, traitor.token, "POST", "/api/actions/move", {
        force_id: traitorForces[0].force_id,
        dest_sys_id: 1
      })).status,
      200
    );
    assert.equal(
      (await api(ctx, traitor.token, "POST", "/api/actions/move", {
        force_id: traitorForces[1].force_id,
        dest_sys_id: 7
      })).status,
      200
    );

    const advanced = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(advanced.status, 200, JSON.stringify(advanced.json));
    assert.equal(advanced.json.to.phase, "Battles");
    assert.ok(advanced.json.log.some((line) => /Queued the movement summary/.test(line)));
    await waitFor(() => officialMovementPosts(hook).length >= 1);
    const post = officialMovementPosts(hook)[0];
    assert.match(post.content, /\*\*Turn 1 — Movement concluded\*\*/);
    assert.match(post.content, /• Ironfire \(IV Iron Warriors\): Mezoa → Ajale Sector — contested, battle likely/);
    assert.match(post.content, /• Raven Guard Spear \(XIX Raven Guard\): Aeolus → Ajale Sector — contested, battle likely/);
    assert.match(post.content, /• Siege Cadre \(IV Iron Warriors\): Mezoa → Bretz — enemy-held/);
    assert.match(post.content, /• Ajale Sector — Loyalist 1, Traitor 1 — contested, battle likely/);
    assert.match(post.content, /• Bretz — Loyalist 0, Traitor 1 — enemy-held/);
    assert.match(post.content, /Map: https:\/\/campaign\.example\/campaign_map\.html/);
    assert.equal(post.content.includes("Shown loyal_mover"), false);
    assert.equal(post.content.includes("Real loyal_mover"), false);
    assert.equal(post.content.includes("Real traitor_mover"), false);
    assert.equal(post.content.includes("loyal_mover@example.com"), false);
    assert.equal(post.content.includes("CANARY-NOTE"), false);
    assert.equal(post.content.includes("player-note-"), false);
    assert.equal(post.content.includes("111111111111111111"), false);
    assert.equal(post.content.includes("Held Garrison"), false);
    assert.deepEqual(post.allowed_mentions, { parse: [], users: [] });
    const meta = (await api(ctx, admin, "GET", "/api/meta")).json;
    assert.equal(meta.movement_summary_posted_turn, 1);
    const pub = await api(ctx, null, "GET", "/api/public/meta");
    assert.equal(Object.prototype.hasOwnProperty.call(pub.json, "movement_summary_posted_turn"), false);
    assert.equal(officialMovementPosts(hook).length, 1);

    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Movement", turn: 1 })).status, 200);
    const againMove = await api(ctx, admin, "POST", "/api/actions/move", {
      force_id: loyalForces[0].force_id,
      dest_sys_id: 4,
      spend: false
    });
    assert.equal(againMove.status, 200, JSON.stringify(againMove.json));
    const again = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.equal(again.json.to.phase, "Battles");
    assert.ok(again.json.log.some((line) => /already posted/.test(line)));
    await sleep(400);
    assert.equal(officialMovementPosts(hook).length, 1);
    const parked = (await api(ctx, admin, "GET", "/api/forces")).json.find((force) => force.force_id === loyalForces[0].force_id);
    assert.equal(parked.sys_id, 4);
    assert.equal(parked.dest_sys_id, null);
  } finally {
    await ctx.stop();
  }

  const restarted = startServer({
    webhook: hook.url,
    dataDir,
    publicBaseUrl: "https://campaign.example"
  });
  try {
    await restarted.ready;
    await sleep(500);
    assert.equal(officialMovementPosts(hook).length, 1);
    const admin = await adminToken(restarted);
    assert.equal((await api(restarted, admin, "GET", "/api/meta")).json.movement_summary_posted_turn, 1);
    assert.equal(
      (await api(restarted, admin, "POST", "/api/campaign/set-phase", { phase: "Movement", turn: 2 })).status,
      200
    );
    const forces = (await api(restarted, admin, "GET", "/api/forces")).json;
    const spear = forces.find((force) => force.force_name === "Raven Guard Spear");
    assert.ok(spear);
    assert.equal(
      (await api(restarted, admin, "POST", "/api/actions/move", {
        force_id: spear.force_id,
        dest_sys_id: 1,
        spend: false
      })).status,
      200
    );
    const turn2 = await api(restarted, admin, "POST", "/api/campaign/advance", {});
    assert.equal(turn2.status, 200, JSON.stringify(turn2.json));
    assert.equal(turn2.json.to.turn, 2);
    assert.equal(turn2.json.to.phase, "Battles");
    await waitFor(() => officialMovementPosts(hook).length >= 2);
    assert.equal(officialMovementPosts(hook).length, 2);
    assert.match(officialMovementPosts(hook)[1].content, /\*\*Turn 2 — Movement concluded\*\*/);
    assert.match(officialMovementPosts(hook)[1].content, /Raven Guard Spear \(XIX Raven Guard\): Mezoa → Ajale Sector — contested/);
    assert.equal((await api(restarted, admin, "GET", "/api/meta")).json.movement_summary_posted_turn, 2);
  } finally {
    await restarted.stop();
    await hook.stop();
  }
});

test("an unset campaign webhook skips the movement summary and still advances", async () => {
  const ctx = startServer({ webhook: "" });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "quiet_loyal", "Loyalist", 2);
    await signup(ctx, admin, "quiet_traitor", "Traitor", 4);
    await toMovement(ctx, admin);
    const force = forcesFor((await api(ctx, admin, "GET", "/api/forces")).json, loyal.player_id)[0];
    assert.equal(
      (await api(ctx, loyal.token, "POST", "/api/actions/move", {
        force_id: force.force_id,
        dest_sys_id: 1
      })).status,
      200
    );
    const advanced = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(advanced.status, 200, JSON.stringify(advanced.json));
    assert.equal(advanced.json.to.phase, "Battles");
    assert.ok(advanced.json.log.some((line) => line === "Movement summary skipped: DISCORD_CAMPAIGN_WEBHOOK is unset"));
    await waitFor(() => ctx.log().includes("Movement summary skipped: DISCORD_CAMPAIGN_WEBHOOK is unset (turn 1)"));
    const saved = (await api(ctx, admin, "GET", "/api/forces")).json.find((row) => row.force_id === force.force_id);
    assert.equal(saved.sys_id, 1);
    assert.equal(saved.dest_sys_id, null);
    assert.equal((await api(ctx, admin, "GET", "/api/meta")).json.movement_summary_posted_turn, 1);
    const pub = await api(ctx, null, "GET", "/api/public/meta");
    assert.equal(Object.prototype.hasOwnProperty.call(pub.json, "movement_summary_posted_turn"), false);
  } finally {
    await ctx.stop();
  }
});

test("a Discord failure does not block the movement advance or undo the moves", async () => {
  const hook = await startWebhook();
  hook.setStatus(500);
  const ctx = startServer({ webhook: hook.url, timeoutMs: 2000 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "fail_loyal", "Loyalist", 2);
    await signup(ctx, admin, "fail_traitor", "Traitor", 4);
    await toMovement(ctx, admin);
    const force = forcesFor((await api(ctx, admin, "GET", "/api/forces")).json, loyal.player_id)[0];
    assert.equal(
      (await api(ctx, loyal.token, "POST", "/api/actions/move", {
        force_id: force.force_id,
        dest_sys_id: 1
      })).status,
      200
    );
    const advanced = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(advanced.status, 200, JSON.stringify(advanced.json));
    assert.equal(advanced.json.to.phase, "Battles");
    const saved = (await api(ctx, admin, "GET", "/api/forces")).json.find((row) => row.force_id === force.force_id);
    assert.equal(saved.sys_id, 1);
    assert.equal(saved.dest_sys_id, null);
    assert.equal((await api(ctx, admin, "GET", "/api/campaign/status")).json.phase, "Battles");
    assert.equal((await api(ctx, admin, "GET", "/api/meta")).json.movement_summary_posted_turn, 1);
    await waitFor(() => ctx.log().includes("Discord campaign webhook returned 500"));
    await waitFor(() => hook.posts.some((post) => /Movement concluded/.test(post.content || "")));
    const stayed = await api(ctx, admin, "GET", "/api/campaign/status");
    assert.equal(stayed.json.phase, "Battles");
    assert.equal(stayed.json.turn, 1);
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("a hung movement webhook times out without leaving Battles or reverting the move", async () => {
  const hook = await startWebhook();
  hook.setHang(true);
  const ctx = startServer({ webhook: hook.url, timeoutMs: 200 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "hang_loyal", "Loyalist", 2);
    await signup(ctx, admin, "hang_traitor", "Traitor", 4);
    await toMovement(ctx, admin);
    const force = forcesFor((await api(ctx, admin, "GET", "/api/forces")).json, loyal.player_id)[0];
    assert.equal(
      (await api(ctx, loyal.token, "POST", "/api/actions/move", {
        force_id: force.force_id,
        dest_sys_id: 1
      })).status,
      200
    );
    const advanced = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(advanced.status, 200, JSON.stringify(advanced.json));
    assert.equal(advanced.json.to.phase, "Battles");
    const during = (await api(ctx, admin, "GET", "/api/forces")).json.find((row) => row.force_id === force.force_id);
    assert.equal(during.sys_id, 1);
    await waitFor(() => /Discord campaign webhook failed/.test(ctx.log()), 8000);
    const status = await api(ctx, admin, "GET", "/api/campaign/status");
    assert.equal(status.json.phase, "Battles");
    const after = (await api(ctx, admin, "GET", "/api/forces")).json.find((row) => row.force_id === force.force_id);
    assert.equal(after.sys_id, 1);
    assert.equal(after.dest_sys_id, null);
  } finally {
    hook.release();
    await ctx.stop();
    await hook.stop();
  }
});

test("movement preview is admin-only, checks CSRF, and does not consume the turn", async () => {
  const hook = await startWebhook();
  const ctx = startServer({ webhook: hook.url, publicBaseUrl: "https://campaign.example" });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "preview_loyal", "Loyalist", 2);
    await signup(ctx, admin, "preview_traitor", "Traitor", 4);
    await toMovement(ctx, admin);
    const force = forcesFor((await api(ctx, admin, "GET", "/api/forces")).json, loyal.player_id)[0];
    const named = await api(ctx, admin, "PUT", "/api/forces/" + force.force_id, {
      force_name: "Raven Guard Spear",
      legion: "XIX Raven Guard",
      notes: "CANARY-NOTE"
    });
    assert.equal(named.status, 200, JSON.stringify(named.json));
    assert.equal(
      (await api(ctx, loyal.token, "POST", "/api/actions/move", {
        force_id: force.force_id,
        dest_sys_id: 1
      })).status,
      200
    );

    const denied = await api(ctx, loyal.token, "POST", "/api/campaign/movement-summary", {});
    assert.equal(denied.status, 403);
    const anon = await api(ctx, null, "POST", "/api/campaign/movement-summary", {});
    assert.equal(anon.status, 401);

    const login = await fetch(ctx.base + "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ login: "admin", password: ADMIN_PW })
    });
    assert.equal(login.status, 200);
    const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
    const blocked = await fetch(ctx.base + "/api/campaign/movement-summary", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({})
    });
    assert.equal(blocked.status, 403);
    const blockedBody = await blocked.json();
    assert.match(blockedBody.error, /Write blocked/);

    const preview = await api(ctx, admin, "POST", "/api/campaign/movement-summary", {});
    assert.equal(preview.status, 200, JSON.stringify(preview.json));
    assert.equal(preview.json.sent, false);
    assert.match(preview.json.content, /Raven Guard Spear \(XIX Raven Guard\): Aeolus → Ajale Sector — contested/);
    assert.equal(preview.json.content.includes("CANARY-NOTE"), false);
    assert.equal(preview.json.content.includes("Shown preview_loyal"), false);
    assert.equal(preview.json.content.includes("**Preview**"), false);
    const pending = (await api(ctx, admin, "GET", "/api/forces")).json.find((row) => row.force_id === force.force_id);
    assert.equal(pending.dest_sys_id, 1);
    assert.equal((await api(ctx, admin, "GET", "/api/meta")).json.movement_summary_posted_turn, undefined);

    const sent = await api(ctx, admin, "POST", "/api/campaign/movement-summary", { send: true });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    assert.equal(sent.json.sent, true);
    await waitFor(() => hook.posts.some((post) => /not the official end-of-Movement post/.test(post.content || "")));
    const previewPost = hook.posts.find((post) => /not the official end-of-Movement post/.test(post.content || ""));
    assert.match(previewPost.content, /Movement concluded/);
    assert.equal((await api(ctx, admin, "GET", "/api/meta")).json.movement_summary_posted_turn, undefined);
    assert.equal(pending.sys_id, (await api(ctx, admin, "GET", "/api/forces")).json.find((row) => row.force_id === force.force_id).sys_id);

    const advanced = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(advanced.status, 200, JSON.stringify(advanced.json));
    await waitFor(() => officialMovementPosts(hook).length >= 1);
    assert.equal(officialMovementPosts(hook).length, 1);
    assert.equal(officialMovementPosts(hook)[0].content.startsWith("**Preview**"), false);
    assert.equal((await api(ctx, admin, "GET", "/api/meta")).json.movement_summary_posted_turn, 1);

    const page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    assert.match(page, /Preview movement post/);
    assert.match(page, /Send movement preview/);
    const client = fs.readFileSync(path.join(ROOT, "js/api.js"), "utf8");
    assert.match(client, /\/api\/campaign\/movement-summary/);
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});
