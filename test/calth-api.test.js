"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { emptyState, packZip, unpackZip } = require("../calth");

const ROOT = path.join(__dirname, "..");
const ADMIN_PW = "test-admin-pw-123";
const SECRET_NOTE = "calth-secret-underworld-note";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
]);
const WEBP = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from("WEBP"),
  Buffer.from("VP8 "),
  Buffer.from([0x00, 0x00, 0x00, 0x00])
]);
const GIF = Buffer.from("GIF89a............");

function startServer(extraEnv = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-calth-"));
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
      DISCORD_CAMPAIGN_WEBHOOK: "",
      DISCORD_FEEDBACK_WEBHOOK: "",
      ...extraEnv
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

async function api(ctx, token, method, pathname, body, headers = {}) {
  const reqHeaders = { "X-SH-Request": "1", ...headers };
  if (token) reqHeaders.Authorization = "Bearer " + token;
  let payload;
  if (body !== undefined) {
    if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
      payload = body;
      if (!reqHeaders["Content-Type"]) reqHeaders["Content-Type"] = "application/octet-stream";
    } else if (typeof body === "string") {
      payload = body;
      if (!reqHeaders["Content-Type"]) reqHeaders["Content-Type"] = "application/json";
    } else {
      payload = JSON.stringify(body);
      if (!reqHeaders["Content-Type"]) reqHeaders["Content-Type"] = "application/json";
    }
  }
  const res = await fetch(ctx.base + pathname, {
    method,
    headers: reqHeaders,
    body: payload
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString("utf8");
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, buf, headers: res.headers };
}

function rawGet(ctx, token, pathname) {
  return new Promise((resolve, reject) => {
    const url = new URL(ctx.base);
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: pathname,
        method: "GET",
        headers: token ? { Authorization: "Bearer " + token } : {}
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          resolve({ status: res.statusCode, text: buf.toString("utf8"), buf, headers: res.headers });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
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

function sampleState() {
  const state = emptyState();
  state.games["1"].vpUm = 8;
  state.games["1"].vpWb = 3;
  state.games["1"].objectiveUm = true;
  state.games["1"].notes = SECRET_NOTE;
  state.games["1"].lists.um = "https://example.com/lists/ultramarines";
  state.games["2"].primeUnit = "Fulmentarus";
  state.games["2"].primeFor = "um";
  return state;
}

function photoFiles(dataDir) {
  const dir = path.join(dataDir, "calth", "photos");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => !name.includes(".tmp-"));
}

function assertNoCalthLeak(text, label) {
  assert.equal(String(text).includes(SECRET_NOTE), false, label + " leaked Calth notes");
  assert.equal(String(text).includes("calth-campaign"), false, label + " leaked a Calth export name");
  assert.equal(/"vpUm"/.test(String(text)), false, label + " leaked Calth victory points");
}

const CALTH_ROUTES = [
  ["GET", "/api/calth/state"],
  ["PUT", "/api/calth/state", emptyState()],
  ["POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" }],
  ["GET", "/api/calth/photos/pdeadbeefdeadbeefdeadbeef"],
  ["DELETE", "/api/calth/photos/pdeadbeefdeadbeefdeadbeef"],
  ["GET", "/api/calth/export"],
  ["POST", "/api/calth/import?preview=1", emptyState()],
  ["POST", "/api/calth/import", { confirm: "IMPORT", import_token: "nope" }]
];

test("every /api/calth route rejects signed-out visitors and regular players", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const player = await signup(ctx, admin, "calth_player");
    for (const [method, pathname, body, headers] of CALTH_ROUTES) {
      const anon = await api(ctx, null, method, pathname, body, headers);
      assert.equal(anon.status, 401, method + " " + pathname + " anon " + JSON.stringify(anon.json));
      const asPlayer = await api(ctx, player, method, pathname, body, headers);
      assert.equal(asPlayer.status, 403, method + " " + pathname + " player " + JSON.stringify(asPlayer.json));
      assert.match(asPlayer.json.error, /Insufficient role/);
    }
    assert.equal(fs.existsSync(path.join(ctx.dataDir, "calth", "state.json")), false);
  } finally {
    await ctx.stop();
  }
});

