// Run from the project folder: node --test tests/editor.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

for (const file of ["template", "fabric", "items", "outfit", "project", "compose", "rigs", "raster", "editor"]) await import(`../js/${file}.js`);
const { template: T, project: P, compose, editor } = globalThis.RCG;
const hash = data => createHash("sha256").update(data).digest("hex");
const PNG = "data:image/png;base64,AA==";

// The pixel of a sheet at face-local (fx, fy) of `part.face`.
const at = (sheet, part, face, fx, fy) => {
  const [rx, ry] = T.RECTS[part][face], o = ((ry + fy) * T.W + rx + fx) * 4;
  return [...sheet.subarray(o, o + 4)];
};
const picture = (width, height, pixel) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
  return { width, height, data };
};

test("a picture placed around the torso runs from the front onto the side with no jump", () => {
  // A ramp: the red value of each picture pixel is its column, so any jump shows as a step other than 1.
  const ramp = picture(256, 16, x => [x, 0, 0, 255]);
  const project = P.blank();
  project.images.ramp = PNG;
  P.addLayer(project, "shirt", { kind: "image", src: "img:ramp", anchor: "torso.wrap", x: 1, y: 0.5, scale: 2 });   // one picture pixel per sheet pixel
  assert.deepEqual(P.validate(project), []);
  const sheet = compose.render(project, { ramp }).shirt, row = 64;
  for (let fx = 0; fx < 128; fx++) assert.equal(at(sheet, "torso", "front", fx, row)[0], fx);          // front: 0..127
  for (let fx = 0; fx < 64; fx++) assert.equal(at(sheet, "torso", "left", fx, row)[0], 128 + fx);      // side: 128..191, the next pixel after the front's last
  for (let fx = 0; fx < 64; fx++) assert.equal(at(sheet, "torso", "back", fx, row)[0], 192 + fx);
  assert.deepEqual(at(sheet, "torso", "front", 0, 10), [0, 0, 0, 0]);                                  // rows outside the picture stay clear
});

test("mirror puts the same pixels on both arms, side for side, through the body and not a sheet flip", () => {
  const art = picture(16, 16, (x, y) => [(x * 16) & 255, (y * 16) & 255, (x + y) * 8, x > 2 || y > 2 ? 255 : 0]);
  const project = P.blank();
  project.shading = false;
  project.images.art = PNG;
  // On the strip around the right arm, centred on the front's left edge: the picture lands on the front and on the arm's right side.
  P.addLayer(project, "shirt", { kind: "image", src: "img:art", anchor: "rarm.wrap", x: 0, y: 0.5, scale: 0.5, sym: true });
  P.addLayer(project, "shirt", { kind: "fill", regions: ["rarm.front"], color: "#336699", band: [0, 0.25], sym: true });
  assert.deepEqual(P.validate(project), []);
  const sheet = compose.render(project, { art }).shirt;
  // rarm front <-> larm front, rarm back <-> larm back, rarm right <-> larm left, rarm left <-> larm right; each flipped left to right.
  let painted = 0;
  for (const [a, b] of [["front", "front"], ["back", "back"], ["right", "left"], ["left", "right"]])
    for (let fy = 0; fy < 128; fy++) for (let fx = 0; fx < 64; fx++) {
      const mine = at(sheet, "rarm", a, fx, fy), other = at(sheet, "larm", b, 63 - fx, fy);
      assert.deepEqual(mine, other, `${a} ${fx},${fy}`);
      painted += mine[3] ? 1 : 0;
    }
  assert.ok(painted > 400);
  assert.ok(at(sheet, "rarm", "right", 60, 64)[3] > 0, "the picture crosses from the front onto the right side");
  assert.deepEqual(at(sheet, "larm", "front", 40, 10), [0x33, 0x66, 0x99, 255]);   // the fill, mirrored onto the other arm
});

test("strokes and text survive save, reopen and render in Node; known pixels", () => {
  const project = P.blank();
  project.shading = false;
  const paint = editor.newPaint(project, "shirt", { sym: true });
  editor.addStroke(paint, { tool: "brush", part: "torso", color: "#ff0000", size: 8, pts: [[60, 64], [68, 64]] });
  editor.addStroke(paint, { tool: "line", part: "rarm", color: "#00ff00", size: 2, pts: [[2, 20], [60, 20]] });
  editor.addStroke(paint, { tool: "eraser", part: "torso", size: 4, pts: [[64, 64]] });
  editor.addStroke(paint, { tool: "fill", part: "torso", color: "#0000ff", pts: [[10, 100]] });
  const text = editor.newText(project, "shirt", { text: "Hi!", size: 14, color: "#ffffff", outline: 1, shadow: 1, y: 0.8 });
  assert.deepEqual(P.validate(project), []);

  const first = compose.render(project, {}), again = compose.render(P.fromJSON(P.toJSON(project)), {});
  assert.equal(hash(again.shirt), hash(first.shirt));
  assert.equal(hash(again.tshirt), hash(first.tshirt));
  assert.ok(!compose.isBlank(first.shirt) && !compose.isBlank(first.tshirt));

  const sheet = first.shirt;
  assert.deepEqual(at(sheet, "torso", "front", 60, 64), [255, 0, 0, 255]);        // inside the brush stroke
  assert.equal(at(sheet, "torso", "front", 64, 64)[3], 0);                        // the eraser cut a hole; it is shut in by the stroke, so the bucket left it
  assert.deepEqual(at(sheet, "torso", "front", 10, 100), [0, 0, 255, 255]);      // the bucket fill, further away
  assert.deepEqual(at(sheet, "larm", "front", 60 - 2, 20).slice(0, 3), [0, 255, 0]);   // the line, mirrored onto the left arm: s = 64 - 2 on its front
  // The built-in font: "I" at size 7 is a 14 x 18 bitmap whose top bar starts at column 4 (known answer from the glyph table).
  const bitmap = compose.textBitmap({ text: "I", size: 7, color: "#ffffff" }), alpha = (x, y) => bitmap.data[(y * bitmap.width + x) * 4 + 3];
  assert.deepEqual([bitmap.width, bitmap.height, alpha(4, 2), alpha(3, 2), alpha(9, 2), alpha(10, 2), alpha(6, 4), alpha(5, 4)], [14, 18, 255, 0, 255, 0, 255, 0]);
  assert.ok(compose.sizeOf(text, {}).w > 20);
});

test("the pick helper finds the same sheet pixel the rasterizer draws", () => {
  const sheet = picture(T.W, T.H, (x, y) => [x & 255, y & 255, 0, 255]);
  for (const rig of [RCG_rig("r6"), RCG_rig("r15")]) {
    const opts = { rig, sheets: { shirt: sheet, pants: { width: T.W, height: T.H, data: new Uint8ClampedArray(T.W * T.H * 4) } }, width: 400, height: 500, yaw: 0.5, pitch: 0.2, shadow: false, lighting: false };
    const frame = globalThis.RCG.raster.render(opts);
    let seen = 0;
    for (const [x, y] of [[200, 250], [180, 200], [230, 300], [150, 260], [210, 150]]) {
      const hit = editor.pick(opts, x + 0.5, y + 0.5), o = (y * 400 + x) * 4;
      if (!hit || hit.sx == null || !hit.sheets.includes("shirt")) continue;
      seen++;
      assert.deepEqual([frame.data[o], frame.data[o + 1]], [Math.floor(hit.sx) & 255, Math.floor(hit.sy) & 255], `${rig.name} ${x},${y}`);
    }
    assert.ok(seen >= 3);
  }
});
function RCG_rig(name) { return globalThis.RCG.rigs[name]; }
