// Run from the project folder: node --test tests/wrap.test.mjs
// Known answer from Roblox Studio (docs/WRAPPING.md): which template bands each R15 part shows, top to
// bottom, seen from the front. Studio showed all 16 bands on the torso and on the arms, and bands 2 to
// 15 on the legs (the lower torso covers the top 19 rows of each upper leg).
import test from "node:test";
import assert from "node:assert/strict";
import { bandSheet, bandColour } from "./studio/band-sheet.mjs";

for (const file of ["template", "rigs", "raster"]) await import(`../js/${file}.js`);
const { rigs, raster } = globalThis.RCG;

const SIZE = 512;
const KEYS = new Map(Array.from({ length: 16 }, (_, b) => [bandColour(b).join(), b]));

// Band indices met going down one screen column, each run once (other colours skipped).
function bandsDown(frame, x) {
  const seen = [];
  for (let y = 0; y < frame.height; y++) {
    const o = (y * frame.width + x) * 4, b = KEYS.get(`${frame.data[o]},${frame.data[o + 1]},${frame.data[o + 2]}`);
    if (b !== undefined && b !== seen[seen.length - 1]) seen.push(b);
  }
  return seen;
}
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test("r15 front shows the bands Roblox Studio showed on each part", () => {
  const sheet = bandSheet();
  const f = raster.render({ rig: rigs.r15, sheets: { shirt: sheet, pants: sheet }, skin: "#808080", yaw: 0, pitch: 0,
    width: SIZE, height: SIZE, scale: 1, lighting: false, shadow: false });
  // scale 1: one screen pixel per template pixel, centred, so screen x = 256 + template x.
  assert.deepEqual(bandsDown(f, SIZE / 2 - 96), range(0, 15), "right arm: upper, lower arm and hand");
  assert.deepEqual(bandsDown(f, SIZE / 2 + 50), [...range(0, 15), ...range(2, 15)], "torso, then left leg from band 2");
});

test("r6 front shows every band on the torso and on the legs", () => {
  const sheet = bandSheet();
  const f = raster.render({ rig: rigs.r6, sheets: { shirt: sheet, pants: sheet }, skin: "#808080", yaw: 0, pitch: 0,
    width: SIZE, height: SIZE, scale: 1, lighting: false, shadow: false });
  assert.deepEqual(bandsDown(f, SIZE / 2 + 50), [...range(0, 15), ...range(0, 15)]);
});
