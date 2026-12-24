"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");
const ADMIN_PW = "test-admin-pw-123";
const CHROME = process.env.CHROME || "google-chrome";
const chromeProbe = spawnSync(CHROME, ["--version"], { encoding: "utf8" });
const chromeReady = !chromeProbe.error && chromeProbe.status === 0;

function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-calth-browser-"));
  const port = 39000 + Math.floor(Math.random() * 15000);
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
    base: "http://127.0.0.1:" + port,
    ready,
    stop() {
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          fs.rmSync(dataDir, { recursive: true, force: true });
          resolve();
        };
        child.removeAllListeners("exit");
        child.once("exit", finish);
        child.kill("SIGTERM");
        setTimeout(() => {
          child.kill("SIGKILL");
          finish();
        }, 2000);
      });
    }
  };
}

async function login(base) {
  const res = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login: "admin", password: ADMIN_PW })
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  return body.token;
}

function withOrientation(jpeg, orientation) {
  const entries = 1;
  const tiff = 8 + 2 + entries * 12 + 4;
  const segment = Buffer.alloc(6 + tiff);
  segment.write("Exif\0\0", 0, "binary");
  segment[6] = 0x49;
  segment[7] = 0x49;
  segment.writeUInt16LE(42, 8);
  segment.writeUInt32LE(8, 10);
  segment.writeUInt16LE(entries, 14);
  segment.writeUInt16LE(0x0112, 16);
  segment.writeUInt16LE(3, 18);
  segment.writeUInt32LE(1, 20);
  segment.writeUInt16LE(orientation, 24);
  segment.writeUInt32LE(0, 28);
  const app1 = Buffer.alloc(4 + segment.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(segment.length + 2, 2);
  segment.copy(app1, 4);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else {
      for (const listener of listeners) listener(msg);
    }
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  return {
    ready,
    on(listener) { listeners.push(listener); },
    send(method, params = {}) {
      const thisId = ++id;
      ws.send(JSON.stringify({ id: thisId, method, params }));
      return new Promise((resolve, reject) => pending.set(thisId, { resolve, reject }));
    },
    close() { ws.close(); }
  };
}

async function launchChrome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-calth-chrome-"));
  const port = 42000 + Math.floor(Math.random() * 10000);
  const child = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--remote-debugging-port=" + port,
    "--user-data-dir=" + dir,
    "about:blank"
  ], { stdio: ["ignore", "pipe", "pipe"] });
  const started = Date.now();
  let version = null;
  while (Date.now() - started < 8000) {
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/json/version");
      if (res.ok) {
        version = await res.json();
        break;
      }
    } catch (_) {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!version) {
    child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error("Chrome did not start");
  }
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  const pageTarget = targets.find((item) => item.type === "page") || targets[0];
  const page = cdp(pageTarget.webSocketDebuggerUrl);
  await page.ready;
  await page.send("Network.enable");
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("DOM.enable");
  return {
    page,
    async stop() {
      page.close();
      await new Promise((resolve) => {
        child.once("exit", resolve);
        child.kill("SIGTERM");
        setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 2000);
      });
      for (let attempt = 0; attempt < 8; attempt++) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
          break;
        } catch (err) {
          if (attempt === 7) throw err;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
    }
  };
}

async function evaluate(page, expression) {
  const result = await page.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "evaluate failed");
  }
  return result.result.value;
}