test("admin can read a default Calth state and persist a validated save", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const empty = await api(ctx, admin, "GET", "/api/calth/state");
    assert.equal(empty.status, 200, empty.text);
    assert.deepEqual(empty.json, emptyState());
    assert.equal(fs.existsSync(path.join(ctx.dataDir, "calth", "state.json")), false);

    const saved = await api(ctx, admin, "PUT", "/api/calth/state", sampleState());
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.json.games["1"].notes, SECRET_NOTE);
    const disk = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, "calth", "state.json"), "utf8"));
    assert.equal(disk.games["1"].vpUm, 8);
    assert.equal(disk.games["2"].primeFor, "um");
    const again = await api(ctx, admin, "GET", "/api/calth/state");
    assert.equal(again.json.games["1"].notes, SECRET_NOTE);

    const bad = await api(ctx, admin, "PUT", "/api/calth/state", { version: 5, games: {} });
    assert.equal(bad.status, 400);
    const still = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, "calth", "state.json"), "utf8"));
    assert.equal(still.games["1"].notes, SECRET_NOTE);

    for (const name of ["players.json", "forces.json", "games.json", "meta.json", "systems.json"]) {
      const fp = path.join(ctx.dataDir, name);
      if (!fs.existsSync(fp)) continue;
      assert.equal(fs.readFileSync(fp, "utf8").includes(SECRET_NOTE), false, name);
    }
  } finally {
    await ctx.stop();
  }
});

test("admin photo upload, read, and delete validate type, size, and path", async () => {
  const ctx = startServer({ CALTH_PHOTO_MAX_BYTES: "2048" });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);

    const jpeg = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(jpeg.status, 201, jpeg.text);
    assert.match(jpeg.json.id, /^p[a-f0-9]{24}$/);
    assert.equal(jpeg.json.mime, "image/jpeg");
    assert.equal(jpeg.json.size, JPEG.length);
    assert.equal(jpeg.json.url, "/api/calth/photos/" + jpeg.json.id);
    assert.equal(photoFiles(ctx.dataDir).some((name) => name.startsWith(jpeg.json.id + ".")), true);

    const png = await api(ctx, admin, "POST", "/api/calth/photos", PNG, { "Content-Type": "image/png" });
    assert.equal(png.status, 201, png.text);
    assert.equal(png.json.mime, "image/png");
    const webp = await api(ctx, admin, "POST", "/api/calth/photos", WEBP, { "Content-Type": "image/webp" });
    assert.equal(webp.status, 201, webp.text);
    assert.equal(webp.json.mime, "image/webp");

    const read = await api(ctx, admin, "GET", jpeg.json.url);
    assert.equal(read.status, 200);
    assert.equal(read.headers.get("content-type"), "image/jpeg");
    assert.equal(read.headers.get("x-content-type-options"), "nosniff");
    assert.match(read.headers.get("cache-control") || "", /private/);
    assert.match(read.headers.get("cache-control") || "", /no-store/);
    assert.deepEqual(read.buf, JPEG);

    const mismatch = await api(ctx, admin, "POST", "/api/calth/photos", PNG, { "Content-Type": "image/jpeg" });
    assert.equal(mismatch.status, 400);
    const gif = await api(ctx, admin, "POST", "/api/calth/photos", GIF, { "Content-Type": "image/gif" });
    assert.equal(gif.status, 400);
    const huge = Buffer.concat([JPEG, Buffer.alloc(3000, 1)]);
    const oversized = await api(ctx, admin, "POST", "/api/calth/photos", huge, { "Content-Type": "image/jpeg" });
    assert.equal(oversized.status, 413);

    const traversal = [
      "/api/calth/photos/..%2Fstate",
      "/api/calth/photos/%2e%2e%2fstate.json",
      "/api/calth/photos/%2e%2e%2f%2e%2e%2fplayers.json",
      "/api/calth/photos/foo%2f..%2f..%2fplayers.json"
    ];
    for (const pathname of traversal) {
      const res = await rawGet(ctx, admin, pathname);
      assert.equal(res.status === 400 || res.status === 404, true, pathname + " " + res.status + " " + res.text);
      assert.equal(res.text.includes("player_id"), false, pathname);
      assert.equal(String(res.headers["content-type"] || "").includes("image/jpeg"), false);
    }
    const dotted = await rawGet(ctx, admin, "/api/calth/photos/../state");
    assert.equal(dotted.status === 200 || dotted.status === 400 || dotted.status === 404, true);
    assert.equal(String(dotted.headers["content-type"] || "").includes("image/jpeg"), false);
    assert.equal(dotted.text.includes("player_id"), false);

    const removed = await api(ctx, admin, "DELETE", jpeg.json.url);
    assert.equal(removed.status, 200, removed.text);
    const missing = await api(ctx, admin, "GET", jpeg.json.url);
    assert.equal(missing.status, 404);
    assert.equal(photoFiles(ctx.dataDir).some((name) => name.startsWith(jpeg.json.id + ".")), false);
  } finally {
    await ctx.stop();
  }
});

