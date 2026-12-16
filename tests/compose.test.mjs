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

test("a clipped picture shows only over the cloth below it", () => {
  const { W, H } = template, cloth = new Uint8ClampedArray(W * H * 4), red = new Uint8ClampedArray(W * H * 4);
  // Cloth: opaque grey on the left half of the sheet, half-see-through on row 0 of the right half, clear elsewhere.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (x < 290) cloth.set([100, 100, 100, 255], i); else if (y === 0) cloth.set([100, 100, 100, 128], i);
  }
  for (let i = 0; i < red.length; i += 4) red.set([255, 0, 0, 255], i);
  const project = P.blank();
  project.images.c = project.images.r = "data:image/png;base64,AA==";
  P.addLayer(project, "shirt", { kind: "image", src: "img:c", anchor: "sheet", x: 0.5, y: 0.5, scale: 1 });
  P.addLayer(project, "shirt", { kind: "image", src: "img:r", anchor: "sheet", x: 0.5, y: 0.5, scale: 1, clip: true });
  assert.deepEqual(P.validate(project), []);
  const px = (s, x, y) => [...s.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
  const out = compose.render(project, { c: { width: W, height: H, data: cloth }, r: { width: W, height: H, data: red } }).shirt;
  assert.deepEqual(px(out, 10, 10), [255, 0, 0, 255]);    // over opaque cloth: the overlay shows fully
  assert.deepEqual(px(out, 400, 10), [0, 0, 0, 0]);       // over nothing (skin shows there): nothing
  assert.equal(px(out, 400, 0)[3], 192);                  // over half-see-through cloth: the overlay is half too (128 over 128), not 255
  project.sheets.shirt[1].clip = "yes";
  assert.ok(P.validate(project).some(e => /clip/.test(e.path || e.message || String(e))));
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
