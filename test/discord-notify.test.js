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
const LOYAL_ID = "111111111111111111";
const TRAITOR_ID = "222222222222222222";
const THIRD_ID = "333333333333333333";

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
        setDelay(ms) {
          options.delayMs = ms;
        },
        setHang(on) {
          options.hang = !!on;
        },
        pendingCount() {
          return held.size;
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
          return new Promise((done) => {
            server.close(() => done());
          });
        }
      });
    });
  });
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

// Keep the daily nudge from posting during tests that are not about it.
// Ninety minutes ahead in UTC stays later today; near UTC midnight, use a zone
// where this instant is still morning.
function holdDailyNudge(clockMs) {
  const now = new Date(clockMs == null ? Date.now() : Number(clockMs));
  const later = now.getUTCHours() * 60 + now.getUTCMinutes() + 90;
  if (later < 24 * 60) {
    return { tz: "UTC", time: pad2(Math.floor(later / 60)) + ":" + pad2(later % 60) };
  }
  return { tz: "Pacific/Kiritimati", time: "18:00" };
}

function nudgePosts(posts) {
  return posts.filter((post) => /battles still open/.test(post.content || ""));
}

function zonedDay(ms, timeZone) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hourCycle: "h23"
  });
  const parts = {};
  for (const part of fmt.formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  return parts.year + "-" + parts.month + "-" + parts.day;
}

async function restartServer(prev, options) {
  if (prev) await prev.stop();
  const next = startServer(options);
  try {
    await next.ready;
  } catch (err) {
    await next.stop();
    throw err;
  }
  return next;
}

function reminderPosts(posts, hours) {
  return posts.filter((post) => new RegExp("ends in under " + hours + " hours\\.").test(post.content || ""));
}

function startServer(options = {}) {
  const dataDir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), "hh-discord-"));
  const env = {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: "0",
    DATA_DIR: dataDir,
    CAMPAIGN_ADMIN_PASSWORD: ADMIN_PW,
    CAMPAIGN_ADMIN_FORCE_PASSWORD: "1",
    TRUST_PROXY: "",
    AUTO_ADVANCE_INTERVAL_MS: String(options.intervalMs == null ? 60000 : options.intervalMs),
    DISCORD_CAMPAIGN_WEBHOOK: options.webhook || "",
    DISCORD_WEBHOOK_TIMEOUT_MS: options.timeoutMs == null ? "" : String(options.timeoutMs)
  };
  delete env.DISCORD_CLOCK_MS;
  delete env.DISCORD_DAILY_NUDGE_TIME;
  delete env.DISCORD_DAILY_NUDGE_TZ;
  delete env.NODE_ENV;
  delete env.RENDER;
  if (options.clockMs != null) env.DISCORD_CLOCK_MS = String(options.clockMs);
  if (options.nudge === "default") {
    // Unset: 18:00 America/Los_Angeles.
  } else if (options.nudgeTime != null || options.nudgeTz != null) {
    if (options.nudgeTime != null) env.DISCORD_DAILY_NUDGE_TIME = String(options.nudgeTime);
    if (options.nudgeTz != null) env.DISCORD_DAILY_NUDGE_TZ = String(options.nudgeTz);
  } else {
    const hold = holdDailyNudge(options.clockMs);
    env.DISCORD_DAILY_NUDGE_TIME = hold.time;
    env.DISCORD_DAILY_NUDGE_TZ = hold.tz;
  }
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
  const ctx = {
    base: "",
    dataDir,
    ready: ready.then(() => {
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(log);
      if (!match) throw new Error("server did not report a port\n" + log);
      ctx.base = "http://127.0.0.1:" + match[1];
    }),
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
  return ctx;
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

async function adminToken(ctx) {
  const login = await api(ctx, null, "POST", "/api/auth/login", { login: "admin", password: ADMIN_PW });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  return login.json.token;
}

async function signup(ctx, admin, name, allegiance, start) {
  const inv = await api(ctx, admin, "POST", "/api/auth/invites", { note: name });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  const body = {
    invite_code: inv.json.invite.code,
    login: name,
    password: "botpass-xyz",
    player_name: name,
    display_name: name,
    allegiance
  };
  if (start != null) body.start_sys_id = start;
  const res = await api(ctx, null, "POST", "/api/auth/signup", body);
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
  throw new Error("timed out waiting for webhook: " + JSON.stringify(last));
}

async function waitForCount(mock, count, timeout = 4000) {
  await waitFor(() => mock.posts.length >= count, timeout);
}

async function waitForQuiet(mock, timeout = 4000) {
  const start = Date.now();
  let last = -1;
  let stableSince = Date.now();
  while (Date.now() - start < timeout) {
    if (mock.posts.length !== last) {
      last = mock.posts.length;
      stableSince = Date.now();
    } else if (last > 0 && Date.now() - stableSince >= 160) {
      return mock.posts.slice();
    }
    await sleep(20);
  }
  throw new Error("webhook did not settle at " + mock.posts.length);
}

function joined(posts) {
  return posts.map((post) => post.content || "").join("\n");
}

function assertMentionsClosed(post) {
  assert.deepEqual(post.allowed_mentions.parse, []);
  assert.ok(Array.isArray(post.allowed_mentions.users));
  const mentioned = [];
  const re = /<@(\d+)>/g;
  let match;
  while ((match = re.exec(post.content || ""))) mentioned.push(match[1]);
  mentioned.forEach((id) => {
    assert.ok(post.allowed_mentions.users.includes(id), post.content);
  });
  post.allowed_mentions.users.forEach((id) => {
    assert.ok((post.content || "").includes("<@" + id + ">"), JSON.stringify(post));
  });
  assert.equal(post.allowed_mentions.users.length, new Set(post.allowed_mentions.users).size);
}

test("a Discord user ID is optional, validated, and private", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "id_loyal", "Loyalist", 2);
    const traitor = await signup(ctx, admin, "id_traitor", "Traitor", 4);
    const shortId = await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
      display_name: "id_loyal",
      discord_user_id: "12345"
    });
    assert.equal(shortId.status, 400, JSON.stringify(shortId.json));
    const letters = await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
      display_name: "id_loyal",
      discord_user_id: "12345678901234567a"
    });
    assert.equal(letters.status, 400);
    const asNumber = await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
      display_name: "id_loyal",
      discord_user_id: 42
    });
    assert.equal(asNumber.status, 400);
    const saved = await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
      display_name: "id_loyal",
      discord_user_id: "  " + LOYAL_ID + "  "
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.discord_user_id, LOYAL_ID);

    const kept = await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
      display_name: "id_loyal",
      contact: "table"
    });
    assert.equal(kept.status, 200, JSON.stringify(kept.json));
    assert.equal(kept.json.discord_user_id, LOYAL_ID);

    const badAfter = await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
      display_name: "id_loyal",
      discord_user_id: "nope"
    });
    assert.equal(badAfter.status, 400);
    const still = await api(ctx, loyal.token, "GET", "/api/players/" + loyal.player_id);
    assert.equal(still.json.discord_user_id, LOYAL_ID);

    const me = await api(ctx, loyal.token, "GET", "/api/auth/me");
    assert.equal(me.json.player.discord_user_id, LOYAL_ID);

    const ownList = await api(ctx, loyal.token, "GET", "/api/players");
    const own = ownList.json.find((row) => row.player_id === loyal.player_id);
    const other = ownList.json.find((row) => row.player_id === traitor.player_id);
    assert.equal(own.discord_user_id, LOYAL_ID);
    assert.equal(Object.prototype.hasOwnProperty.call(other, "discord_user_id"), false);

    const seenByOther = await api(ctx, traitor.token, "GET", "/api/players/" + loyal.player_id);
    assert.equal(seenByOther.status, 200);
    assert.equal(Object.prototype.hasOwnProperty.call(seenByOther.json, "discord_user_id"), false);
    assert.equal(seenByOther.text.includes(LOYAL_ID), false);

    const pub = await api(ctx, null, "GET", "/api/public/players");
    assert.equal(pub.text.includes(LOYAL_ID), false);
    pub.json.forEach((row) => {
      assert.equal(Object.prototype.hasOwnProperty.call(row, "discord_user_id"), false);
    });

    const adminRow = await api(ctx, admin, "GET", "/api/players/" + loyal.player_id);
    assert.equal(adminRow.json.discord_user_id, LOYAL_ID);
    const adminSet = await api(ctx, admin, "PUT", "/api/players/" + traitor.player_id, {
      player_name: "id_traitor",
      display_name: "id_traitor",
      discord_user_id: TRAITOR_ID
    });
    assert.equal(adminSet.status, 200, JSON.stringify(adminSet.json));
    assert.equal(adminSet.json.discord_user_id, TRAITOR_ID);
    const adminClear = await api(ctx, admin, "PUT", "/api/players/" + traitor.player_id, {
      player_name: "id_traitor",
      display_name: "id_traitor",
      discord_user_id: ""
    });
    assert.equal(adminClear.status, 200, JSON.stringify(adminClear.json));
    assert.equal(adminClear.json.discord_user_id, null);

    const cleared = await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
      display_name: "id_loyal",
      discord_user_id: ""
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.discord_user_id, null);

    assert.equal((await api(ctx, admin, "POST", "/api/campaign/reset", { confirm: "RESET" })).status, 200);
    const roster = await api(ctx, admin, "GET", "/api/campaign/muster");
    assert.equal(roster.text.includes(LOYAL_ID), false);
    const actions = await api(ctx, admin, "GET", "/api/actions/players");
    assert.equal(actions.text.includes(TRAITOR_ID), false);

    const rules = fs.readFileSync(path.join(ROOT, "rules.html"), "utf8");
    const written = fs.readFileSync(path.join(ROOT, "campaign_rules.md"), "utf8");
    const deploy = fs.readFileSync(path.join(ROOT, "DEPLOY_RENDER.md"), "utf8");
    const blueprint = fs.readFileSync(path.join(ROOT, "render.yaml"), "utf8");
    assert.match(rules, /id="discord"/);
    assert.match(rules, /Discord user ID/);
    assert.doesNotMatch(rules, /added as part of web app build/);
    assert.match(written, /\*Discord\*[\s\S]*Discord user ID[\s\S]*\(added as part of web app build\)/);
    assert.match(deploy, /DISCORD_CAMPAIGN_WEBHOOK/);
    assert.match(deploy, /New Webhook/);
    assert.match(blueprint, /DISCORD_CAMPAIGN_WEBHOOK/);
    assert.match(blueprint, /key: DISCORD_CAMPAIGN_WEBHOOK\n\s+sync: false/);
    const account = fs.readFileSync(path.join(ROOT, "account.html"), "utf8");
    assert.match(account, /Developer Mode/);
    assert.match(account, /Copy User ID/);
    assert.match(account, /btn-discord-test|discord_user_id/);
    const dashboard = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    assert.match(dashboard, /Send test notification/);
  } finally {
    await ctx.stop();
  }
});