test("Calth export and import support preview, confirmed write, and reject bad archives", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const saved = await api(ctx, admin, "PUT", "/api/calth/state", sampleState());
    assert.equal(saved.status, 200, saved.text);

    const jsonExport = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(jsonExport.status, 200, jsonExport.text);
    assert.equal(jsonExport.json.games["1"].notes, SECRET_NOTE);
    assert.match(jsonExport.headers.get("content-disposition") || "", /calth-campaign-.*\.json/);

    const uploaded = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(uploaded.status, 201, uploaded.text);
    const withPhoto = sampleState();
    withPhoto.games["1"].photos = [{ id: uploaded.json.id, caption: "Gate", include: true }];
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", withPhoto)).status, 200);

    const zipExport = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(zipExport.status, 200);
    assert.equal(zipExport.headers.get("content-type"), "application/zip");
    const unpacked = unpackZip(zipExport.buf);
    assert.equal(unpacked.ok, true, unpacked.error);
    assert.equal(JSON.parse(unpacked.files["state.json"].toString("utf8")).games["1"].notes, SECRET_NOTE);
    assert.equal(Buffer.compare(unpacked.files["photos/" + uploaded.json.id + ".jpg"], JPEG), 0);

    const changed = emptyState();
    changed.games["1"].notes = "temporary-overwrite";
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", changed)).status, 200);

    const previewJson = await api(ctx, admin, "POST", "/api/calth/import?preview=1", sampleState());
    assert.equal(previewJson.status, 200, previewJson.text);
    assert.equal(previewJson.json.preview.kind, "json");
    assert.equal(previewJson.json.preview.played, 1);
    assert.equal((await api(ctx, admin, "GET", "/api/calth/state")).json.games["1"].notes, "temporary-overwrite");

    const noConfirm = await api(ctx, admin, "POST", "/api/calth/import", sampleState());
    assert.equal(noConfirm.status, 400);
    const badConfirm = await api(ctx, admin, "POST", "/api/calth/import", {
      confirm: "RESTORE",
      import_token: previewJson.json.import_token
    });
    assert.equal(badConfirm.status, 400);
    const confirmed = await api(ctx, admin, "POST", "/api/calth/import", {
      confirm: "IMPORT",
      import_token: previewJson.json.import_token
    });
    assert.equal(confirmed.status, 200, confirmed.text);
    assert.equal((await api(ctx, admin, "GET", "/api/calth/state")).json.games["1"].notes, SECRET_NOTE);

    const previewZip = await api(ctx, admin, "POST", "/api/calth/import?preview=1", zipExport.buf, {
      "Content-Type": "application/zip"
    });
    assert.equal(previewZip.status, 200, previewZip.text);
    assert.equal(previewZip.json.preview.kind, "zip");
    assert.equal(previewZip.json.preview.photo_files, 1);
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", emptyState())).status, 200);
    const zipWrite = await api(ctx, admin, "POST", "/api/calth/import", {
      confirm: "IMPORT",
      import_token: previewZip.json.import_token
    });
    assert.equal(zipWrite.status, 200, zipWrite.text);
    const restoredPhoto = await api(ctx, admin, "GET", "/api/calth/photos/" + uploaded.json.id);
    assert.equal(restoredPhoto.status, 200);
    assert.deepEqual(restoredPhoto.buf, JPEG);

    const malformed = await api(ctx, admin, "POST", "/api/calth/import?preview=1", "{not json");
    assert.equal(malformed.status, 400);
    const badState = await api(ctx, admin, "POST", "/api/calth/import?preview=1", { hello: 1 });
    assert.equal(badState.status, 400);

    const slip = packZip([
      { name: "state.json", data: Buffer.from(JSON.stringify(emptyState())) },
      { name: "../escape.jpg", data: JPEG }
    ]);
    const slipped = await api(ctx, admin, "POST", "/api/calth/import?preview=1", slip, {
      "Content-Type": "application/zip"
    });
    assert.equal(slipped.status, 400, slipped.text);
    assert.match(slipped.json.error, /unsafe path|Unexpected file/);
    assert.equal(fs.existsSync(path.join(os.tmpdir(), "escape.jpg")), false);
    assert.equal(fs.existsSync(path.join(ctx.dataDir, "escape.jpg")), false);

    const nested = packZip([
      { name: "state.json", data: Buffer.from(JSON.stringify(emptyState())) },
      { name: "photos/../../etc/passwd", data: JPEG }
    ]);
    const nestedRes = await api(ctx, admin, "POST", "/api/calth/import?preview=1", nested, {
      "Content-Type": "application/zip"
    });
    assert.equal(nestedRes.status, 400);

    const before = fs.readFileSync(path.join(ctx.dataDir, "calth", "state.json"), "utf8");
    const stale = await api(ctx, admin, "POST", "/api/calth/import", {
      confirm: "IMPORT",
      import_token: previewZip.json.import_token
    });
    assert.equal(stale.status, 400);
    assert.equal(fs.readFileSync(path.join(ctx.dataDir, "calth", "state.json"), "utf8"), before);
  } finally {
    await ctx.stop();
  }
});

