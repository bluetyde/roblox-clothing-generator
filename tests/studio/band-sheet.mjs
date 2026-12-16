// The band test sheet used to measure how Roblox wraps the classic template (docs/WRAPPING.md).
// Every template face: 16 bands of 8 px down its height (band colour = band index, bands 8-15 darker),
// a white 4 px stripe on the face's left edge as drawn on the sheet, and N black 6x6 squares near the
// top-left (front 1, right 2, back 3, left 4). Top faces magenta, bottom faces cyan. The rest is clear.
//
// Write it as a PNG:  node tests/studio/band-sheet.mjs out/rcg_bands.png
import zlib from "node:zlib";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

for (const file of ["template", "zip", "png"]) await import(`../../js/${file}.js`);
const { template, png } = globalThis.RCG;

const PALETTE = [[230, 40, 40], [245, 140, 20], [245, 225, 30], [60, 190, 60], [30, 200, 210], [40, 80, 230],
  [150, 60, 210], [240, 240, 240]];
const MARKS = { front: 1, right: 2, back: 3, left: 4 };

/** RGB of band b (0-15). */
export const bandColour = b => PALETTE[b % 8].map(v => (b >= 8 ? Math.floor(v * 0.45) : v));

/** The sheet as { width, height, data } (RGBA). */
export function bandSheet() {
  const { W, H, RECTS } = template;
  const data = new Uint8ClampedArray(W * H * 4);
  for (const part of ["torso", "rarm", "larm"]) {
    for (const [name, [rx, ry, w, h]] of Object.entries(RECTS[part])) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let c;
        if (name === "top") c = [255, 0, 255];
        else if (name === "bottom") c = [0, 255, 255];
        else {
          c = bandColour(Math.floor(y / 8));
          if (x < 4) c = [255, 255, 255];
          if (y >= 10 && y < 16) for (let i = 0; i < MARKS[name]; i++) if (x >= 8 + i * 9 && x < 14 + i * 9) c = [0, 0, 0];
        }
        data.set([...c, 255], ((ry + y) * W + rx + x) * 4);
      }
    }
  }
  return { width: W, height: H, data };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) { console.error("usage: node tests/studio/band-sheet.mjs <out.png>"); process.exit(1); }
  const s = bandSheet();
  fs.writeFileSync(out, png.encode(s.data, s.width, s.height, { deflate: zlib.deflateSync }));
  console.log(`wrote ${out} (${s.width}x${s.height})`);
}