test("phase starts post the turn, phase, and deadline, and an unset webhook stays quiet", async () => {
  const hook = await startWebhook();
  const quiet = startServer();
  const ctx = startServer({ webhook: hook.url, intervalMs: 60000 });
  try {
    await quiet.ready;
    await ctx.ready;
    const admin = await adminToken(ctx);
    const quietAdmin = await adminToken(quiet);
    const jumped = await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Logistics", turn: 1 });
    assert.equal(jumped.status, 200, JSON.stringify(jumped.json));
    await sleep(200);
    assert.equal(hook.posts.length, 0);

    const manual = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(manual.status, 200, JSON.stringify(manual.json));
    assert.equal(manual.json.to.phase, "Movement");
    assert.equal(manual.text.includes("discord"), false);
    await waitForCount(hook, 1);
    assert.match(hook.posts[0].content, /\*\*Turn 1 — Movement\*\* has started\./);
    assert.match(hook.posts[0].content, /No deadline is set\./);
    assert.deepEqual(hook.posts[0].allowed_mentions, { parse: [], users: [] });

    const past = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", {
      phase_ends_at: "2020-01-01T00:00:00.000Z"
    });
    assert.equal(past.status, 200, JSON.stringify(past.json));
    assert.equal(past.json.advanced, true);
    assert.equal(past.json.phase, "Battles");
    await waitFor(() => hook.posts.some((post) => /Battles\*\* has started/.test(post.content || "")));
    const battlesPost = hook.posts.find((post) => /Battles\*\* has started/.test(post.content || ""));
    assert.match(battlesPost.content, /\*\*Turn 1 — Battles\*\* has started\./);
    assert.match(battlesPost.content, /No open battles\./);
    assert.match(battlesPost.content, /No deadline is set\./);
    assertMentionsClosed(battlesPost);
    const concluded = hook.posts.find((post) => /Movement concluded/.test(post.content || ""));
    assert.ok(concluded, joined(hook.posts));
    assert.match(concluded.content, /No forces changed systems\./);
    assert.equal(/Major movements:/.test(concluded.content), false);
    await waitForQuiet(hook);
    const posted = hook.posts.length;

    const quietAdvance = await api(quiet, quietAdmin, "POST", "/api/campaign/advance", {});
    assert.equal(quietAdvance.status, 200, JSON.stringify(quietAdvance.json));
    await sleep(250);
    assert.equal(hook.posts.length, posted);

    const missing = await api(quiet, quietAdmin, "POST", "/api/campaign/discord-test", {});
    assert.equal(missing.status, 400, JSON.stringify(missing.json));
    const denied = await api(ctx, null, "POST", "/api/campaign/discord-test", {});
    assert.equal(denied.status, 401);
  } finally {
    await ctx.stop();
    await quiet.stop();
    await hook.stop();
  }
});