test("Calth data stays off public routes, Sunset pages, and Sunset backup JSON", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", sampleState())).status, 200);
    const photo = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(photo.status, 201, photo.text);

    const publicPaths = [
      "/api/public/counts",
      "/api/public/players",
      "/api/public/forces",
      "/api/public/systems",
      "/api/public/games",
      "/api/public/meta",
      "/api/public/calth",
      "/",
      "/index.html",
      "/campaign_map.html",
      "/games.html",
      "/health",
      "/api/health"
    ];
    for (const pathname of publicPaths) {
      const res = await api(ctx, null, "GET", pathname);
      assertNoCalthLeak(res.text, pathname);
      if (pathname === "/api/public/counts") {
        assert.deepEqual(Object.keys(res.json).sort(), ["battles", "forces", "players", "systems"]);
      }
    }

    const anonPhoto = await api(ctx, null, "GET", photo.json.url);
    assert.equal(anonPhoto.status, 401);
    const anonStateFile = await api(ctx, null, "GET", "/data/calth/state.json");
    assert.equal(anonStateFile.status, 404);
    const anonCalthPage = await api(ctx, null, "GET", "/calth");
    assert.equal(anonCalthPage.status, 404);

    const backup = await api(ctx, admin, "GET", "/api/admin/backup");
    assert.equal(backup.status, 200);
    assert.equal(backup.json.format, "sunset-heresy-backup");
    assert.equal(Object.prototype.hasOwnProperty.call(backup.json, "calth"), false);
    assertNoCalthLeak(backup.text, "sunset json backup");

    const archive = await api(ctx, admin, "GET", "/api/admin/backup/archive");
    assert.equal(archive.status, 200);
    assert.equal(archive.headers.get("content-type"), "application/zip");
    const unpacked = unpackZip(archive.buf);
    assert.equal(unpacked.ok, true, unpacked.error);
    const sunset = JSON.parse(unpacked.files["sunset-heresy-backup.json"].toString("utf8"));
    assert.equal(sunset.format, "sunset-heresy-backup");
    assert.equal(JSON.parse(unpacked.files["calth/state.json"].toString("utf8")).games["1"].notes, SECRET_NOTE);

    const player = await signup(ctx, admin, "calth_archive_player");
    assert.equal((await api(ctx, player, "GET", "/api/admin/backup/archive")).status, 403);
    assert.equal((await api(ctx, null, "GET", "/api/admin/backup/archive")).status, 401);

    const preview = await api(ctx, admin, "POST", "/api/admin/backup/preview", backup.json);
    assert.equal(preview.status, 200, preview.text);
    const restored = await api(ctx, admin, "POST", "/api/admin/backup/restore", {
      confirm: "RESTORE",
      restore_token: preview.json.restore_token
    });
    assert.equal(restored.status, 200, restored.text);
    assert.equal((await api(ctx, admin, "GET", "/api/calth/state")).json.games["1"].notes, SECRET_NOTE);
  } finally {
    await ctx.stop();
  }
});

test("export refuses a zip that import would reject when a referenced photo is missing", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const uploaded = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(uploaded.status, 201, uploaded.text);
    const withPhoto = sampleState();
    withPhoto.games["1"].photos = [{ id: uploaded.json.id, caption: "Gate", include: true }];
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", withPhoto)).status, 200);

    const blockedDelete = await api(ctx, admin, "DELETE", uploaded.json.url);
    assert.equal(blockedDelete.status, 409, blockedDelete.text);

    const photoPath = photoFiles(ctx.dataDir).find((name) => name.startsWith(uploaded.json.id + "."));
    fs.unlinkSync(path.join(ctx.dataDir, "calth", "photos", photoPath));
    const missingExport = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(missingExport.status, 409, missingExport.text);
    assert.deepEqual(missingExport.json.missing_photos, [uploaded.json.id]);

    const archive = await api(ctx, admin, "GET", "/api/admin/backup/archive");
    assert.equal(archive.status, 200);
    const unpackedArchive = unpackZip(archive.buf);
    assert.equal(unpackedArchive.ok, true, unpackedArchive.error);
    assert.match(unpackedArchive.files["calth/MISSING_PHOTOS.txt"].toString("utf8"), new RegExp(uploaded.json.id));

    const cleared = sampleState();
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", cleared)).status, 200);
    const jsonExport = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(jsonExport.status, 200, jsonExport.text);
    const preview = await api(ctx, admin, "POST", "/api/calth/import?preview=1", jsonExport.json);
    assert.equal(preview.status, 200, preview.text);
    const confirmed = await api(ctx, admin, "POST", "/api/calth/import", {
      confirm: "IMPORT",
      import_token: preview.json.import_token
    });
    assert.equal(confirmed.status, 200, confirmed.text);
  } finally {
    await ctx.stop();
  }
});

