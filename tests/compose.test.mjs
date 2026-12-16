// Run from the project folder: node --test tests/compose.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

for (const file of ["template", "fabric", "items", "outfit", "project", "compose", "history"]) await import(`../js/${file}.js`);
const { template, outfit: O, project: P, compose, history } = globalThis.RCG;
const golden = JSON.parse(readFileSync(new URL("./golden/sheets.json", import.meta.url), "utf8"));
const hash = data => createHash("sha256").update(data).digest("hex");

test("every built-in garment worn alone paints the same pixels as before the refactor", () => {
  for (const [id, expected] of Object.entries(golden.alone)) {
    const item = O.byId.get(id), project = P.blank();
    P.wear(project, item, true);
    assert.deepEqual(P.validate(project), []);
    assert.equal(hash(compose.render(project)[item.garment]), expected, id);
  }
});

test("a saved old outfit migrates and composes to the old hashes", () => {
  for (const { seed, outfit, shirt, pants } of golden.random) {
    const project = P.migrate(JSON.parse(JSON.stringify(outfit)));
    assert.deepEqual(P.validate(project), []);
    const sheets = compose.render(project);
    assert.equal(hash(sheets.shirt), shirt, `seed ${seed} shirt`);
    assert.equal(hash(sheets.pants), pants, `seed ${seed} pants`);
  }
  // The same project survives a trip through a file.
  const project = P.migrate(golden.random[0].outfit);
  assert.deepEqual(P.fromJSON(P.toJSON(project)), project);
});

test("validate names the layer and field that are wrong", () => {
  const broken = P.create();
  broken.sheets.shirt.push({ id: "L90", kind: "garment", item: "hoody" });
  const first = P.validate(broken);
  assert.deepEqual(first, [{ path: "sheets.shirt[2].item", message: 'unknown garment "hoody"' }]);

  const worse = P.create();
  worse.sheets.pants[0].params = { color: "blue" };
  worse.sheets.pants.push({ id: "L91", kind: "image", src: "img:nope", opacity: 2 }, { id: "L91", kind: "fill", blend: "glow" });
  const paths = P.validate(worse).map(e => e.path);
  assert.deepEqual(paths, ["sheets.pants[0].params.color", "sheets.pants[3].opacity", "sheets.pants[3].src", "sheets.pants[4].id", "sheets.pants[4].blend"]);
});

test("a full-size picture lands pixel for pixel; a half-opaque one blends", () => {
  const { W, H } = template, data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = i % 251; data[i + 1] = (i >> 3) % 253; data[i + 2] = 90; data[i + 3] = 255; }
  const project = P.blank();
  project.images.a = "data:image/png;base64,AA==";
  P.addLayer(project, "shirt", { kind: "image", src: "img:a", anchor: "sheet", x: 0.5, y: 0.5, scale: 1 });
  const images = { a: { width: W, height: H, data } };
  assert.deepEqual(P.validate(project), []);
  assert.equal(hash(compose.render(project, images).shirt), hash(data));
  project.sheets.shirt[0].opacity = 0.5;
  const half = compose.render(project, images).shirt;
  assert.equal(half[3], 128);
  assert.equal(half[0], data[0]);
});

test("undo and redo step through changes; quick changes of one thing are one step", () => {
  const project = P.create();
  let time = 0;
  const h = history.create(project, { now: () => time });
  const jacket = P.find(project, "shirt", "zipjacket");
  for (const colour of ["#111111", "#222222", "#333333"]) {
    jacket.params = { color: colour };
    h.push(project, "colour:zipjacket");
    time += 100;
  }
  assert.equal(h.size(), 2);
  P.wear(project, O.byId.get("tank"), true);
  h.push(project);
  assert.equal(h.size(), 3);
  const back = h.undo();
  assert.equal(P.paramsOf(P.find(back, "shirt", "zipjacket")).color, "#333333");
  assert.equal(h.undo().sheets.shirt.find(l => l.item === "zipjacket").params?.color, undefined);
  assert.equal(h.canUndo(), false);
  assert.ok(h.redo() && h.canRedo());
});