async function openCalth(page, base, token) {
  await page.send("Network.setCookie", {
    name: "sh_session",
    value: token,
    url: base + "/",
    path: "/"
  });
  await page.send("Page.navigate", { url: base + "/calth" });
  const started = Date.now();
  while (Date.now() - started < 8000) {
    const ready = await evaluate(page, "Boolean(document.getElementById('game-1'))");
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Calth page did not load");
}

test("Chrome keeps orientation 6 and 7 photographs upright", { timeout: 30000, skip: !chromeReady }, async () => {
  const ctx = startServer();
  const chrome = await launchChrome();
  try {
    await ctx.ready;
    const token = await login(ctx.base);
    await openCalth(chrome.page, ctx.base, token);
    const plain = await evaluate(chrome.page, `(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 80;
      canvas.height = 40;
      const g = canvas.getContext("2d");
      g.fillStyle = "#ff0000";
      g.fillRect(0, 0, 40, 40);
      g.fillStyle = "#0000ff";
      g.fillRect(40, 0, 40, 40);
      return canvas.toDataURL("image/jpeg", 0.92).split(",")[1];
    })()`);
    const jpeg = Buffer.from(plain, "base64");
    for (const orientation of [6, 7]) {
      const tagged = withOrientation(jpeg, orientation).toString("base64");
      const prepared = await evaluate(chrome.page, `(async () => {
        const mod = await import("/calth/js/photo-image.js");
        const raw = Uint8Array.from(atob(${JSON.stringify(tagged)}), (ch) => ch.charCodeAt(0));
        const file = new File([raw], "orient.jpg", { type: "image/jpeg" });
        const photo = await mod.preparePhoto(file);
        const bitmap = await createImageBitmap(new Blob([photo.bytes], { type: photo.type }));
        return { width: photo.width, height: photo.height, bitmapWidth: bitmap.width, bitmapHeight: bitmap.height };
      })()`);
      assert.equal(prepared.width, 40, "orientation " + orientation + " width");
      assert.equal(prepared.height, 80, "orientation " + orientation + " height");
      assert.equal(prepared.bitmapWidth, 40);
      assert.equal(prepared.bitmapHeight, 80);
    }

    const square = await evaluate(chrome.page, `(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 40;
      canvas.height = 40;
      const g = canvas.getContext("2d");
      g.fillStyle = "#ff0000";
      g.fillRect(0, 0, 20, 20);
      g.fillStyle = "#00ff00";
      g.fillRect(20, 0, 20, 20);
      g.fillStyle = "#0000ff";
      g.fillRect(0, 20, 20, 20);
      g.fillStyle = "#ffff00";
      g.fillRect(20, 20, 20, 20);
      return canvas.toDataURL("image/jpeg", 0.95).split(",")[1];
    })()`);
    const squareTagged = withOrientation(Buffer.from(square, "base64"), 6).toString("base64");
    const squarePhoto = await evaluate(chrome.page, `(async () => {
      const mod = await import("/calth/js/photo-image.js");
      const raw = Uint8Array.from(atob(${JSON.stringify(squareTagged)}), (ch) => ch.charCodeAt(0));
      const oriented = await createImageBitmap(new Blob([raw], { type: "image/jpeg" }));
      const sample = (bitmap, x, y) => {
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const g = canvas.getContext("2d");
        g.drawImage(bitmap, 0, 0);
        return [...g.getImageData(x, y, 1, 1).data.slice(0, 3)];
      };
      const expected = sample(oriented, 8, 8);
      const file = new File([raw], "square.jpg", { type: "image/jpeg" });
      const photo = await mod.preparePhoto(file);
      const bitmap = await createImageBitmap(new Blob([photo.bytes], { type: photo.type }));
      return {
        width: photo.width,
        height: photo.height,
        expected,
        actual: sample(bitmap, 8, 8)
      };
    })()`);
    assert.equal(squarePhoto.width, 40);
    assert.equal(squarePhoto.height, 40);
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(squarePhoto.actual[i] - squarePhoto.expected[i]) < 40, "square orientation 6 pixel " + i);
    }
  } finally {
    try { await chrome.stop(); } finally { await ctx.stop(); }
  }
});