test("a failed zip import leaves the previous Calth state and photos intact", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const uploaded = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    const withPhoto = sampleState();
    withPhoto.games["1"].photos = [{ id: uploaded.json.id, caption: "Gate", include: true }];
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", withPhoto)).status, 200);
    const zipExport = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(zipExport.status, 200);

    const replacement = emptyState();
    replacement.games["1"].notes = "should-not-land";
    replacement.games["1"].photos = [{ id: uploaded.json.id, caption: "Gate", include: true }];
    const replacementZip = packZip([
      { name: "state.json", data: Buffer.from(JSON.stringify(replacement)) },
      { name: "photos/" + uploaded.json.id + ".jpg", data: JPEG }
    ]);
    const preview = await api(ctx, admin, "POST", "/api/calth/import?preview=1", replacementZip, {
      "Content-Type": "application/zip"
    });
    assert.equal(preview.status, 200, preview.text);

    const calthDir = path.join(ctx.dataDir, "calth");
    fs.chmodSync(calthDir, 0o555);
    const failed = await api(ctx, admin, "POST", "/api/calth/import", {
      confirm: "IMPORT",
      import_token: preview.json.import_token
    });
    fs.chmodSync(calthDir, 0o755);
    assert.equal(failed.status >= 500, true, failed.text);
    assert.equal((await api(ctx, admin, "GET", "/api/calth/state")).json.games["1"].notes, SECRET_NOTE);
    const photo = await api(ctx, admin, "GET", uploaded.json.url);
    assert.equal(photo.status, 200);
    assert.deepEqual(photo.buf, JPEG);

    const zipPreview = await api(ctx, admin, "POST", "/api/calth/import?preview=1", zipExport.buf, {
      "Content-Type": "application/zip"
    });
    assert.equal(zipPreview.status, 200, zipPreview.text);
    const zipWrite = await api(ctx, admin, "POST", "/api/calth/import", {
      confirm: "IMPORT",
      import_token: zipPreview.json.import_token
    });
    assert.equal(zipWrite.status, 200, zipWrite.text);
    assert.equal((await api(ctx, admin, "GET", "/api/calth/state")).json.games["1"].photos[0].id, uploaded.json.id);
  } finally {
    try {
      fs.chmodSync(path.join(ctx.dataDir, "calth"), 0o755);
    } catch (_) {}
    await ctx.stop();
  }
});

test("a corrupt Calth state file does not break the combined admin archive", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", sampleState())).status, 200);
    fs.writeFileSync(path.join(ctx.dataDir, "calth", "state.json"), "{not-valid-calth");

    const archive = await api(ctx, admin, "GET", "/api/admin/backup/archive");
    assert.equal(archive.status, 200, archive.text);
    assert.equal(archive.headers.get("content-type"), "application/zip");
    const unpacked = unpackZip(archive.buf);
    assert.equal(unpacked.ok, true, unpacked.error);
    const sunset = JSON.parse(unpacked.files["sunset-heresy-backup.json"].toString("utf8"));
    assert.equal(sunset.format, "sunset-heresy-backup");
    assert.equal(unpacked.files["calth/state.json"].toString("utf8"), "{not-valid-calth");
    assert.match(unpacked.files["calth/STATE_UNREADABLE.txt"].toString("utf8"), /could not be read/);

    const sunsetBackup = await api(ctx, admin, "GET", "/api/admin/backup");
    assert.equal(sunsetBackup.status, 200);
    assert.equal(sunsetBackup.json.format, "sunset-heresy-backup");
  } finally {
    await ctx.stop();
  }
});

