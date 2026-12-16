// Run from the project folder: node --test tests/stylecheck.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";

for (const file of ["template", "fabric", "items", "outfit", "project", "compose", "stylecheck", "checks", "zip", "png"]) await import(`../js/${file}.js`);
const { project: P, checks, template, png } = globalThis.RCG;
const { W, H, RECTS } = template;

const faces = () => ["torso", "rarm", "larm"].flatMap(part => Object.values(RECTS[part]));
// A whole-sheet picture: every shirt face filled by `fill(x, y)` (face-local pixel) -> [r, g, b].
function picture(fill) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (const [rx, ry, w, h] of faces()) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = ((ry + y) * W + rx + x) * 4, c = fill(x, y);
    data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
  }
  return data;
}
// Flat grey cloth with dark lines `t` pixels thick in a 32 px grid.
const lined = t => picture((x, y) => (x % 32 < t || y % 32 < t ? [20, 20, 20] : [150, 150, 150]));
const stepped = () => picture(x => [[60, 60, 60], [100, 100, 100], [140, 140, 140], [180, 180, 180]][x >> 5 & 3]);
const smooth = () => picture(x => { const v = 60 + Math.round(x * 1.1); return [v, v, v]; });

function outfit(pictures) {
  const project = P.blank(), images = {};
  pictures.forEach((data, i) => {
    images["p" + i] = { width: W, height: H, data };
    project.images["p" + i] = "data:image/png;base64," + Buffer.from(png.encode(data, W, H, { deflate: deflateSync })).toString("base64");
    P.addLayer(project, "shirt", { id: "L" + (i + 1), kind: "image", src: "img:p" + i, name: ["jacket", "vest", "boots"][i] });
  });
  return { project, images, run: () => checks.run(project, globalThis.RCG.compose.render(project, images), images) };
}
const codes = results => results.filter(r => r.code.startsWith("style-")).map(r => r.code);

test("outlines 1 px and 3 px thick give a style note naming the layers; two 1 px pieces give none", () => {
  const odd = outfit([lined(1), lined(3)]).run();
  assert.deepEqual(codes(odd), ["style-lines"]);
  const note = odd.find(r => r.code === "style-lines");
  assert.equal(note.level, "info");
  assert.match(note.message, /jacket.*1 px.*vest.*3 px/);
  assert.deepEqual(codes(outfit([lined(1), lined(1)]).run()), []);
});

test("a smooth gradient piece next to a flat stepped piece gives a shading note; two flat pieces give none", () => {
  const odd = outfit([stepped(), smooth()]).run();
  assert.deepEqual(codes(odd), ["style-shading"]);
  assert.match(odd.find(r => r.code === "style-shading").message, /jacket.*flat shading steps.*vest.*soft gradients/);
  assert.deepEqual(codes(outfit([stepped(), lined(1)]).run()), []);
});

// Grey cloth; a red stripe over rows 40-50 on the torso faces named.
function stripeSheet(faceNames) {
  const sheet = new Uint8ClampedArray(W * H * 4);
  for (const part of ["torso", "rarm", "larm"]) for (const [rx, ry, w, h] of Object.values(RECTS[part]))
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sheet.set([120, 120, 120, 255], ((ry + y) * W + rx + x) * 4);
  for (const f of faceNames) { const [rx, ry, w] = RECTS.torso[f]; for (let y = 40; y < 51; y++) for (let x = 0; x < w; x++) sheet.set([220, 20, 20, 255], ((ry + y) * W + rx + x) * 4); }
  return sheet;
}
const seams = sheet => checks.run(P.blank(), { shirt: sheet }).filter(r => r.code === "seam-break");

test("a stripe that wraps the torso has no seam note; one that stops at the sides does", () => {
  assert.deepEqual(seams(stripeSheet(["front", "right", "back", "left"])), []);
  const hit = seams(stripeSheet(["front"]));
  assert.equal(hit.length, 1);
  assert.equal(hit[0].level, "info");
  assert.match(hit[0].message, /torso.*front and (left|right) side \(rows 40-51\)/);
});

test("a pattern painted from 3D body points has no seam break on any seam", () => {
  const { stylecheck } = globalThis.RCG;
  assert.equal(stylecheck.SEAMS.length, 60);
  for (const garment of ["shirt", "pants"]) {
    const sheet = new Uint8ClampedArray(W * H * 4);
    // Hard-edged bands in X, Y and Z, offset so no band edge falls on a face plane.
    template.paint(sheet, garment, p => (Math.floor((p.X - 3.3) / 11) + Math.floor((p.Y - 4.2) / 9) + Math.floor((p.Z - 2.2) / 7)) & 1 ? [220, 40, 40] : [30, 30, 200], { samples: 1 });
    assert.deepEqual(stylecheck.seamBreaks(sheet, garment), [], garment);
  }
});
