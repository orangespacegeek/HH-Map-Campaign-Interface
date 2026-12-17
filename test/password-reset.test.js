"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");
const ADMIN_PW = "test-admin-pw-123";
const DISCORD_ID = "111111111111111111";

function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-pwreset-"));
  const port = 36000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      DATA_DIR: dataDir,
      CAMPAIGN_ADMIN_PASSWORD: ADMIN_PW,
      CAMPAIGN_ADMIN_FORCE_PASSWORD: "1",
      TRUST_PROXY: "",
      AUTO_ADVANCE_INTERVAL_MS: "60000",
      DISCORD_CAMPAIGN_WEBHOOK: ""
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
    dataDir,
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
    },
    logText() {
      return log;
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
  const login = await api(ctx, null, "POST", "/api/auth/login", { login: "admin", password: ADMIN_PW });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  return login.json.token;
}

async function signup(ctx, admin, name) {
  const inv = await api(ctx, admin, "POST", "/api/auth/invites", { note: name });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  const res = await api(ctx, null, "POST", "/api/auth/signup", {
    invite_code: inv.json.invite.code,
    login: name,
    password: "botpass-xyz",
    player_name: name,
    display_name: name,
    allegiance: "Loyalist"
  });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return { token: res.json.token, player_id: res.json.player_id };
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

test("a restored account with no hash cannot log in until a one-time code sets a password", async () => {
  const source = startServer();
  let fresh = null;
  try {
    await source.ready;
    const adminA = await adminToken(source);
    const loyal = await signup(source, adminA, "hashless_loyal");
    const player = (await api(source, adminA, "GET", "/api/players/" + loyal.player_id)).json;
    const saved = await api(source, adminA, "PUT", "/api/players/" + loyal.player_id, {
      ...player,
      discord_user_id: DISCORD_ID
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    const forcesBefore = (await api(source, adminA, "GET", "/api/forces")).json
      .filter((force) => Number(force.player_id) === loyal.player_id)
      .map((force) => force.force_id)
      .sort((a, b) => a - b);
    assert.ok(forcesBefore.length >= 1);
    const backup = (await api(source, adminA, "GET", "/api/admin/backup")).json;
    assert.equal(backup.accounts.some((account) => account.pass_hash), false);

    fresh = startServer();
    await fresh.ready;
    const adminB = await adminToken(fresh);
    const preview = await api(fresh, adminB, "POST", "/api/admin/backup/preview", backup);
    assert.equal(preview.status, 200, JSON.stringify(preview.json));
    assert.equal(preview.json.preview.needs_password, 1);
    const restored = await api(fresh, adminB, "POST", "/api/admin/backup/restore", {
      confirm: "RESTORE",
      restore_token: preview.json.restore_token
    });
    assert.equal(restored.status, 200, JSON.stringify(restored.json));
    assert.equal(restored.json.preview.needs_password, 1);

    const stored = readJson(path.join(fresh.dataDir, "accounts.json"));
    const row = stored.find((account) => account.login === "hashless_loyal");
    assert.equal(row.needs_password, true);
    assert.equal(row.pass_hash, undefined);
    assert.equal(row.pass_salt, undefined);

    const empty = await api(fresh, null, "POST", "/api/auth/login", { login: "hashless_loyal", password: "" });
    assert.equal(empty.status, 401);
    assert.match(empty.json.error, /Invalid login or password/);
    const missing = await api(fresh, null, "POST", "/api/auth/login", { login: "hashless_loyal" });
    assert.equal(missing.status, 401);
    const old = await api(fresh, null, "POST", "/api/auth/login", { login: "hashless_loyal", password: "botpass-xyz" });
    assert.equal(old.status, 401);
    const adminStill = await api(fresh, null, "POST", "/api/auth/login", { login: "admin", password: ADMIN_PW });
    assert.equal(adminStill.status, 200);

    const outsider = await signup(fresh, adminB, "local_player");
    const denied = await api(fresh, outsider.token, "POST", "/api/auth/password-resets", { player_id: loyal.player_id });
    assert.equal(denied.status, 403);
    const anon = await api(fresh, null, "POST", "/api/auth/password-resets", { player_id: loyal.player_id });
    assert.equal(anon.status, 401);

    const first = await api(fresh, adminB, "POST", "/api/auth/password-resets", { player_id: loyal.player_id });
    assert.equal(first.status, 201, JSON.stringify(first.json));
    const second = await api(fresh, adminB, "POST", "/api/auth/password-resets", { player_id: loyal.player_id });
    assert.equal(second.status, 201, JSON.stringify(second.json));
    const plain = second.json.code.replace(/-/g, "");
    const resetFile = path.join(fresh.dataDir, "password_resets.json");
    const resetText = fs.readFileSync(resetFile, "utf8");
    assert.equal(resetText.includes(plain), false);
    assert.equal(resetText.includes(second.json.code), false);
    const resets = JSON.parse(resetText);
    assert.equal(resets.filter((item) => item.used_at).length, 1);
    assert.ok(resets.every((item) => /^[a-f0-9]{64}$/.test(item.code_hash)));
    assert.ok(resets.every((item) => item.kind === "initial"));
    assert.ok(resets.every((item) => item.created_at && item.created_by));

    const reused = await api(fresh, null, "POST", "/api/auth/password-resets/redeem", {
      code: first.json.code,
      password: "fresh-pass-1"
    });
    assert.equal(reused.status, 400);
    assert.match(reused.json.error, /already been used/);

    const live = resets.find((item) => !item.used_at);
    live.expires_at = "2020-01-01T00:00:00.000Z";
    fs.writeFileSync(resetFile, JSON.stringify(resets, null, 2));
    const expired = await api(fresh, null, "POST", "/api/auth/password-resets/redeem", {
      code: second.json.code,
      password: "fresh-pass-1"
    });
    assert.equal(expired.status, 400);
    assert.match(expired.json.error, /expired/);

    const third = await api(fresh, adminB, "POST", "/api/auth/password-resets", { player_id: loyal.player_id });
    assert.equal(third.status, 201, JSON.stringify(third.json));
    assert.equal(third.json.kind, "initial");
    assert.match(third.json.path, /^\/login\.html\?reset=/);
    const initialTtl = Date.parse(third.json.expires_at) - Date.now();
    assert.ok(initialTtl > 71 * 60 * 60 * 1000, "a no-password code keeps the 72 hour window");
    assert.ok(initialTtl <= 72 * 60 * 60 * 1000 + 15000);
    const redeemed = await api(fresh, null, "POST", "/api/auth/password-resets/redeem", {
      code: third.json.code,
      password: "fresh-pass-1"
    });
    assert.equal(redeemed.status, 200, JSON.stringify(redeemed.json));
    assert.equal(redeemed.json.role, "player");
    assert.equal(redeemed.json.player_id, loyal.player_id);
    const again = await api(fresh, null, "POST", "/api/auth/password-resets/redeem", {
      code: third.json.code,
      password: "another-pass-2"
    });
    assert.equal(again.status, 400);
    assert.match(again.json.error, /already been used/);

    const loggedIn = await api(fresh, null, "POST", "/api/auth/login", {
      login: "hashless_loyal",
      password: "fresh-pass-1"
    });
    assert.equal(loggedIn.status, 200, JSON.stringify(loggedIn.json));
    const stillOld = await api(fresh, null, "POST", "/api/auth/login", {
      login: "hashless_loyal",
      password: "botpass-xyz"
    });
    assert.equal(stillOld.status, 401);
    const self = await api(fresh, loggedIn.json.token, "GET", "/api/players/" + loyal.player_id);
    assert.equal(self.json.discord_user_id, DISCORD_ID);
    const forcesAfter = (await api(fresh, loggedIn.json.token, "GET", "/api/forces")).json
      .filter((force) => Number(force.player_id) === loyal.player_id)
      .map((force) => force.force_id)
      .sort((a, b) => a - b);
    assert.deepEqual(forcesAfter, forcesBefore);
    const after = readJson(path.join(fresh.dataDir, "accounts.json")).find((account) => account.login === "hashless_loyal");
    assert.equal(after.needs_password, false);
    assert.equal(typeof after.pass_hash, "string");
    assert.ok(after.pass_hash.length > 10);
    const log = fresh.logText();
    assert.equal(log.includes(third.json.code), false);
    assert.equal(log.includes(plain), false);
    assert.equal(log.includes("fresh-pass-1"), false);
  } finally {
    await source.stop();
    if (fresh) await fresh.stop();
  }
});

function codeHash(code) {
  const normalized = String(code || "").replace(/[\s-]/g, "").trim().toUpperCase();
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

function treeText(dir) {
  let out = "";
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    if (fs.statSync(fp).isDirectory()) out += treeText(fp);
    else out += "\n" + fs.readFileSync(fp);
  }
  return out;
}

function assertAbsent(text, secret, label) {
  assert.equal(text.includes(secret), false, label + " contains " + secret);
}

test("an admin can reset a player who already has a password", async () => {
  const ctx = startServer();
  const oldPassword = "botpass-xyz";
  const newPassword = "north-pass-new-92";
  const issuedCodes = [];
  try {
    await ctx.ready;
    const adminLogin = await api(ctx, null, "POST", "/api/auth/login", { login: "admin", password: ADMIN_PW });
    assert.equal(adminLogin.status, 200, JSON.stringify(adminLogin.json));
    const admin = adminLogin.json;
    const north = await signup(ctx, admin.token, "north_player");
    const other = await signup(ctx, admin.token, "other_player");

    const playerDenied = await api(ctx, other.token, "POST", "/api/auth/password-resets", { player_id: north.player_id });
    assert.equal(playerDenied.status, 403);
    const selfDenied = await api(ctx, north.token, "POST", "/api/auth/password-resets", { player_id: north.player_id });
    assert.equal(selfDenied.status, 403);
    const anon = await api(ctx, null, "POST", "/api/auth/password-resets", { player_id: north.player_id });
    assert.equal(anon.status, 401);
    const adminRefused = await api(ctx, admin.token, "POST", "/api/auth/password-resets", { account_id: admin.account_id });
    assert.equal(adminRefused.status, 403);
    assert.match(adminRefused.json.error, /admin/i);

    const sessionA = north.token;
    const secondLogin = await api(ctx, null, "POST", "/api/auth/login", { login: "north_player", password: oldPassword });
    assert.equal(secondLogin.status, 200, JSON.stringify(secondLogin.json));
    const sessionB = secondLogin.json.token;
    assert.equal((await api(ctx, sessionA, "GET", "/api/auth/me")).json.authenticated, true);
    assert.equal((await api(ctx, sessionB, "GET", "/api/auth/me")).json.authenticated, true);

    const first = await api(ctx, admin.token, "POST", "/api/auth/password-resets", { player_id: north.player_id });
    assert.equal(first.status, 201, JSON.stringify(first.json));
    assert.equal(first.json.kind, "reset");
    issuedCodes.push(first.json.code);
    const firstTtl = Date.parse(first.json.expires_at) - Date.now();
    assert.ok(firstTtl > 23 * 60 * 60 * 1000, "a reset code expires after 24 hours");
    assert.ok(firstTtl <= 24 * 60 * 60 * 1000 + 15000);

    const second = await api(ctx, admin.token, "POST", "/api/auth/password-resets", { player_id: north.player_id });
    assert.equal(second.status, 201, JSON.stringify(second.json));
    assert.equal(second.json.kind, "reset");
    issuedCodes.push(second.json.code);
    const resetFile = path.join(ctx.dataDir, "password_resets.json");
    const stored = readJson(resetFile);
    assert.equal(stored.filter((item) => item.used_at).length, 1);
    assert.ok(stored.every((item) => item.kind === "reset"));
    assert.ok(stored.every((item) => item.created_at && Number(item.created_by) === Number(admin.account_id)));
    assert.ok(stored.every((item) => !Object.prototype.hasOwnProperty.call(item, "code")));
    assert.ok(stored.every((item) => !Object.prototype.hasOwnProperty.call(item, "password")));
    const live = stored.find((item) => !item.used_at);
    assert.equal(live.code_hash, codeHash(second.json.code));
    assert.notEqual(live.code_hash, second.json.code.replace(/-/g, ""));
    const resetText = fs.readFileSync(resetFile, "utf8");
    for (const code of issuedCodes) {
      assertAbsent(resetText, code, "password_resets.json");
      assertAbsent(resetText, code.replace(/-/g, ""), "password_resets.json");
    }
    assertAbsent(resetText, oldPassword, "password_resets.json");
    assertAbsent(resetText, newPassword, "password_resets.json");

    const listed = await api(ctx, admin.token, "GET", "/api/auth/password-resets");
    assert.equal(listed.status, 200, JSON.stringify(listed.json));
    const listedText = JSON.stringify(listed.json);
    assertAbsent(listedText, second.json.code, "password reset list");
    assertAbsent(listedText, "code_hash", "password reset list");
    assertAbsent(listedText, oldPassword, "password reset list");
    const audit = listed.json.resets.find((row) => row.kind === "reset" && !row.used_at);
    assert.ok(audit);
    assert.equal(Number(audit.created_by), Number(admin.account_id));
    assert.equal(audit.player_id, north.player_id);

    const backup = await api(ctx, admin.token, "GET", "/api/admin/backup");
    assert.equal(backup.status, 200);
    const backupText = JSON.stringify(backup.json);
    assert.equal(Object.prototype.hasOwnProperty.call(backup.json, "password_resets"), false);
    assertAbsent(backupText, "code_hash", "backup");
    assertAbsent(backupText, "pass_hash", "backup");
    assertAbsent(backupText, second.json.code, "backup");
    assertAbsent(backupText, oldPassword, "backup");

    const cancelled = await api(ctx, null, "POST", "/api/auth/password-resets/redeem", {
      code: first.json.code,
      password: newPassword
    });
    assert.equal(cancelled.status, 400);
    assert.match(cancelled.json.error, /already been used/);

    const current = readJson(resetFile);
    const expiring = current.find((item) => !item.used_at);
    expiring.expires_at = "2020-01-01T00:00:00.000Z";
    fs.writeFileSync(resetFile, JSON.stringify(current, null, 2));
    const expired = await api(ctx, null, "POST", "/api/auth/password-resets/redeem", {
      code: second.json.code,
      password: newPassword
    });
    assert.equal(expired.status, 400);
    assert.match(expired.json.error, /expired/);

    const third = await api(ctx, admin.token, "POST", "/api/auth/password-resets", { player_id: north.player_id });
    assert.equal(third.status, 201, JSON.stringify(third.json));
    issuedCodes.push(third.json.code);
    const redeemed = await api(ctx, null, "POST", "/api/auth/password-resets/redeem", {
      code: third.json.code,
      password: newPassword
    });
    assert.equal(redeemed.status, 200, JSON.stringify(redeemed.json));
    assert.equal(redeemed.json.player_id, north.player_id);
    const sessions = readJson(path.join(ctx.dataDir, "sessions.json"));
    const playerSessions = sessions.filter((session) => Number(session.account_id) === Number(third.json.account_id));
    assert.equal(playerSessions.length, 1);
    assert.equal(playerSessions[0].token, redeemed.json.token);
    assert.equal(sessions.some((session) => session.token === sessionA), false);
    assert.equal(sessions.some((session) => session.token === sessionB), false);
    assert.equal(sessions.some((session) => session.token === admin.token), true);
    const reused = await api(ctx, null, "POST", "/api/auth/password-resets/redeem", {
      code: third.json.code,
      password: "another-pass-93"
    });
    assert.equal(reused.status, 400);
    assert.match(reused.json.error, /already been used/);

    const oldLogin = await api(ctx, null, "POST", "/api/auth/login", { login: "north_player", password: oldPassword });
    assert.equal(oldLogin.status, 401);
    const newLogin = await api(ctx, null, "POST", "/api/auth/login", { login: "north_player", password: newPassword });
    assert.equal(newLogin.status, 200, JSON.stringify(newLogin.json));
    assert.equal((await api(ctx, sessionA, "GET", "/api/auth/me")).json.authenticated, false);
    assert.equal((await api(ctx, sessionB, "GET", "/api/auth/me")).json.authenticated, false);
    assert.equal((await api(ctx, redeemed.json.token, "GET", "/api/auth/me")).json.authenticated, true);
    const oldWrite = await api(ctx, sessionA, "POST", "/api/auth/set-password", {
      password: "should-not-apply",
      current_password: oldPassword
    });
    assert.equal(oldWrite.status, 401);

    const after = readJson(resetFile);
    const used = after.find((item) => item.code_hash === codeHash(third.json.code));
    assert.ok(used.used_at);
    assert.equal(used.kind, "reset");
    const disk = treeText(ctx.dataDir);
    const log = ctx.logText();
    for (const code of issuedCodes) {
      assertAbsent(disk, code, "data directory");
      assertAbsent(disk, code.replace(/-/g, ""), "data directory");
      assertAbsent(log, code, "server log");
      assertAbsent(log, code.replace(/-/g, ""), "server log");
    }
    for (const secret of [oldPassword, newPassword, "another-pass-93", "should-not-apply"]) {
      assertAbsent(disk, secret, "data directory");
      assertAbsent(log, secret, "server log");
    }
    const backupAfter = JSON.stringify((await api(ctx, admin.token, "GET", "/api/admin/backup")).json);
    for (const code of issuedCodes) assertAbsent(backupAfter, code, "backup");
    assertAbsent(backupAfter, newPassword, "backup");
    assertAbsent(backupAfter, "pass_hash", "backup");
    assertAbsent(backupAfter, "code_hash", "backup");

    let limited = null;
    for (let i = 0; i < 20; i++) {
      const res = await api(ctx, null, "POST", "/api/auth/password-resets/redeem", {
        code: "ZZZZ-YYYY-XXXX-WWWW",
        password: "rate-limit-probe-94"
      });
      if (res.status === 429) {
        limited = res;
        break;
      }
      assert.equal(res.status, 400, JSON.stringify(res.json));
    }
    assert.ok(limited, "redeem rate limit did not trip");
    assert.match(limited.json.error, /Too many attempts/);
    const spare = await api(ctx, admin.token, "POST", "/api/auth/password-resets", { player_id: north.player_id });
    assert.equal(spare.status, 201, JSON.stringify(spare.json));
    const blocked = await api(ctx, null, "POST", "/api/auth/password-resets/redeem", {
      code: spare.json.code,
      password: "rate-limit-probe-94"
    });
    assert.equal(blocked.status, 429);
    assertAbsent(treeText(ctx.dataDir), spare.json.code, "data directory");
    assertAbsent(ctx.logText(), spare.json.code, "server log");
    assertAbsent(ctx.logText(), "rate-limit-probe-94", "server log");
  } finally {
    await ctx.stop();
  }
});