test("later Calth edits survive a slow save, reset, and a failed photo file delete", { timeout: 40000, skip: !chromeReady }, async () => {
  const ctx = startServer();
  const chrome = await launchChrome();
  try {
    await ctx.ready;
    const token = await login(ctx.base);
    await openCalth(chrome.page, ctx.base, token);

    let delayPut = 0;
    let failDelete = false;
    chrome.page.on(async (msg) => {
      if (msg.method !== "Fetch.requestPaused") return;
      const request = msg.params.request;
      const id = msg.params.requestId;
      try {
        if (failDelete && request.method === "DELETE" && request.url.includes("/api/calth/photos/")) {
          await chrome.page.send("Fetch.fulfillRequest", {
            requestId: id,
            responseCode: 500,
            responseHeaders: [{ name: "Content-Type", value: "application/json" }],
            body: Buffer.from(JSON.stringify({ error: "delete failed" })).toString("base64")
          });
          return;
        }
        if (delayPut && request.method === "PUT" && request.url.includes("/api/calth/state")) {
          const wait = delayPut;
          delayPut = 0;
          await new Promise((resolve) => setTimeout(resolve, wait));
        }
        await chrome.page.send("Fetch.continueRequest", { requestId: id });
      } catch (_) {}
    });
    await chrome.page.send("Fetch.enable", { patterns: [{ urlPattern: "*api/calth/*", requestStage: "Request" }] });

    await evaluate(chrome.page, `document.getElementById("game-1").open = true`);
    delayPut = 700;
    await evaluate(chrome.page, `(() => {
      const input = document.getElementById("vp-um-1");
      input.value = "4";
      input.dispatchEvent(new Event("change"));
      input.value = "9";
      input.dispatchEvent(new Event("change"));
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const afterEdits = await (await fetch(ctx.base + "/api/calth/state", { headers: { Authorization: "Bearer " + token } })).json();
    assert.equal(afterEdits.games["1"].vpUm, 9);

    const jpeg = await evaluate(chrome.page, `(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 24;
      canvas.getContext("2d").fillStyle = "#cca55c";
      canvas.getContext("2d").fillRect(0, 0, 32, 24);
      return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
    })()`);
    const photoPath = path.join(os.tmpdir(), "calth-browser-photo-" + process.pid + ".jpg");
    fs.writeFileSync(photoPath, Buffer.from(jpeg, "base64"));

    delayPut = 800;
    await evaluate(chrome.page, `window.confirm = () => true`);
    await evaluate(chrome.page, `[...document.querySelectorAll("button")].find((button) => button.textContent === "Reset").click()`);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const doc = await chrome.page.send("DOM.getDocument", { depth: -1 });
    const input = await chrome.page.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "#photos-1" });
    await chrome.page.send("DOM.setFileInputFiles", { nodeId: input.nodeId, files: [photoPath] });
    await evaluate(chrome.page, `document.getElementById("photos-1").dispatchEvent(new Event("change"))`);
    await new Promise((resolve) => setTimeout(resolve, 2200));
    const preview = await evaluate(chrome.page, `(() => {
      const img = document.querySelector("#game-1 .photo-card img");
      return img ? { src: img.src, complete: img.complete, width: img.naturalWidth } : null;
    })()`);
    assert.ok(preview && preview.src.startsWith("blob:"), "photo preview missing after reset race");
    assert.equal(preview.complete, true);
    assert.ok(preview.width > 0);

    failDelete = true;
    await evaluate(chrome.page, `document.querySelector("#game-1 .photo-card button.danger").click()`);
    await new Promise((resolve) => setTimeout(resolve, 800));
    const listed = await evaluate(chrome.page, `document.querySelectorAll("#game-1 .photo-card").length`);
    assert.equal(listed, 0);
    const warning = await evaluate(chrome.page, `document.querySelector(".flash") && document.querySelector(".flash").textContent`);
    assert.match(warning || "", /could not be deleted/);

    failDelete = false;
    await evaluate(chrome.page, `(() => {
      const input = document.getElementById("vp-wb-1");
      input.value = "2";
      input.dispatchEvent(new Event("change"));
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 800));
    const afterDelete = await (await fetch(ctx.base + "/api/calth/state", { headers: { Authorization: "Bearer " + token } })).json();
    assert.equal(afterDelete.games["1"].vpWb, 2);
    assert.equal((afterDelete.games["1"].photos || []).length, 0);
  } finally {
    fs.rmSync(path.join(os.tmpdir(), "calth-browser-photo-" + process.pid + ".jpg"), { force: true });
    try { await chrome.stop(); } finally { await ctx.stop(); }
  }
});