test("orphan photos count toward quota and are removed after state no longer references them", async () => {
  const ctx = startServer({ CALTH_PHOTOS_MAX_COUNT: "2" });
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const first = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    const second = await api(ctx, admin, "POST", "/api/calth/photos", PNG, { "Content-Type": "image/png" });
    assert.equal(first.status, 201, first.text);
    assert.equal(second.status, 201, second.text);
    const blocked = await api(ctx, admin, "POST", "/api/calth/photos", WEBP, { "Content-Type": "image/webp" });
    assert.equal(blocked.status, 413, blocked.text);

    const jsonExport = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(jsonExport.status, 200, jsonExport.text);
    assert.equal(jsonExport.json.games["1"].photos.length, 0);

    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", emptyState())).status, 200);
    assert.equal(photoFiles(ctx.dataDir).length, 2);
    const dayOld = new Date(Date.now() - 25 * 60 * 60 * 1000);
    for (const name of photoFiles(ctx.dataDir)) {
      fs.utimesSync(path.join(ctx.dataDir, "calth", "photos", name), dayOld, dayOld);
    }
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", emptyState())).status, 200);
    assert.equal(photoFiles(ctx.dataDir).length, 2);
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    for (const name of photoFiles(ctx.dataDir)) {
      fs.utimesSync(path.join(ctx.dataDir, "calth", "photos", name), old, old);
    }
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", emptyState())).status, 200);
    assert.equal(photoFiles(ctx.dataDir).length, 0);

    const kept = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(kept.status, 201, kept.text);
    const withPhoto = emptyState();
    withPhoto.games["1"].photos = [{ id: kept.json.id, caption: "Keep", include: true }];
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", withPhoto)).status, 200);
    const orphan = await api(ctx, admin, "POST", "/api/calth/photos", PNG, { "Content-Type": "image/png" });
    assert.equal(orphan.status, 201, orphan.text);
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", withPhoto)).status, 200);
    assert.equal(photoFiles(ctx.dataDir).some((name) => name.startsWith(kept.json.id + ".")), true);
    assert.equal(photoFiles(ctx.dataDir).some((name) => name.startsWith(orphan.json.id + ".")), true);
    const orphanName = photoFiles(ctx.dataDir).find((name) => name.startsWith(orphan.json.id + "."));
    fs.utimesSync(path.join(ctx.dataDir, "calth", "photos", orphanName), dayOld, dayOld);
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", withPhoto)).status, 200);
    assert.equal(photoFiles(ctx.dataDir).some((name) => name.startsWith(orphan.json.id + ".")), true);
    fs.utimesSync(path.join(ctx.dataDir, "calth", "photos", orphanName), old, old);
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", withPhoto)).status, 200);
    assert.equal(photoFiles(ctx.dataDir).some((name) => name.startsWith(orphan.json.id + ".")), false);

    const zipExport = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(zipExport.status, 200);
    const unpacked = unpackZip(zipExport.buf);
    assert.equal(unpacked.ok, true, unpacked.error);
    assert.equal(Object.keys(unpacked.files).filter((name) => name.startsWith("photos/")).length, 1);
    const preview = await api(ctx, admin, "POST", "/api/calth/import?preview=1", zipExport.buf, {
      "Content-Type": "application/zip"
    });
    assert.equal(preview.status, 200, preview.text);
  } finally {
    await ctx.stop();
  }
});

test("zip import accepts a photos directory entry and still rejects unsafe paths", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const state = emptyState();
    state.games["1"].photos = [{ id: "gatephoto", caption: "Gate", include: true }];
    const zip = packZip([
      { name: "photos/", data: Buffer.alloc(0) },
      { name: "state.json", data: Buffer.from(JSON.stringify(state)) },
      { name: "photos/gatephoto.jpg", data: JPEG }
    ]);
    const preview = await api(ctx, admin, "POST", "/api/calth/import?preview=1", zip, {
      "Content-Type": "application/zip"
    });
    assert.equal(preview.status, 200, preview.text);
    assert.equal(preview.json.preview.photo_files, 1);
    const confirmed = await api(ctx, admin, "POST", "/api/calth/import", {
      confirm: "IMPORT",
      import_token: preview.json.import_token
    });
    assert.equal(confirmed.status, 200, confirmed.text);
    const photo = await api(ctx, admin, "GET", "/api/calth/photos/gatephoto");
    assert.equal(photo.status, 200);
    assert.deepEqual(photo.buf, JPEG);

    const slipDir = packZip([
      { name: "../", data: Buffer.alloc(0) },
      { name: "state.json", data: Buffer.from(JSON.stringify(emptyState())) }
    ]);
    const slipped = await api(ctx, admin, "POST", "/api/calth/import?preview=1", slipDir, {
      "Content-Type": "application/zip"
    });
    assert.equal(slipped.status, 400, slipped.text);
    assert.match(slipped.json.error, /unsafe path/);

    const absolute = packZip([
      { name: "/photos/", data: Buffer.alloc(0) },
      { name: "state.json", data: Buffer.from(JSON.stringify(emptyState())) }
    ]);
    const absoluteRes = await api(ctx, admin, "POST", "/api/calth/import?preview=1", absolute, {
      "Content-Type": "application/zip"
    });
    assert.equal(absoluteRes.status, 400, absoluteRes.text);
  } finally {
    await ctx.stop();
  }
});

test("a stale save does not delete a photograph uploaded by another tab", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", sampleState())).status, 200);
    const tabB = (await api(ctx, admin, "GET", "/api/calth/state")).json;
    const uploaded = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(uploaded.status, 201, uploaded.text);

    const staleSave = await api(ctx, admin, "PUT", "/api/calth/state", tabB);
    assert.equal(staleSave.status, 200, staleSave.text);
    const stillThere = await api(ctx, admin, "GET", uploaded.json.url);
    assert.equal(stillThere.status, 200);
    assert.deepEqual(stillThere.buf, JPEG);

    const tabA = sampleState();
    tabA.games["1"].photos = [{ id: uploaded.json.id, caption: "Gate", include: true }];
    const attached = await api(ctx, admin, "PUT", "/api/calth/state", tabA);
    assert.equal(attached.status, 200, attached.text);
    assert.equal((await api(ctx, admin, "GET", uploaded.json.url)).status, 200);
    const exported = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(exported.status, 200, exported.text);
    assert.equal(exported.headers.get("content-type"), "application/zip");

    const missing = sampleState();
    missing.games["1"].photos = [{ id: "nosuchphoto", caption: "Gone", include: true }];
    const rejected = await api(ctx, admin, "PUT", "/api/calth/state", missing);
    assert.equal(rejected.status, 409, rejected.text);
    assert.deepEqual(rejected.json.missing_photos, ["nosuchphoto"]);
    assert.equal((await api(ctx, admin, "GET", "/api/calth/state")).json.games["1"].photos[0].id, uploaded.json.id);
  } finally {
    await ctx.stop();
  }
});