test("all-actions auto-advance and Begin campaign post, including a Muster deadline", async () => {
  const hook = await startWebhook();
  const ctx = startServer({ webhook: hook.url, intervalMs: 60000 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "auto_loyal", "Loyalist", 2);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/reset", { confirm: "RESET" })).status, 200);
    const begun = await api(ctx, admin, "POST", "/api/campaign/begin", {});
    assert.equal(begun.status, 200, JSON.stringify(begun.json));
    assert.equal(begun.json.to.phase, "Logistics");
    await waitForCount(hook, 1);
    assert.match(hook.posts[0].content, /The campaign has begun\./);
    assert.match(hook.posts[0].content, /\*\*Turn 1 — Logistics\*\* has started\./);
    assert.match(hook.posts[0].content, /No deadline is set\./);

    assert.equal((await api(ctx, admin, "POST", "/api/campaign/auto-advance", { enabled: false })).status, 200);
    assert.equal((await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: 2 })).status, 200);
    assert.equal((await api(ctx, loyal.token, "POST", "/api/actions/fortify", { sys_id: 2 })).status, 200);
    const on = await api(ctx, admin, "POST", "/api/campaign/auto-advance", { enabled: true });
    assert.equal(on.status, 200, JSON.stringify(on.json));
    assert.equal(on.json.advanced, true);
    assert.equal(on.json.phase, "Movement");
    await waitForCount(hook, 2);
    assert.match(hook.posts[1].content, /\*\*Turn 1 — Movement\*\* has started\./);
    assert.match(hook.posts[1].content, /No deadline is set\./);

    assert.equal((await api(ctx, admin, "POST", "/api/campaign/reset", { confirm: "RESET" })).status, 200);
    const held = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", {
      phase_ends_at: "2020-01-01T00:00:00.000Z"
    });
    assert.equal(held.json.advanced, false);
    assert.equal(held.json.phase, "Muster");
    await sleep(200);
    assert.equal(hook.posts.length, 2);
    const muster = await api(ctx, admin, "POST", "/api/campaign/auto-advance", { muster: true });
    assert.equal(muster.status, 200, JSON.stringify(muster.json));
    assert.equal(muster.json.advanced, true);
    assert.equal(muster.json.phase, "Logistics");
    await waitForCount(hook, 3);
    assert.match(hook.posts[2].content, /The campaign has begun\./);
    assert.match(hook.posts[2].content, /\*\*Turn 1 — Logistics\*\* has started\./);
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("Battle phase lists open battles, and an admin-created battle posts on its own", async () => {
  const hook = await startWebhook();
  const ctx = startServer({ webhook: hook.url });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "pair_loyal", "Loyalist", 2);
    const traitor = await signup(ctx, admin, "pair_traitor", "Traitor", 2);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/reset", { confirm: "RESET" })).status, 200);
    assert.equal(
      (await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
        display_name: "pair_loyal",
        discord_user_id: LOYAL_ID
      })).status,
      200
    );
    const begun = await api(ctx, admin, "POST", "/api/campaign/begin", {});
    assert.equal(begun.status, 200, JSON.stringify(begun.json));
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/advance", {})).status, 200);
    const battles = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(battles.status, 200, JSON.stringify(battles.json));
    assert.equal(battles.json.to.phase, "Battles");
    assert.equal(battles.text.includes(LOYAL_ID), false);
    await waitForQuiet(hook);
    const startPost = hook.posts.find((post) => /Battles\*\* has started/.test(post.content));
    assert.ok(startPost, joined(hook.posts));
    assert.match(startPost.content, /No deadline is set\./);
    assert.match(startPost.content, /Open battles:/);
    const games = await api(ctx, admin, "GET", "/api/games");
    const forces = await api(ctx, admin, "GET", "/api/forces");
    const systems = await api(ctx, admin, "GET", "/api/systems");
    const players = await api(ctx, admin, "GET", "/api/players");
    const open = games.json.filter((game) => game.result_state === "open" && Number(game.turn) === 1);
    assert.ok(open.length >= 1, JSON.stringify(games.json));
    open.forEach((game) => {
      const tokenFor = (playerId, forceId) => {
        const player = players.json.find((row) => row.player_id === playerId);
        const force = forces.json.find((row) => row.force_id === forceId);
        const who = player.discord_user_id ? "<@" + player.discord_user_id + ">" : player.display_name;
        return who + " (" + player.allegiance + ", " + force.force_name + ")";
      };
      const system = systems.json.find((row) => row.sys_id === game.sys_id);
      const line =
        tokenFor(game.attacker_id, game.attacker_force_id) +
        " vs " +
        tokenFor(game.defender_id, game.defender_force_id) +
        " at " +
        system.sys_name;
      assert.ok(startPost.content.includes(line), line + "\n" + startPost.content);
    });
    assert.deepEqual(startPost.allowed_mentions.users, [LOYAL_ID]);
    assert.equal(startPost.content.includes("<@" + TRAITOR_ID + ">"), false);
    assert.match(startPost.content, /pair_traitor \(Traitor,/);
    assertMentionsClosed(startPost);

    const before = hook.posts.length;
    const created = await api(ctx, admin, "POST", "/api/games", {
      attacker_id: loyal.player_id,
      defender_id: traitor.player_id,
      attacker_force_id: open[0].attacker_force_id,
      defender_force_id: open[0].defender_force_id,
      sys_id: 3,
      turn: 1,
      result: "in_progress"
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    await waitForCount(hook, before + 1);
    const added = hook.posts[hook.posts.length - 1];
    assert.match(added.content, /A battle was added during \*\*Turn 1 — Battles\*\*\./);
    assert.match(added.content, /<@111111111111111111> \(Loyalist,/);
    assert.match(added.content, /pair_traitor \(Traitor,/);
    assert.match(added.content, / at /);
    assert.deepEqual(added.allowed_mentions, { parse: [], users: [LOYAL_ID] });
    const playerCreate = await api(ctx, loyal.token, "POST", "/api/games", {
      attacker_id: loyal.player_id,
      defender_id: traitor.player_id,
      attacker_force_id: open[0].attacker_force_id,
      defender_force_id: open[0].defender_force_id,
      sys_id: 5,
      turn: 1,
      result: "in_progress"
    });
    assert.notEqual(playerCreate.status, 201);
    await sleep(200);
    assert.equal(hook.posts.length, before + 1);
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("the 24h reminder is sent once per deadline and survives a restart", async () => {
  const hook = await startWebhook();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-discord-remind-"));
  const ctx = startServer({ webhook: hook.url, dataDir, intervalMs: 200 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const moved = await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Movement", turn: 2 });
    assert.equal(moved.status, 200);
    await sleep(250);
    assert.equal(hook.posts.length, 0);

    const later = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    const far = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: later });
    assert.equal(far.status, 200, JSON.stringify(far.json));
    assert.equal(far.json.advanced, false);
    await sleep(300);
    assert.equal(hook.posts.length, 0);

    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const near = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: soon });
    assert.equal(near.status, 200, JSON.stringify(near.json));
    const unix = Math.floor(Date.parse(near.json.phase_ends_at) / 1000);
    await waitForCount(hook, 1);
    assert.match(hook.posts[0].content, /\*\*Turn 2 — Movement\*\* ends in under 24 hours\./);
    assert.match(hook.posts[0].content, new RegExp("Deadline: <t:" + unix + ":F> \\(<t:" + unix + ":R>\\)"));
    assert.deepEqual(hook.posts[0].allowed_mentions, { parse: [], users: [] });
    const meta = JSON.parse(fs.readFileSync(path.join(dataDir, "meta.json"), "utf8"));
    assert.equal(meta.discord_deadline_reminder_key, "2|Movement|" + near.json.phase_ends_at);
    assert.equal(meta.discord_deadline_reminder_48h_key, undefined);
    const pub = await api(ctx, null, "GET", "/api/public/meta");
    assert.equal(Object.prototype.hasOwnProperty.call(pub.json, "discord_deadline_reminder_key"), false);

    await sleep(400);
    assert.equal(hook.posts.length, 1);

    const again = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString();
    const changed = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: again });
    assert.equal(changed.status, 200);
    await waitForCount(hook, 2);
    assert.match(hook.posts[1].content, /ends in under 24 hours/);
  } finally {
    await ctx.stop();
  }

  const restarted = startServer({ webhook: hook.url, dataDir, intervalMs: 200 });
  try {
    await restarted.ready;
    await sleep(500);
    assert.equal(hook.posts.length, 2);
  } finally {
    await restarted.stop();
    await hook.stop();
  }
});

