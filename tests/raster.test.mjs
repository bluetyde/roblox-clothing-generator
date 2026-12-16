// Run from the project folder: node --test tests/raster.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

for (const file of ["template", "rigs", "raster"]) await import(`../js/${file}.js`);
const { template, rigs, raster } = globalThis.RCG;
const { W, H, RECTS } = template;

const SKIN = [201, 162, 126];
const SIZE = 512;

function sheet(fill) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set(fill(i % W, Math.floor(i / W)), i * 4);
  return { width: W, height: H, data };
}
// Every template face rectangle gets its own solid colour; pants colours differ from shirt colours.
function gridSheet(invert) {
  const s = sheet(() => [0, 0, 0, 255]);
  [RECTS.torso, RECTS.rarm, RECTS.larm].flatMap(Object.values).forEach(([x, y, w, h], i) => {
    const c = [30 + i * 11, 200 - i * 8, (i * 37) % 256].map(v => (invert ? 255 - v : v));
    for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) s.data.set([...c, 255], ((y + j) * W + x + k) * 4);
  });
  return s;
}
const px = (f, x, y) => Array.from(f.data.slice((y * f.width + x) * 4, (y * f.width + x) * 4 + 4));

// Front-view helpers: scale S pixels per template pixel, character centred at (size/2, size/2), centre height 166.
const toScreen = (S, yaw, [x, y, z]) => [SIZE / 2 + (x * Math.cos(yaw) + z * Math.sin(yaw)) * S, SIZE / 2 - (y - 166) * S];
// Direction toward the viewer for axis-aligned yaws.
const toViewer = yaw => [-Math.round(Math.sin(yaw)), 0, Math.round(Math.cos(yaw))];
const NORMAL = { front: [0, 0, 1], back: [0, 0, -1], right: [-1, 0, 0], left: [1, 0, 0] };

for (const rig of [rigs.r6, rigs.r15]) {
  test(`${rig.name}: a one-colour sheet covers exactly the projected outline from the front`, () => {
    const one = sheet(() => [255, 0, 0, 255]);
    const f = raster.render({ rig, sheets: { shirt: one, pants: one }, skin: "#c9a27e", yaw: 0, pitch: 0, width: SIZE, height: SIZE,
      scale: 1, lighting: false, shadow: false });
    let mismatches = 0;
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const want = rig.boxes.some(({ box: [x0, x1, y0, y1] }) =>
        x + 0.5 >= 256 + x0 && x + 0.5 < 256 + x1 && y + 0.5 >= 256 - (y1 - 166) && y + 0.5 < 256 - (y0 - 166));
      if ((f.data[(y * SIZE + x) * 4 + 3] > 0) !== want) mismatches++;
    }
    assert.equal(mismatches, 0);
  });

  test(`${rig.name}: every visible face shows its own template colour from front, back, left and right`, () => {
    const sheets = { shirt: gridSheet(false), pants: gridSheet(true) };
    const S = 1.5;
    for (const [view, yaw] of [["front", 0], ["right", Math.PI / 2], ["back", Math.PI], ["left", -Math.PI / 2]]) {
      const f = raster.render({ rig, sheets, skin: "#c9a27e", yaw, pitch: 0, width: SIZE, height: SIZE, scale: S, lighting: false, shadow: false });
      const d = toViewer(yaw);
      let checked = 0;
      for (const part of rig.boxes) for (const [name, face] of Object.entries(part.faces)) {
        const nrm = NORMAL[name];
        if (!nrm || nrm[0] * d[0] + nrm[2] * d[2] < 1) continue;
        const [x0, x1, y0, y1, z0, z1] = part.box;
        const c = [(x0 + x1) / 2 + nrm[0] * (x1 - x0) / 2, (y0 + y1) / 2, (z0 + z1) / 2 + nrm[2] * (z1 - z0) / 2];
        const plane = c[0] * d[0] + c[2] * d[2];
        // Hidden if another box sits in front of the face centre along the line of sight.
        const hidden = rig.boxes.some(o => o !== part && o.box[2] < c[1] && c[1] < o.box[3]
          && (d[0] ? o.box[4] < c[2] && c[2] < o.box[5] && (d[0] > 0 ? o.box[1] : -o.box[0]) > plane + 1e-6
            : o.box[0] < c[0] && c[0] < o.box[1] && (d[2] > 0 ? o.box[5] : -o.box[4]) > plane + 1e-6));
        if (hidden) continue;
        let want = [...SKIN, 255];
        if (face.sheets.length) {
          const [rx, ry, rw, rh] = face.rect;
          want = px(sheets[face.sheets.at(-1)], Math.floor(rx + rw / 2), Math.floor(ry + rh / 2));
        }
        const [sx, sy] = toScreen(S, yaw, c).map(Math.floor);
        // Step half a template pixel inward is unnecessary: the sample is the face's centre in the other axis.
        assert.deepEqual(px(f, sx, sy), want, `${rig.name} ${view} ${part.name} ${name}`);
        checked++;
      }
      assert.ok(checked >= 3, `${view}: only ${checked} faces checked`);
    }
  });
}

test("r15: UpperArm shows the top of the arm-front rectangle and the Hand the bottom", () => {
  const [rx, ry, rw, rh] = RECTS.rarm.front;
  const shirt = sheet((x, y) => (x >= rx && x < rx + rw && y >= ry && y < ry + rh ? [y - ry, 0, 0, 255] : [0, 0, 0, 255]));
  const S = 2;
  const f = raster.render({ rig: rigs.r15, sheets: { shirt }, skin: "#c9a27e", width: SIZE, height: SIZE, scale: S, lighting: false, shadow: false });
  // The middle of each piece shows the middle row of its own slice of the arm-front rectangle.
  for (const name of ["RightUpperArm", "RightLowerArm", "RightHand"]) {
    const { box: [x0, x1, y0, y1, , z1], faces } = rigs.r15.boxes.find(b => b.name === name);
    const [sx, sy] = toScreen(S, 0, [(x0 + x1) / 2, (y0 + y1) / 2, z1]).map(Math.floor);
    const want = faces.front.rect[1] + faces.front.rect[3] / 2 - ry, got = px(f, sx, sy)[0];
    assert.ok(Math.abs(got - want) <= 1, `${name}: row ${got}, want ${want}`);
  }
});

test("36 frames of 512x512 render in under 2 s", () => {
  const sheets = { shirt: gridSheet(false), pants: gridSheet(true) };
  raster.render({ rig: rigs.r15, sheets, skin: "#c9a27e" }); // warm up
  const t0 = performance.now();
  for (let i = 0; i < 36; i++) raster.render({ rig: rigs.r15, sheets, skin: "#c9a27e", yaw: (i / 36) * Math.PI * 2, pitch: 0.4, width: 512, height: 512 });
  const ms = performance.now() - t0;
  console.log(`36 frames: ${ms.toFixed(0)} ms`);
  assert.ok(ms < 2000, `${ms} ms`);
});
