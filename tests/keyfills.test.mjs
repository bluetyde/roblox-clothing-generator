// Run from the project folder: node --test tests/keyfills.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

for (const file of ["template", "fabric", "details", "items", "outfit", "codes", "recolour", "keyfills", "project", "compose", "checks"]) await import(`../js/${file}.js`);
const { project: P, compose, checks } = globalThis.RCG;
const W = 585, H = 559;
const at = (data, x, y) => [...data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];

// A whole-sheet picture with one row of pixels at y 150, x 300..305:
//   300 key A (magenta), 301 key A darker (half the lightness, 127 away so it needs tolerance 127 or more), 302 key B (cyan), 303 key B, 304 black line, 305 key A at alpha 128.
function scene() {
  const data = new Uint8ClampedArray(W * H * 4), put = (x, p) => data.set(p, (150 * W + x) * 4);
  put(300, [255, 0, 255, 255]); put(301, [128, 0, 128, 255]); put(302, [0, 255, 255, 255]); put(303, [0, 255, 255, 255]);
  put(304, [0, 0, 0, 255]); put(305, [255, 0, 255, 128]);
  const cloth = { width: 2, height: 1, data: Uint8ClampedArray.from([255, 255, 255, 255, 128, 128, 128, 255]) };   // white, then half grey
  const project = P.blank();
  project.images = { art: "data:image/png;base64,AA==", cloth: "data:image/png;base64,AA==" };
  // The code sheet would turn magenta black, the black line white, and the fill colour of key B (#2040ff) black.
  project.codeSheets = { s1: { name: "t", tolerance: 0, others: "keep", codes: [{ color: "#ff00ff", to: "black", opacity: 1 }, { color: "#000000", to: "white", opacity: 1 }, { color: "#2040ff", to: "black", opacity: 1 }] } };
  const layer = P.addLayer(project, "shirt", { kind: "image", src: "img:art", anchor: "sheet", codes: "s1", x: 0.5, y: 0.5, scale: 1,
    keyFills: [{ color: "#ff00ff", fill: "#c86432", shade: true, tolerance: 130 }, { color: "#00ffff", fill: "#2040ff", texture: "img:cloth", textureBlend: "multiply", textureOpacity: 1 }] });
  return { project, layer, pictures: { art: { width: W, height: H, data }, cloth } };
}

test("key fills: exact fills, shade, multiply texture, alpha kept, and a fill wins over the code sheet", () => {
  const { project, layer, pictures } = scene();
  assert.deepEqual(P.validate(project), []);
  const out = compose.create().render(project, pictures).shirt;
  assert.deepEqual(at(out, 300, 150), [200, 100, 50, 255]);   // shade 1: the fill as it is
  assert.deepEqual(at(out, 301, 150), [100, 50, 25, 255]);    // lightness 85.3 / 170 = 0.5 -> half of 200, 100, 50
  assert.deepEqual(at(out, 302, 150), [32, 64, 255, 255]);    // texture white at x 0: multiply changes nothing
  assert.deepEqual(at(out, 303, 150), [16, 32, 128, 255]);    // texture 128 at x 1: 32, 64, 255 times 0.502
  assert.deepEqual(at(out, 304, 150), [255, 255, 255, 255]);  // no fill for black: the code sheet still turns it white
  assert.deepEqual(at(out, 305, 150), [200, 100, 50, 128]);   // the pixel's own alpha stays
  // Without keyFills the code sheet owns magenta, and nothing else changes.
  delete layer.keyFills;
  const plain = compose.create().render(project, pictures).shirt;
  assert.deepEqual(at(plain, 300, 150), [0, 0, 0, 255]);
  assert.deepEqual(at(plain, 302, 150), [0, 255, 255, 255]);
  // No code sheet and no keyFills: the picture as drawn.
  delete layer.codes;
  assert.deepEqual(at(compose.create().render(project, pictures).shirt, 300, 150), [255, 0, 255, 255]);
});

test("key fills: tolerance, validation and the unused-fill check", () => {
  const { project, layer, pictures } = scene();
  layer.keyFills = [{ color: "#fa00fa", fill: "#102030", tolerance: 8 }];   // 5 away on red and blue: matches 255,0,255 only
  assert.deepEqual(P.validate(project), []);
  const out = compose.create().render(project, pictures).shirt;
  assert.deepEqual(at(out, 300, 150), [16, 32, 48, 255]);
  assert.deepEqual(at(out, 301, 150), [128, 0, 128, 255]);   // 127 away: untouched, no code
  layer.keyFills = [{ color: "#00ff00", fill: "#102030", texture: "img:gone" }, { color: "nope", fill: "#fff", tolerance: 300 }];
  const bad = P.validate(project).map(e => e.path);
  assert.deepEqual(bad.sort(), ["sheets.shirt[0].keyFills[0].texture", "sheets.shirt[0].keyFills[1].color", "sheets.shirt[0].keyFills[1].fill", "sheets.shirt[0].keyFills[1].tolerance"].sort());
  layer.keyFills = [{ color: "#00ff00", fill: "#102030" }];
  const sheets = compose.create().render(project, pictures);
  assert.ok(checks.run(project, sheets, pictures).some(r => r.code === "keyfill-unused"));
});

test("a recolour leaves key-fill colours alone, so the key fill still finds them", () => {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < data.length; i += 4) data.set(i / 4 % W < 290 ? [255, 0, 255, 255] : [200, 50, 50, 255], i);
  const project = P.blank();
  project.images.a = "data:image/png;base64,AA==";
  P.addLayer(project, "shirt", { kind: "image", src: "img:a", anchor: "sheet", x: 0.5, y: 0.5, scale: 1,
    recolour: [{ mode: "shift", hue: 120 }], keyFills: [{ color: "#ff00ff", fill: "#556b2f" }] });
  assert.deepEqual(P.validate(project), []);
  const out = compose.render(project, { a: { width: W, height: H, data } }).shirt;
  assert.deepEqual(at(out, 10, 10), [0x55, 0x6b, 0x2f, 255]);   // the key colour took its fill
  const [r, g] = at(out, 400, 10);
  assert.ok(g > r, "the red cloth was recoloured (hue +120 makes it green)");
});