test("a Battles reminder mentions only players with unreported battles", async () => {
  const hook = await startWebhook();
  const ctx = startServer({ webhook: hook.url, intervalMs: 200 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "ping_loyal", "Loyalist", 2);
    const traitor = await signup(ctx, admin, "ping_traitor", "Traitor", 4);
    const done = await signup(ctx, admin, "ping_done", "Loyalist", 5);
    for (const [player, id] of [
      [loyal, LOYAL_ID],
      [traitor, TRAITOR_ID],
      [done, THIRD_ID]
    ]) {
      const saved = await api(ctx, admin, "PUT", "/api/players/" + player.player_id, {
        player_name: player.name,
        display_name: player.name,
        discord_user_id: id
      });
      assert.equal(saved.status, 200, JSON.stringify(saved.json));
    }
    const forces = (await api(ctx, admin, "GET", "/api/forces")).json;
    function forceId(playerId) {
      const row = forces.find((force) => force.player_id === playerId && force.status !== "removed");
      assert.ok(row);
      return row.force_id;
    }
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Battles", turn: 1 })).status, 200);
    const open = await api(ctx, admin, "POST", "/api/games", {
      attacker_id: loyal.player_id,
      defender_id: traitor.player_id,
      attacker_force_id: forceId(loyal.player_id),
      defender_force_id: forceId(traitor.player_id),
      sys_id: 1,
      turn: 1,
      result: "in_progress"
    });
    assert.equal(open.status, 201, JSON.stringify(open.json));
    const reported = await api(ctx, admin, "POST", "/api/games", {
      attacker_id: done.player_id,
      defender_id: traitor.player_id,
      attacker_force_id: forceId(done.player_id),
      defender_force_id: forceId(traitor.player_id),
      sys_id: 6,
      turn: 1,
      result: "in_progress"
    });
    assert.equal(reported.status, 201, JSON.stringify(reported.json));
    const applied = await api(ctx, admin, "PUT", "/api/games/" + reported.json.game_id, {
      result: "attacker_win"
    });
    assert.equal(applied.status, 200, JSON.stringify(applied.json));
    assert.equal(applied.json.result_state, "applied");
    await waitForQuiet(hook);

    const soon = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
    const beforeReminder = hook.posts.length;
    const deadline = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: soon });
    assert.equal(deadline.status, 200, JSON.stringify(deadline.json));
    assert.equal(deadline.json.advanced, false);
    await waitForCount(hook, beforeReminder + 1);
    const reminder = hook.posts[hook.posts.length - 1];
    const loyalForce = forces.find((force) => force.player_id === loyal.player_id && force.status !== "removed");
    const traitorForce = forces.find((force) => force.player_id === traitor.player_id && force.status !== "removed");
    assert.match(reminder.content, /\*\*Turn 1 — Battles\*\* ends in under 24 hours\./);
    assert.match(reminder.content, /Unreported battles:/);
    assert.ok(reminder.content.includes("<@" + LOYAL_ID + "> (Loyalist, " + loyalForce.force_name + ")"));
    assert.ok(reminder.content.includes("<@" + TRAITOR_ID + "> (Traitor, " + traitorForce.force_name + ")"));
    const battleSystem = (await api(ctx, admin, "GET", "/api/systems")).json.find((row) => row.sys_id === 1);
    assert.ok(battleSystem && battleSystem.sys_name);
    assert.match(reminder.content, new RegExp(" at " + battleSystem.sys_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(reminder.content.includes("ping_done"), false);
    assert.equal(reminder.content.includes("<@" + THIRD_ID + ">"), false);
    assert.deepEqual(reminder.allowed_mentions.parse, []);
    assert.deepEqual(reminder.allowed_mentions.users.slice().sort(), [LOYAL_ID, TRAITOR_ID].sort());
    assertMentionsClosed(reminder);
    const count = hook.posts.length;
    await sleep(450);
    assert.equal(hook.posts.length, count);
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("long battle lists split at 2000 characters and mentions stay with their chunk", async () => {
  const hook = await startWebhook();
  const ctx = startServer({ webhook: hook.url });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "split_loyal", "Loyalist", 2);
    const traitor = await signup(ctx, admin, "split_traitor", "Traitor", 4);
    assert.equal(
      (await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
        display_name: "split_loyal",
        discord_user_id: LOYAL_ID
      })).status,
      200
    );
    assert.equal(
      (await api(ctx, traitor.token, "PUT", "/api/players/" + traitor.player_id, {
        display_name: "split_traitor",
        discord_user_id: TRAITOR_ID
      })).status,
      200
    );
    const forces = (await api(ctx, admin, "GET", "/api/forces")).json;
    const loyalForce = forces.find((force) => force.player_id === loyal.player_id);
    const traitorForce = forces.find((force) => force.player_id === traitor.player_id);
    const longLoyal = "L" + "a".repeat(89);
    const longTraitor = "T" + "b".repeat(89);
    assert.equal(
      (await api(ctx, admin, "PUT", "/api/forces/" + loyalForce.force_id, { force_name: longLoyal })).status,
      200
    );
    assert.equal(
      (await api(ctx, admin, "PUT", "/api/forces/" + traitorForce.force_id, { force_name: longTraitor })).status,
      200
    );
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/advance", {})).status, 200);
    await waitForCount(hook, 1);
    const systems = (await api(ctx, admin, "GET", "/api/systems")).json;
    for (const system of systems) {
      const created = await api(ctx, admin, "POST", "/api/games", {
        attacker_id: loyal.player_id,
        defender_id: traitor.player_id,
        attacker_force_id: loyalForce.force_id,
        defender_force_id: traitorForce.force_id,
        sys_id: system.sys_id,
        turn: 1,
        result: "in_progress"
      });
      assert.equal(created.status, 201, JSON.stringify(created.json));
    }
    await waitForQuiet(hook, 8000);
    const before = hook.posts.length;
    const advanced = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(advanced.status, 200, JSON.stringify(advanced.json));
    assert.equal(advanced.json.to.phase, "Battles");
    await waitFor(() => hook.posts.length >= before + 2, 8000);
    await waitForQuiet(hook, 8000);
    const chunks = hook.posts.slice(before);
    assert.ok(chunks.length >= 2, "expected a split, got " + chunks.length);
    chunks.forEach((post) => {
      assert.ok(post.content.length <= 2000, String(post.content.length));
      assertMentionsClosed(post);
    });
    const text = joined(chunks);
    assert.match(text, /Battles\*\* has started/);
    assert.match(text, /Open battles:/);
    systems.forEach((system) => {
      assert.ok(text.includes(" at " + system.sys_name), system.sys_name);
    });
    assert.ok(text.includes("<@" + LOYAL_ID + ">"));
    assert.ok(text.includes("<@" + TRAITOR_ID + ">"));
    const users = new Set(chunks.flatMap((post) => post.allowed_mentions.users));
    assert.deepEqual([...users].sort(), [LOYAL_ID, TRAITOR_ID].sort());
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("a webhook failure does not block or roll back a phase advance", async () => {
  const hook = await startWebhook();
  // Hold the Discord response. The advance must settle while that response is still unsent.
  hook.setHang(true);
  const ctx = startServer({ webhook: hook.url, timeoutMs: 20000 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    let advanced = null;
    const inflight = api(ctx, admin, "POST", "/api/campaign/advance", {}).then((result) => {
      advanced = result;
      return result;
    });
    await waitFor(() => advanced && hook.posts.length >= 1 && hook.pendingCount() >= 1, 15000);
    assert.equal(advanced.status, 200, JSON.stringify(advanced.json));
    assert.equal(advanced.json.to.phase, "Movement");
    assert.ok(hook.pendingCount() >= 1);
    hook.setHang(false);
    hook.release();
    await inflight;

    hook.setStatus(500);
    const next = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(next.status, 200, JSON.stringify(next.json));
    assert.equal(next.json.to.phase, "Battles");
    await waitFor(() => ctx.log().includes("Discord campaign webhook returned 500"));
    const stayed = await api(ctx, admin, "GET", "/api/campaign/status");
    assert.equal(stayed.json.phase, "Battles");
    assert.equal(stayed.json.turn, 1);

    const testPost = await api(ctx, admin, "POST", "/api/campaign/discord-test", {});
    assert.equal(testPost.status, 502, JSON.stringify(testPost.json));
    hook.setStatus(204);
    const ok = await api(ctx, admin, "POST", "/api/campaign/discord-test", {});
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    await waitFor(() => hook.posts.some((post) => /test notification/.test(post.content || "")));
    const testMessage = hook.posts.find((post) => /test notification/.test(post.content || ""));
    assert.deepEqual(testMessage.allowed_mentions, { parse: [], users: [] });
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("a hung webhook times out without leaving the new phase", async () => {
  const hook = await startWebhook();
  hook.setHang(true);
  const ctx = startServer({ webhook: hook.url, timeoutMs: 200 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const advanced = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(advanced.status, 200, JSON.stringify(advanced.json));
    assert.equal(advanced.json.to.phase, "Movement");
    await waitFor(() => /Discord campaign webhook failed/.test(ctx.log()), 8000);
    const status = await api(ctx, admin, "GET", "/api/campaign/status");
    assert.equal(status.json.phase, "Movement");
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("a non-Discord campaign webhook URL is ignored", async () => {
  const ctx = startServer({ webhook: "https://example.com/api/webhooks/1/secret" });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const advanced = await api(ctx, admin, "POST", "/api/campaign/advance", {});
    assert.equal(advanced.status, 200, JSON.stringify(advanced.json));
    assert.match(ctx.log(), /DISCORD_CAMPAIGN_WEBHOOK is set but is not a Discord webhook URL/);
    const testPost = await api(ctx, admin, "POST", "/api/campaign/discord-test", {});
    assert.equal(testPost.status, 400);
  } finally {
    await ctx.stop();
  }
});

async function nameForces(ctx, admin, loyal, traitor, done) {
  const bodies = [
    [loyal, LOYAL_ID, "canary@example.com"],
    [traitor, "", ""],
    [done, THIRD_ID, ""]
  ];
  for (const [player, discordId, contact] of bodies) {
    const saved = await api(ctx, player.token, "PUT", "/api/players/" + player.player_id, {
      display_name: player.name,
      discord_user_id: discordId,
      contact,
      notes: "CANARY-NOTE"
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
  }
  const forces = (await api(ctx, admin, "GET", "/api/forces")).json;
  function forceFor(playerId) {
    const row = forces.find((force) => force.player_id === playerId && force.status !== "removed");
    assert.ok(row, "missing force " + playerId);
    return row;
  }
  const loyalForce = forceFor(loyal.player_id);
  const traitorForce = forceFor(traitor.player_id);
  const doneForce = forceFor(done.player_id);
  assert.equal(
    (await api(ctx, admin, "PUT", "/api/forces/" + loyalForce.force_id, {
      force_name: "Loyal Spear",
      notes: "CANARY-FORCE-NOTE"
    })).status,
    200
  );
  assert.equal(
    (await api(ctx, admin, "PUT", "/api/forces/" + traitorForce.force_id, { force_name: "Traitor Siege" })).status,
    200
  );
  assert.equal(
    (await api(ctx, admin, "PUT", "/api/forces/" + doneForce.force_id, { force_name: "Done Garrison" })).status,
    200
  );
  loyalForce.force_name = "Loyal Spear";
  traitorForce.force_name = "Traitor Siege";
  doneForce.force_name = "Done Garrison";
  return { loyalForce, traitorForce, doneForce };
}

async function postBattle(ctx, admin, attacker, defender, attackerForce, defenderForce, sysId, turn) {
  const created = await api(ctx, admin, "POST", "/api/games", {
    attacker_id: attacker.player_id,
    defender_id: defender.player_id,
    attacker_force_id: attackerForce.force_id,
    defender_force_id: defenderForce.force_id,
    sys_id: sysId,
    turn: turn == null ? 1 : turn,
    result: "in_progress"
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return created.json;
}

test("the 48h reminder is sent once, and the 24h reminder still follows", async () => {
  const hook = await startWebhook();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-discord-48-"));
  const started = Date.now();
  const deadline = new Date(started + 30 * 60 * 60 * 1000).toISOString();
  let ctx = null;
  try {
    ctx = await restartServer(null, { webhook: hook.url, dataDir, intervalMs: 200, clockMs: started });
    const admin = await adminToken(ctx);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Movement", turn: 2 })).status, 200);
    const set = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: deadline });
    assert.equal(set.status, 200, JSON.stringify(set.json));
    assert.equal(set.json.advanced, false);
    await waitForCount(hook, 1);
    const unix = Math.floor(Date.parse(set.json.phase_ends_at) / 1000);
    assert.equal(reminderPosts(hook.posts, 48).length, 1);
    assert.equal(reminderPosts(hook.posts, 24).length, 0);
    assert.match(hook.posts[0].content, /\*\*Turn 2 — Movement\*\* ends in under 48 hours\./);
    assert.match(hook.posts[0].content, new RegExp("Deadline: <t:" + unix + ":F> \\(<t:" + unix + ":R>\\)"));
    assert.equal(/Unreported battles|Open battles|battles still open/.test(hook.posts[0].content), false);
    assert.deepEqual(hook.posts[0].allowed_mentions, { parse: [], users: [] });
    const meta = JSON.parse(fs.readFileSync(path.join(dataDir, "meta.json"), "utf8"));
    assert.equal(meta.discord_deadline_reminder_48h_key, "2|Movement|" + set.json.phase_ends_at);
    assert.equal(meta.discord_deadline_reminder_key, undefined);
    const pub = await api(ctx, null, "GET", "/api/public/meta");
    assert.equal(Object.prototype.hasOwnProperty.call(pub.json, "discord_deadline_reminder_48h_key"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(pub.json, "discord_deadline_reminder_key"), false);
    await sleep(400);
    assert.equal(hook.posts.length, 1);

    ctx = await restartServer(ctx, { webhook: hook.url, dataDir, intervalMs: 200, clockMs: started });
    await sleep(500);
    assert.equal(hook.posts.length, 1);

    const laterClock = started + 12 * 60 * 60 * 1000;
    ctx = await restartServer(ctx, { webhook: hook.url, dataDir, intervalMs: 200, clockMs: laterClock });
    await waitForCount(hook, 2);
    assert.equal(reminderPosts(hook.posts, 48).length, 1);
    assert.equal(reminderPosts(hook.posts, 24).length, 1);
    assert.match(hook.posts[1].content, /\*\*Turn 2 — Movement\*\* ends in under 24 hours\./);
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "meta.json"), "utf8"));
    assert.equal(saved.discord_deadline_reminder_48h_key, "2|Movement|" + set.json.phase_ends_at);
    assert.equal(saved.discord_deadline_reminder_key, "2|Movement|" + set.json.phase_ends_at);
    await sleep(400);
    assert.equal(hook.posts.length, 2);

    ctx = await restartServer(ctx, { webhook: hook.url, dataDir, intervalMs: 200, clockMs: laterClock });
    await sleep(500);
    assert.equal(hook.posts.length, 2);
  } finally {
    if (ctx) await ctx.stop();
    await hook.stop();
  }
});

test("a deadline already inside 24h does not send a stale 48h reminder", async () => {
  const hook = await startWebhook();
  const ctx = startServer({ webhook: hook.url, intervalMs: 200 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Logistics", turn: 1 })).status, 200);
    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const near = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: soon });
    assert.equal(near.status, 200, JSON.stringify(near.json));
    assert.equal(near.json.advanced, false);
    await waitForCount(hook, 1);
    assert.equal(reminderPosts(hook.posts, 24).length, 1);
    assert.equal(reminderPosts(hook.posts, 48).length, 0);
    assert.match(hook.posts[0].content, /\*\*Turn 1 — Logistics\*\* ends in under 24 hours\./);
    const meta = (await api(ctx, admin, "GET", "/api/meta")).json;
    assert.equal(meta.discord_deadline_reminder_48h_key || null, null);
    assert.equal(meta.discord_deadline_reminder_key, "1|Logistics|" + near.json.phase_ends_at);
    await sleep(400);
    assert.equal(hook.posts.length, 1);
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("changing the deadline re-arms the 48h reminder", async () => {
  const hook = await startWebhook();
  const ctx = startServer({ webhook: hook.url, intervalMs: 200 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Movement", turn: 3 })).status, 200);
    const firstAt = new Date(Date.now() + 30 * 60 * 60 * 1000).toISOString();
    const first = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: firstAt });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    await waitForCount(hook, 1);
    assert.match(hook.posts[0].content, /\*\*Turn 3 — Movement\*\* ends in under 48 hours\./);
    const secondAt = new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString();
    const second = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: secondAt });
    assert.equal(second.status, 200, JSON.stringify(second.json));
    await waitForCount(hook, 2);
    assert.match(hook.posts[1].content, /\*\*Turn 3 — Movement\*\* ends in under 48 hours\./);
    assert.equal(reminderPosts(hook.posts, 24).length, 0);
    const meta = (await api(ctx, admin, "GET", "/api/meta")).json;
    assert.equal(meta.discord_deadline_reminder_48h_key, "3|Movement|" + second.json.phase_ends_at);
    assert.notEqual(first.json.phase_ends_at, second.json.phase_ends_at);
    await sleep(400);
    assert.equal(hook.posts.length, 2);
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("the 48h Battles reminder lists unreported battles once", async () => {
  const hook = await startWebhook();
  const ctx = startServer({ webhook: hook.url, intervalMs: 200 });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "r48_loyal", "Loyalist", 2);
    const traitor = await signup(ctx, admin, "r48_traitor", "Traitor", 4);
    const done = await signup(ctx, admin, "r48_done", "Loyalist", 5);
    const named = await nameForces(ctx, admin, loyal, traitor, done);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Battles", turn: 1 })).status, 200);
    await postBattle(ctx, admin, loyal, traitor, named.loyalForce, named.traitorForce, 1);
    const reported = await postBattle(ctx, admin, done, traitor, named.doneForce, named.traitorForce, 6);
    const applied = await api(ctx, admin, "PUT", "/api/games/" + reported.game_id, { result: "attacker_win" });
    assert.equal(applied.status, 200, JSON.stringify(applied.json));
    assert.equal(applied.json.result_state, "applied");
    await waitForQuiet(hook);
    const before = hook.posts.length;
    const soon = new Date(Date.now() + 30 * 60 * 60 * 1000).toISOString();
    const deadline = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: soon });
    assert.equal(deadline.status, 200, JSON.stringify(deadline.json));
    assert.equal(deadline.json.advanced, false);
    await waitForCount(hook, before + 1);
    const reminder = hook.posts[hook.posts.length - 1];
    assert.match(reminder.content, /\*\*Turn 1 — Battles\*\* ends in under 48 hours\./);
    assert.equal(/under 24 hours/.test(reminder.content), false);
    assert.match(reminder.content, /Unreported battles:/);
    assert.ok(reminder.content.includes("<@" + LOYAL_ID + "> (Loyalist, Loyal Spear)"));
    assert.ok(reminder.content.includes(traitor.name + " (Traitor, Traitor Siege)"));
    const battleSystem = (await api(ctx, admin, "GET", "/api/systems")).json.find((row) => row.sys_id === 1);
    assert.ok(battleSystem && battleSystem.sys_name);
    assert.ok(reminder.content.includes(" at " + battleSystem.sys_name));
    assert.equal(reminder.content.includes("r48_done"), false);
    assert.equal(reminder.content.includes("<@" + THIRD_ID + ">"), false);
    assert.equal(reminder.content.includes("Done Garrison"), false);
    assert.equal(reminder.content.includes("CANARY-NOTE"), false);
    assert.equal(reminder.content.includes("CANARY-FORCE-NOTE"), false);
    assert.equal(reminder.content.includes("canary@example.com"), false);
    assert.deepEqual(reminder.allowed_mentions.parse, []);
    assert.deepEqual(reminder.allowed_mentions.users, [LOYAL_ID]);
    assertMentionsClosed(reminder);
    await sleep(450);
    assert.equal(hook.posts.length, before + 1);
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});

test("the daily nudge posts once at or after the configured time and counts open battles", async () => {
  const hook = await startWebhook();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-discord-nudge-"));
  const before = Date.parse("2026-12-12T09:29:00Z");
  const at = Date.parse("2026-12-12T09:30:00Z");
  const later = Date.parse("2026-12-12T15:00:00Z");
  const next = Date.parse("2026-12-13T09:30:00Z");
  const blocked = Date.parse("2026-12-14T10:00:00Z");
  const base = { webhook: hook.url, dataDir, intervalMs: 200, nudgeTime: "09:30", nudgeTz: "UTC" };
  let ctx = null;
  try {
    ctx = await restartServer(null, { ...base, clockMs: before });
    await waitFor(() => ctx.log().includes("Discord Battles daily nudge: 09:30 UTC"));
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "cfg_loyal", "Loyalist", 2);
    const traitor = await signup(ctx, admin, "cfg_traitor", "Traitor", 4);
    const done = await signup(ctx, admin, "cfg_done", "Loyalist", 5);
    const named = await nameForces(ctx, admin, loyal, traitor, done);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Battles", turn: 1 })).status, 200);
    await postBattle(ctx, admin, loyal, traitor, named.loyalForce, named.traitorForce, 1);
    const reported = await postBattle(ctx, admin, done, traitor, named.doneForce, named.traitorForce, 6);
    const applied = await api(ctx, admin, "PUT", "/api/games/" + reported.game_id, { result: "attacker_win" });
    assert.equal(applied.status, 200, JSON.stringify(applied.json));
    assert.equal(applied.json.result_state, "applied");
    const deadlineAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    const deadline = await api(ctx, admin, "POST", "/api/campaign/phase-deadline", { phase_ends_at: deadlineAt });
    assert.equal(deadline.status, 200, JSON.stringify(deadline.json));
    assert.equal(deadline.json.advanced, false);
    await waitForQuiet(hook);
    await sleep(400);
    assert.equal(nudgePosts(hook.posts).length, 0);
    assert.equal(reminderPosts(hook.posts, 48).length, 0);
    assert.equal(reminderPosts(hook.posts, 24).length, 0);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Movement", turn: 1 })).status, 200);

    ctx = await restartServer(ctx, { ...base, clockMs: at });
    const adminAt = await adminToken(ctx);
    await sleep(500);
    assert.equal(nudgePosts(hook.posts).length, 0);
    assert.equal((await api(ctx, adminAt, "GET", "/api/campaign/status")).json.phase, "Movement");
    assert.equal((await api(ctx, adminAt, "POST", "/api/campaign/set-phase", { phase: "Battles", turn: 1 })).status, 200);
    await waitFor(() => nudgePosts(hook.posts).length >= 1);
    assert.equal(nudgePosts(hook.posts).length, 1);
    const nudge = nudgePosts(hook.posts)[0];
    const unix = Math.floor(Date.parse(deadline.json.phase_ends_at) / 1000);
    assert.match(nudge.content, /\*\*Turn 1 — Battles\*\*: 1 of 2 battles still open\./);
    assert.match(nudge.content, new RegExp("Deadline: <t:" + unix + ":F> \\(<t:" + unix + ":R>\\)"));
    assert.match(nudge.content, /Open battles:/);
    assert.ok(nudge.content.includes("<@" + LOYAL_ID + "> (Loyalist, Loyal Spear)"));
    assert.ok(nudge.content.includes("cfg_traitor (Traitor, Traitor Siege)"));
    const systems = (await api(ctx, adminAt, "GET", "/api/systems")).json;
    const openSystem = systems.find((row) => row.sys_id === 1);
    const appliedSystem = systems.find((row) => row.sys_id === 6);
    assert.ok(openSystem && appliedSystem && openSystem.sys_name !== appliedSystem.sys_name);
    assert.ok(nudge.content.includes(" at " + openSystem.sys_name));
    assert.equal(nudge.content.includes(appliedSystem.sys_name), false);
    assert.equal(nudge.content.includes("cfg_done"), false);
    assert.equal(nudge.content.includes("<@" + THIRD_ID + ">"), false);
    assert.equal(nudge.content.includes("Done Garrison"), false);
    assert.equal(nudge.content.includes("CANARY-NOTE"), false);
    assert.equal(nudge.content.includes("CANARY-FORCE-NOTE"), false);
    assert.equal(nudge.content.includes("canary@example.com"), false);
    assert.deepEqual(nudge.allowed_mentions.users, [LOYAL_ID]);
    assertMentionsClosed(nudge);
    const day = zonedDay(at, "UTC");
    const meta = (await api(ctx, adminAt, "GET", "/api/meta")).json;
    assert.equal(meta.discord_daily_nudge_day, day);
    const pub = await api(ctx, null, "GET", "/api/public/meta");
    assert.equal(Object.prototype.hasOwnProperty.call(pub.json, "discord_daily_nudge_day"), false);
    await sleep(450);
    assert.equal(nudgePosts(hook.posts).length, 1);

    ctx = await restartServer(ctx, { ...base, clockMs: later });
    await sleep(500);
    assert.equal(nudgePosts(hook.posts).length, 1);
    assert.equal((await api(ctx, await adminToken(ctx), "GET", "/api/meta")).json.discord_daily_nudge_day, day);

    ctx = await restartServer(ctx, { ...base, clockMs: next });
    await waitFor(() => nudgePosts(hook.posts).length >= 2);
    assert.equal(nudgePosts(hook.posts).length, 2);
    assert.match(nudgePosts(hook.posts)[1].content, /\*\*Turn 1 — Battles\*\*: 1 of 2 battles still open\./);
    const nextDay = zonedDay(next, "UTC");
    const adminNext = await adminToken(ctx);
    const marked = (await api(ctx, adminNext, "GET", "/api/meta")).json;
    assert.equal(marked.discord_daily_nudge_day, nextDay);
    marked.victor = "Loyalist";
    marked.victory_reason = "test";
    const put = await api(ctx, adminNext, "PUT", "/api/meta", marked);
    assert.equal(put.status, 200, JSON.stringify(put.json));

    ctx = await restartServer(ctx, { ...base, clockMs: blocked });
    await sleep(500);
    assert.equal(nudgePosts(hook.posts).length, 2);
    const stayed = (await api(ctx, await adminToken(ctx), "GET", "/api/meta")).json;
    assert.equal(stayed.discord_daily_nudge_day, nextDay);
    assert.equal(stayed.victor, "Loyalist");
  } finally {
    if (ctx) await ctx.stop();
    await hook.stop();
  }
});

test("the daily nudge uses 18:00 America/Los_Angeles, including daylight saving", async () => {
  const hook = await startWebhook();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-discord-dst-"));
  const pdtBefore = Date.parse("2026-07-15T17:00:00-07:00");
  const pdtAt = Date.parse("2026-07-15T18:00:00-07:00");
  const pdtLater = Date.parse("2026-07-15T20:30:00-07:00");
  const pstBefore = Date.parse("2026-01-15T17:30:00-08:00");
  const pstAt = Date.parse("2026-01-15T18:00:00-08:00");
  const base = { webhook: hook.url, dataDir, intervalMs: 200, nudge: "default" };
  let ctx = null;
  try {
    ctx = await restartServer(null, { ...base, clockMs: pdtBefore });
    await waitFor(() => ctx.log().includes("Discord Battles daily nudge: 18:00 America/Los_Angeles"));
    const admin = await adminToken(ctx);
    const loyal = await signup(ctx, admin, "dst_loyal", "Loyalist", 2);
    const traitor = await signup(ctx, admin, "dst_traitor", "Traitor", 4);
    assert.equal(
      (await api(ctx, loyal.token, "PUT", "/api/players/" + loyal.player_id, {
        display_name: "dst_loyal",
        discord_user_id: LOYAL_ID
      })).status,
      200
    );
    const forces = (await api(ctx, admin, "GET", "/api/forces")).json;
    const loyalForce = forces.find((force) => force.player_id === loyal.player_id && force.status !== "removed");
    const traitorForce = forces.find((force) => force.player_id === traitor.player_id && force.status !== "removed");
    assert.ok(loyalForce && traitorForce);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Battles", turn: 4 })).status, 200);
    await postBattle(ctx, admin, loyal, traitor, loyalForce, traitorForce, 1, 4);
    await waitForQuiet(hook);
    await sleep(400);
    assert.equal(nudgePosts(hook.posts).length, 0);

    ctx = await restartServer(ctx, { ...base, clockMs: pstBefore });
    await sleep(500);
    assert.equal(nudgePosts(hook.posts).length, 0);
    assert.equal(
      ((await api(ctx, await adminToken(ctx), "GET", "/api/meta")).json.discord_daily_nudge_day) || null,
      null
    );

    const adminMove = await adminToken(ctx);
    assert.equal((await api(ctx, adminMove, "POST", "/api/campaign/set-phase", { phase: "Movement", turn: 4 })).status, 200);
    ctx = await restartServer(ctx, { ...base, clockMs: pdtAt });
    const adminSummer = await adminToken(ctx);
    await sleep(500);
    assert.equal(nudgePosts(hook.posts).length, 0);
    assert.equal((await api(ctx, adminSummer, "GET", "/api/campaign/status")).json.phase, "Movement");
    assert.equal((await api(ctx, adminSummer, "POST", "/api/campaign/set-phase", { phase: "Battles", turn: 4 })).status, 200);
    await waitFor(() => nudgePosts(hook.posts).length >= 1);
    assert.equal(nudgePosts(hook.posts).length, 1);
    assert.match(nudgePosts(hook.posts)[0].content, /\*\*Turn 4 — Battles\*\*: 1 of 1 battles still open\./);
    assert.match(nudgePosts(hook.posts)[0].content, /No deadline is set\./);
    assert.ok(nudgePosts(hook.posts)[0].content.includes("<@" + LOYAL_ID + ">"));
    assert.equal((await api(ctx, adminSummer, "GET", "/api/meta")).json.discord_daily_nudge_day, zonedDay(pdtAt, "America/Los_Angeles"));
    await sleep(400);
    assert.equal(nudgePosts(hook.posts).length, 1);

    ctx = await restartServer(ctx, { ...base, clockMs: pdtLater });
    await sleep(500);
    assert.equal(nudgePosts(hook.posts).length, 1);

    ctx = await restartServer(ctx, { ...base, clockMs: pstAt });
    await waitFor(() => nudgePosts(hook.posts).length >= 2);
    assert.equal(nudgePosts(hook.posts).length, 2);
    assert.match(nudgePosts(hook.posts)[1].content, /\*\*Turn 4 — Battles\*\*: 1 of 1 battles still open\./);
    assert.equal(
      (await api(ctx, await adminToken(ctx), "GET", "/api/meta")).json.discord_daily_nudge_day,
      zonedDay(pstAt, "America/Los_Angeles")
    );
    assert.equal(zonedDay(pstAt, "America/Los_Angeles"), "2026-01-15");
    assert.equal(zonedDay(pdtAt, "America/Los_Angeles"), "2026-07-15");
  } finally {
    if (ctx) await ctx.stop();
    await hook.stop();
  }
});

test("the daily nudge does not post when the turn has no battles", async () => {
  const hook = await startWebhook();
  const at = Date.parse("2026-07-15T18:00:00-07:00");
  const ctx = startServer({ webhook: hook.url, intervalMs: 200, clockMs: at, nudge: "default" });
  try {
    await ctx.ready;
    await waitFor(() => ctx.log().includes("Discord Battles daily nudge: 18:00 America/Los_Angeles"));
    const admin = await adminToken(ctx);
    assert.equal((await api(ctx, admin, "POST", "/api/campaign/set-phase", { phase: "Battles", turn: 1 })).status, 200);
    await sleep(500);
    assert.equal(hook.posts.length, 0);
    const meta = (await api(ctx, admin, "GET", "/api/meta")).json;
    assert.equal(meta.phase, "Battles");
    assert.equal(meta.discord_daily_nudge_day || null, null);
    const pub = await api(ctx, null, "GET", "/api/public/meta");
    assert.equal(Object.prototype.hasOwnProperty.call(pub.json, "discord_daily_nudge_day"), false);
  } finally {
    await ctx.stop();
    await hook.stop();
  }
});
