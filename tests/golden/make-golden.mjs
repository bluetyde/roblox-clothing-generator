// Writes tests/golden/sheets.json: SHA-256 of the shirt and pants sheets as the page painted them
// before the project/compose refactor. Run from the project folder: node tests/golden/make-golden.mjs
// Built-in garments that draw with a canvas (text, number, emblem) can't be painted in Node: they are
// left out of the alone list, and skipped inside the random outfits (the same way compose skips them
// when it gets no canvas).
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

for (const file of ["template", "fabric", "items", "outfit"]) await import(`../../js/${file}.js`);
const { template, outfit: O, items, makeKit } = globalThis.RCG;
const { W, H, paint } = template;

// One item on its own full-size template, as layerOf() did it (2x2 samples, shading on).
function layer(state, item) {
  const kit = makeKit(O.params(state, item), state.shading);
  return paint(new Uint8ClampedArray(W * H * 4), item.garment, p => item.shade(p, kit), { parts: item.parts });
}

// Source-over stacking of straight (non-premultiplied) RGBA, rounded once per layer.
function over(dst, src) {
  for (let i = 0; i < dst.length; i += 4) {
    const as = src[i + 3] / 255;
    if (!as) continue;
    const ad = dst[i + 3] / 255, ao = as + ad * (1 - as);
    for (let c = 0; c < 3; c++) dst[i + c] = (src[i + c] * as + dst[i + c] * ad * (1 - as)) / ao;
    dst[i + 3] = ao * 255;
  }
}

function sheet(state, garment) {
  const out = new Uint8ClampedArray(W * H * 4);
  for (const entry of O.stack(state, garment)) if (entry.item.shade) over(out, layer(state, entry.item));
  return out;
}
const hash = data => createHash("sha256").update(data).digest("hex");

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const golden = { note: "SHA-256 of 585x559 RGBA sheets, shading on. Canvas-drawn items (text, number, emblem) are not included.", alone: {}, random: [] };
for (const item of items.filter(i => i.shade)) {
  const state = O.create();
  state.on.shirt.clear();
  state.on.pants.clear();
  O.toggle(state, item, true);
  golden.alone[item.id] = hash(sheet(state, item.garment));
}
for (const seed of [11, 22, 33]) {
  const state = O.create();
  O.randomize(state, mulberry32(seed));
  golden.random.push({ seed, outfit: O.serialize(state), shirt: hash(sheet(state, "shirt")), pants: hash(sheet(state, "pants")) });
}
writeFileSync(new URL("./sheets.json", import.meta.url), JSON.stringify(golden, null, 1) + "\n");
console.log(`${Object.keys(golden.alone).length} alone, ${golden.random.length} random`);
