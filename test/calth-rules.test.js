"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");

function load(rel) {
  return import(pathToFileURL(path.join(ROOT, rel)).href);
}

test("Calth momentum, photographs, and save sequencing", async () => {
  const rules = await load("calth/js/rules.js");
  const photos = await load("calth/js/photos.js");
  const queue = await load("calth/js/save-queue.js");
  const image = await load("calth/js/photo-image.js");

  const won = rules.setScore(rules.emptyState(), 1, { vpUm: 12, vpWb: 5 });
  assert.equal(won.ok, true, won.error);
  assert.deepEqual(rules.momentumForGame(won.state.games["1"]), { winner: "um", um: 2, wb: 0 });

  assert.deepEqual(photos.fittedSize(4000, 2000), { width: 1600, height: 800 });
  assert.deepEqual(photos.orientedDimensions(40, 20, 7), { width: 20, height: 40 });

  let state = rules.emptyState();
  for (let i = 0; i < photos.MAX_PHOTOS; i++) {
    const added = rules.addPhoto(state, 1, { id: "p" + i, caption: "", include: true });
    assert.equal(added.ok, true, added.error);
    state = added.state;
  }
  const extra = rules.addPhoto(state, 1, { id: "overflow", caption: "", include: true });
  assert.equal(extra.ok, false);

  const saves = queue.createSaveQueue();
  const first = saves.markEdit();
  saves.markEdit();
  assert.equal(queue.shouldApplySave(first, saves.current()), false);
  const order = [];
  await Promise.all([
    saves.enqueue(async () => {
      order.push("a");
    }),
    saves.enqueue(async () => {
      order.push("b");
    })
  ]);
  assert.deepEqual(order, ["a", "b"]);
  const cloned = queue.cloneState(won.state);
  cloned.games["1"].vpUm = 1;
  assert.equal(won.state.games["1"].vpUm, 12);

  const calls = [];
  const ctx = {
    save() { calls.push("save"); },
    translate() { calls.push("translate"); },
    rotate() { calls.push("rotate"); },
    scale(x, y) { calls.push(["scale", x, y]); },
    drawImage() { calls.push("draw"); },
    restore() { calls.push("restore"); }
  };
  image.drawOriented(ctx, {}, 7, 20, 40);
  assert.deepEqual(calls.find((call) => Array.isArray(call)), ["scale", 1, -1]);
});
