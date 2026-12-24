"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");
const ADMIN_PW = "test-admin-pw-123";

function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-calth-ui-"));
  const port = 37000 + Math.floor(Math.random() * 20000);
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
      AUTO_ADVANCE_INTERVAL_MS: "60000"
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
    }
  };
}

async function api(ctx, token, method, pathname, body) {
  const headers = { "Content-Type": "application/json", "X-SH-Request": "1" };
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(ctx.base + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual"
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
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
  return res.json.token;
}

test(" /calth is admin-only, unlisted, and marked noindex", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const player = await signup(ctx, admin, "calth_ui_player");

    const anon = await fetch(ctx.base + "/calth", { redirect: "manual" });
    assert.equal(anon.status, 302);
    assert.equal(anon.headers.get("location"), "/login.html?next=/calth");
    assert.match(anon.headers.get("x-robots-tag") || "", /noindex/);

    const asPlayer = await fetch(ctx.base + "/calth", {
      headers: { Authorization: "Bearer " + player },
      redirect: "manual"
    });
    assert.equal(asPlayer.status, 403);
    const denied = await asPlayer.text();
    assert.match(denied, /Not authorized/);
    assert.match(denied, /noindex,nofollow/);
    assert.equal(denied.includes("Momentum"), false);

    const asAdmin = await fetch(ctx.base + "/calth", {
      headers: { Authorization: "Bearer " + admin }
    });
    assert.equal(asAdmin.status, 200);
    const html = await asAdmin.text();
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
    assert.match(html, /Battle of Calth/);
    assert.match(asAdmin.headers.get("x-robots-tag") || "", /noindex/);

    const assetAnon = await fetch(ctx.base + "/calth/js/app.js", { redirect: "manual" });
    assert.equal(assetAnon.status, 302);
    const assetPlayer = await fetch(ctx.base + "/calth/js/app.js", {
      headers: { Authorization: "Bearer " + player }
    });
    assert.equal(assetPlayer.status, 403);
    const assetAdmin = await fetch(ctx.base + "/calth/js/app.js", {
      headers: { Authorization: "Bearer " + admin }
    });
    assert.equal(assetAdmin.status, 200);

    const pages = ["/", "/index.html", "/login.html", "/campaign_map.html", "/games.html", "/player_admin.html"];
    for (const pathname of pages) {
      const page = await fetch(ctx.base + pathname);
      const text = await page.text();
      assert.equal(text.includes('href="/calth"') || text.includes("href=\"/calth\""), false, pathname);
      assert.equal(text.includes("Battle of Calth"), false, pathname);
    }

    const robots = await fetch(ctx.base + "/robots.txt");
    assert.equal(robots.status, 404);
  } finally {
    await ctx.stop();
  }
});

test("the Calth page source keeps noindex and talks to the server API", () => {
  const html = fs.readFileSync(path.join(ROOT, "calth", "index.html"), "utf8");
  const denied = fs.readFileSync(path.join(ROOT, "calth", "denied.html"), "utf8");
  const app = fs.readFileSync(path.join(ROOT, "calth", "js", "app.js"), "utf8");
  const api = fs.readFileSync(path.join(ROOT, "calth", "js", "server-api.js"), "utf8");
  assert.match(html, /noindex,nofollow/);
  assert.match(denied, /noindex,nofollow/);
  assert.match(api, /\/api\/calth\/state/);
  assert.match(api, /\/api\/calth\/import\?preview=1/);
  assert.match(api, /missing_photos/);
  assert.match(app, /calth-campaign\.v1|readBrowserBackup/);
  assert.equal(html.includes("fonts.googleapis.com"), false);
  assert.match(app, /\/calth\/denied\.html/);
  assert.match(app, /shouldApplySave/);
  assert.match(app, /cloneState/);
  const fonts = fs.readFileSync(path.join(ROOT, "css", "journal-fonts.css"), "utf8");
  assert.match(fonts, /font-style: normal;\s*font-weight: 500;/);
  assert.match(fonts, /eb-garamond-latin\.woff2/);
  const sunsetPages = fs.readdirSync(ROOT).filter((name) => name.endsWith(".html"));
  for (const name of sunsetPages) {
    const page = fs.readFileSync(path.join(ROOT, name), "utf8");
    if (name === "login.html") {
      assert.match(page, /next === "\/calth"/);
      continue;
    }
    assert.equal(page.includes("/calth"), false, name);
  }
});

test("Calth pages reject writes and malformed paths", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const post = await fetch(ctx.base + "/calth", {
      method: "POST",
      headers: { Authorization: "Bearer " + admin },
      redirect: "manual"
    });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get("allow"), "GET, HEAD");

    const denied = await fetch(ctx.base + "/calth/denied.html", {
      headers: { Authorization: "Bearer " + admin }
    });
    assert.equal(denied.status, 200);
    assert.match(await denied.text(), /Not authorized/);

    const bad = await fetch(ctx.base + "/calth/%E0%A4%A", { redirect: "manual" });
    assert.equal(bad.status, 400);
  } finally {
    await ctx.stop();
  }
});