test("simultaneous state saves keep a freshly uploaded photograph", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", sampleState())).status, 200);
    const uploaded = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(uploaded.status, 201, uploaded.text);

    const stale = sampleState();
    const attached = sampleState();
    attached.games["1"].photos = [{ id: uploaded.json.id, caption: "Gate", include: true }];
    const [first, second] = await Promise.all([
      api(ctx, admin, "PUT", "/api/calth/state", stale),
      api(ctx, admin, "PUT", "/api/calth/state", attached)
    ]);
    assert.equal(first.status, 200, first.text);
    assert.equal(second.status, 200, second.text);

    const current = (await api(ctx, admin, "GET", "/api/calth/state")).json;
    const referenced = current.games["1"].photos.some((photo) => photo.id === uploaded.json.id);
    const present = (await api(ctx, admin, "GET", uploaded.json.url)).status === 200;
    assert.equal(referenced && !present, false, "a successful save left a dangling photograph reference");
    if (referenced) {
      const exported = await api(ctx, admin, "GET", "/api/calth/export");
      assert.equal(exported.status, 200, exported.text);
    } else {
      assert.equal(present, true, "the stale save deleted a photograph that had never been attached");
    }
  } finally {
    await ctx.stop();
  }
});

test("DELETE does not remove a photograph when Calth state cannot be read", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const uploaded = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(uploaded.status, 201, uploaded.text);
    const withPhoto = sampleState();
    withPhoto.games["1"].photos = [{ id: uploaded.json.id, caption: "Gate", include: true }];
    assert.equal((await api(ctx, admin, "PUT", "/api/calth/state", withPhoto)).status, 200);

    fs.writeFileSync(path.join(ctx.dataDir, "calth", "state.json"), "{not-valid-calth");
    const deleted = await api(ctx, admin, "DELETE", uploaded.json.url);
    assert.equal(deleted.status, 500, deleted.text);
    assert.equal(photoFiles(ctx.dataDir).some((name) => name.startsWith(uploaded.json.id + ".")), true);
  } finally {
    await ctx.stop();
  }
});

test("JSON import with missing photos does not lock later saves or deletes", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const imported = sampleState();
    imported.games["1"].photos = [
      { id: "devicephoto1", caption: "One", include: true },
      { id: "devicephoto2", caption: "Two", include: true }
    ];
    const preview = await api(ctx, admin, "POST", "/api/calth/import?preview=1", imported);
    assert.equal(preview.status, 200, preview.text);
    assert.deepEqual(preview.json.preview.missing_photos, ["devicephoto1", "devicephoto2"]);
    const confirmed = await api(ctx, admin, "POST", "/api/calth/import", {
      confirm: "IMPORT",
      import_token: preview.json.import_token
    });
    assert.equal(confirmed.status, 200, confirmed.text);

    const resave = await api(ctx, admin, "PUT", "/api/calth/state", imported);
    assert.equal(resave.status, 200, resave.text);
    imported.games["1"].notes = "edited after json import";
    const edited = await api(ctx, admin, "PUT", "/api/calth/state", imported);
    assert.equal(edited.status, 200, edited.text);
    assert.equal(edited.json.games["1"].notes, "edited after json import");

    const blockedExport = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(blockedExport.status, 409, blockedExport.text);
    assert.deepEqual(blockedExport.json.missing_photos, ["devicephoto1", "devicephoto2"]);

    const introduced = JSON.parse(JSON.stringify(imported));
    introduced.games["2"].photos = [{ id: "brandnewmissing", caption: "New", include: true }];
    const rejected = await api(ctx, admin, "PUT", "/api/calth/state", introduced);
    assert.equal(rejected.status, 409, rejected.text);
    assert.deepEqual(rejected.json.missing_photos, ["brandnewmissing"]);

    const cleared = await api(ctx, admin, "DELETE", "/api/calth/photos/devicephoto1");
    assert.equal(cleared.status, 200, cleared.text);
    assert.equal(cleared.json.cleared_reference, true);
    const afterClear = (await api(ctx, admin, "GET", "/api/calth/state")).json;
    assert.equal(afterClear.games["1"].photos.some((photo) => photo.id === "devicephoto1"), false);
    assert.equal(afterClear.games["1"].photos.some((photo) => photo.id === "devicephoto2"), true);

    const stillBlocked = await api(ctx, admin, "DELETE", "/api/calth/photos/devicephoto2");
    assert.equal(stillBlocked.status, 200, stillBlocked.text);
    const exportAfter = await api(ctx, admin, "GET", "/api/calth/export");
    assert.equal(exportAfter.status, 200, exportAfter.text);
  } finally {
    await ctx.stop();
  }
});

