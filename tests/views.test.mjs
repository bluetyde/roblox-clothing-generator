// Run from the project folder: node --test tests/views.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

for (const file of ["font", "views"]) await import(`../js/${file}.js`);
const { views } = globalThis.RCG;

test("views sheet is 4x2 cells, each holding its view and a drawn label", () => {
  const size = 64;
  const frames = Array.from({ length: 8 }, (_, i) => ({ name: "front", frame: { data: new Uint8ClampedArray(size * size * 4).fill(0).map((_, k) => (k % 4 === 3 ? 255 : 100 + i)) } }));
  const v = views.sheet(frames, size);
  assert.deepEqual([v.width, v.height, v.data.length], [4 * size, 2 * size, 4 * size * 2 * size * 4]);
  const px = (x, y) => v.data[(y * v.width + x) * 4];
  assert.equal(px(2 * size + 40, 10), 102);   // view 2 sits in column 2, row 0
  assert.equal(px(3 * size + 40, size + 10), 107); // view 7 sits in column 3, row 1
  for (let i = 0; i < 8; i++) {
    const cx = (i % 4) * size + 1, cy = Math.floor(i / 4) * size + 1;
    let inked = 0;
    for (let y = cy; y < cy + size - 2; y++) for (let x = cx; x < cx + size - 2; x++) if (px(x, y) === 20 || px(x, y) === 255) inked++;
    assert.ok(inked > 20, `cell ${i} has a label`);
  }
});
