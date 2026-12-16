// Run from the project folder: node --test tests/details.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

for (const file of ["template", "fabric", "items", "outfit", "project", "compose", "details"]) await import(`../js/${file}.js`);
const { template, project: P, compose, details } = globalThis.RCG;
const { W, H, RECTS } = template;

const SHEET = { width: W, height: H, scale: 1, ox: 0, oy: 0 };
const inRect = (x, y, [rx, ry, w, h]) => x >= rx && y >= ry && x < rx + w && y < ry + h;
const faces = parts => parts.flatMap(part => Object.values(RECTS[part]));
const painted = data => { const out = []; for (let i = 0; i < W * H; i++) if (data[i * 4 + 3]) out.push([i % W, Math.floor(i / W)]); return out; };
const detail = (id, params = {}) => ({ id: "D" + id, kind: "detail", detail: id, params });

// The minimal dispatch compose.js needs for these two kinds (copied here; compose.js itself is not edited):
// draw the layer, then composite it with compose.over. Shade layers get what is under them.
function composeSheet(project, sheet) {
  const out = new Uint8ClampedArray(W * H * 4);
  for (const layer of project.sheets[sheet]) {
    if (layer.hidden) continue;
    let data;
    if (layer.kind === "garment") {
      const item = globalThis.RCG.outfit.byId.get(layer.item), kit = globalThis.RCG.makeKit(P.paramsOf(layer), true);
      data = template.paint(new Uint8ClampedArray(W * H * 4), item.garment, p => item.shade(p, kit), { parts: item.parts });
    } else data = details.draw(layer, sheet, SHEET, project, out);
    if (data) compose.over(out, data, layer.opacity ?? 1, layer.blend);
  }
  return out;
}

test("a collar and cuffs draw only inside their template faces", () => {
  const collar = details.draw(detail("collar", { style: "Polo" }), "shirt", SHEET, P.blank());
  const dots = painted(collar);
  assert.ok(dots.length > 200);
  assert.ok(dots.every(([x, y]) => faces(["torso"]).some(r => inRect(x, y, r))), "collar stays on the torso faces");
  for (const face of ["front", "back", "top"]) assert.ok(dots.some(([x, y]) => inRect(x, y, RECTS.torso[face])), `collar on ${face}`);

  const cuffs = details.draw(detail("cuffs"), "shirt", SHEET, P.blank());
  const rings = painted(cuffs);
  assert.ok(rings.every(([x, y]) => faces(["rarm", "larm"]).some(r => inRect(x, y, r))), "cuffs stay on the arm faces");
  for (const part of ["rarm", "larm"]) for (const face of ["front", "back", "left", "right"])
    assert.ok(rings.some(([x, y]) => inRect(x, y, RECTS[part][face])), `cuff on ${part} ${face}`);
  // Cuffs sit at the wrist: rows 110-119 of each face, nowhere else.
  assert.ok(rings.every(([x, y]) => RECTS.rarm.front[1] + 110 <= y && y < RECTS.rarm.front[1] + 120 || inRect(x, y, RECTS.rarm.bottom) || inRect(x, y, RECTS.larm.bottom)));
});

test("shade at strength 0 changes nothing, byte for byte", () => {
  const project = P.create();
  const plain = composeSheet(project, "shirt");
  project.sheets.shirt.push({ id: "S1", kind: "shade", params: { strength: 0 } });
  assert.deepEqual(composeSheet(project, "shirt"), plain);
  project.sheets.shirt[project.sheets.shirt.length - 1].params.strength = 0.6;
  assert.notDeepEqual(composeSheet(project, "shirt"), plain);
});

test("a zip down the torso front is centred", () => {
  const data = details.draw(detail("zip"), "shirt", SHEET, P.blank());
  const [fx, fy, w, h] = RECTS.torso.front;
  let drawn = 0;
  for (let y = 0; y < h; y++) for (let k = 0; k < w / 2; k++) {
    const a = ((fy + y) * W + fx + k) * 4, b = ((fy + y) * W + fx + w - 1 - k) * 4;
    assert.deepEqual(data.slice(a, a + 4), data.slice(b, b + 4), `row ${y}, column ${k}`);
    if (data[a + 3]) drawn++;
  }
  assert.ok(drawn > 100 && drawn < w * h / 4);
  // Nothing outside the middle strip, and the middle columns are drawn.
  for (let y = 20; y < 100; y++) { assert.equal(data[((fy + y) * W + fx + 10) * 4 + 3], 0); assert.ok(data[((fy + y) * W + fx + w / 2) * 4 + 3] > 0); }
});

test("a cuff draws nothing where the cloth under it is clear, unless onSkin", () => {
  const under = new Uint8ClampedArray(W * H * 4);
  const [x, y] = RECTS.rarm.front;
  for (let j = 0; j < 100; j++) for (let i = 0; i < 64; i++) under.set([200, 200, 200, 255], ((y + j) * W + x + i) * 4);   // sleeve to row 100 only
  assert.equal(painted(details.draw(detail("cuffs"), "shirt", SHEET, P.blank(), under)).filter(([px, py]) => inRect(px, py, RECTS.rarm.front)).length, 0);
  assert.ok(painted(details.draw(detail("cuffs", { onSkin: true }), "shirt", SHEET, P.blank(), under)).some(([px, py]) => inRect(px, py, RECTS.rarm.front)));
  assert.notEqual(details.key(detail("cuffs"), "shirt", null, under), details.key(detail("cuffs"), "shirt", null, new Uint8ClampedArray(W * H * 4)));
});

test("validate names the field that is wrong", () => {
  const errors = [], bad = (path, message) => errors.push({ path, message });
  details.validate({ kind: "detail", detail: "collar", params: { style: "Round", color: "red", flair: 1 } }, "a", bad);
  details.validate({ kind: "detail", detail: "hat" }, "b", bad);
  details.validate({ kind: "shade", params: { strength: 1.5 } }, "c", bad);
  details.validate({ kind: "detail", detail: "zip", params: { length: 0.5 } }, "d", bad);
  assert.deepEqual(errors.map(e => e.path), ["a.params.style", "a.params.color", "a.params.flair", "b.detail", "c.params.strength"]);
});

test("compose draws detail layers through details.js, clipped to the cloth under them", () => {
  const pixel = (sheet, x, y) => [...sheet.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
  const [ax, ay] = RECTS.rarm.front, cuffRow = ay + 114, upperRow = ay + 40, col = ax + 32;
  const bare = P.blank();
  P.addLayer(bare, "shirt", { kind: "detail", detail: "cuffs", params: {} });
  assert.deepEqual(P.validate(bare), []);
  assert.ok(compose.render(bare).shirt.every(v => v === 0), "no cloth under the cuffs: nothing drawn");
  const sleeve = P.blank();
  P.addLayer(sleeve, "shirt", { kind: "garment", item: "longsleeve", params: {} });
  const plain = compose.render(sleeve).shirt.slice();
  P.addLayer(sleeve, "shirt", { kind: "detail", detail: "cuffs", params: { color: "#ff0000" } });   // the tee has its own #262a31 cuff
  const cuffed = compose.render(sleeve).shirt;
  assert.notDeepEqual(pixel(cuffed, col, cuffRow), pixel(plain, col, cuffRow), "the cuff row changes");
  assert.deepEqual(pixel(cuffed, col, upperRow), pixel(plain, col, upperRow), "the upper arm does not");
});