function rawRequest(ctx, token, method, pathname) {
  return new Promise((resolve, reject) => {
    const url = new URL(ctx.base);
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: pathname,
        method,
        headers: token ? { Authorization: "Bearer " + token } : {}
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          resolve({ status: res.statusCode, text: buf.toString("utf8"), buf, headers: res.headers });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function calthEntries(dataDir) {
  const dir = path.join(dataDir, "calth");
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

test("HEAD on Calth GET routes matches GET without a body", async () => {
  const ctx = startServer();
  try {
    await ctx.ready;
    const admin = await adminToken(ctx);
    const player = await signup(ctx, admin, "calth-head-player");
    const upload = await api(ctx, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(upload.status, 201, upload.text);

    for (const pathname of ["/api/calth/state", "/api/calth/export", upload.json.url, "/api/calth/photos/pmissingmissing"]) {
      const get = await rawRequest(ctx, admin, "GET", pathname);
      const head = await rawRequest(ctx, admin, "HEAD", pathname);
      assert.equal(head.status, get.status, pathname);
      assert.equal(head.buf.length, 0, pathname + " HEAD returned a body");
      assert.equal(head.headers["content-type"], get.headers["content-type"], pathname);
    }
    const state = await rawRequest(ctx, admin, "HEAD", "/api/calth/state");
    assert.equal(state.status, 200);

    assert.equal((await rawRequest(ctx, admin, "HEAD", "/api/calth/import")).status, 405);
    assert.equal((await rawRequest(ctx, null, "HEAD", "/api/calth/state")).status, 401);
    assert.equal((await rawRequest(ctx, player, "HEAD", "/api/calth/state")).status, 403);
  } finally {
    await ctx.stop();
  }
});

test("startup removes folders left by crashed zip imports but keeps the only photo copy", async () => {
  const first = startServer();
  let dataDir;
  try {
    await first.ready;
    dataDir = first.dataDir;
    const admin = await adminToken(first);
    const upload = await api(first, admin, "POST", "/api/calth/photos", JPEG, { "Content-Type": "image/jpeg" });
    assert.equal(upload.status, 201, upload.text);
  } finally {
    await first.stop();
  }
  const root = path.join(dataDir, "calth");
  const live = path.join(root, "photos");
  const liveFiles = fs.readdirSync(live).sort();
  assert.equal(liveFiles.length, 1);

  // Leftovers while the live photos directory exists.
  fs.mkdirSync(path.join(root, "photos-import-00aa11bb"));
  fs.writeFileSync(path.join(root, "photos-import-00aa11bb", "staged.jpg"), JPEG);
  fs.mkdirSync(path.join(root, "photos.prev-00aa11bb"));
  const second = startServer({ DATA_DIR: dataDir });
  try {
    await second.ready;
    assert.deepEqual(calthEntries(dataDir).filter((name) => name !== "state.json"), ["photos"]);
    assert.deepEqual(fs.readdirSync(live).sort(), liveFiles);
  } finally {
    await second.stop();
  }

  // Crash after the live photos were moved aside and before the new ones were swapped in.
  fs.renameSync(live, path.join(root, "photos.prev-11223344"));
  fs.mkdirSync(path.join(root, "photos-import-11223344"));
  fs.writeFileSync(path.join(root, "state.json.import-11223344"), "{}\n");
  fs.mkdirSync(path.join(root, "photos.prev-55667788"));
  const third = startServer({ DATA_DIR: dataDir });
  try {
    await third.ready;
    assert.equal(fs.existsSync(live), true, "previous photos were not restored");
    assert.deepEqual(fs.readdirSync(live).sort(), liveFiles);
    assert.deepEqual(fs.readFileSync(path.join(live, liveFiles[0])), JPEG);
    assert.equal(calthEntries(dataDir).some((name) => name.startsWith("photos-import-") || name.startsWith("photos.prev-")), false);
    const admin = await adminToken(third);
    const photo = await api(third, admin, "GET", "/api/calth/photos/" + liveFiles[0].split(".")[0]);
    assert.equal(photo.status, 200);
    assert.deepEqual(photo.buf, JPEG);
  } finally {
    await third.stop();
  }
});
