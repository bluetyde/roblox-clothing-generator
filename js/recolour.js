// Recolour a finished picture while it keeps its own shading and outlines. No DOM here.
//
// An image layer may have `recolour: [entry, ...]`, applied in order, before key fills, the code sheet and the base:
//
//   entry = { mode: "shift" | "tint", select?: { color, chroma } or { color, hue, minSat }, hue, saturation, lightness, to,
//             keepDark, keepGrey }
//
// select (optional): which pixels change. With `chroma` (1..100): pixels whose colour, lightness aside, is within that
//   distance of `color` (CIELAB a*b* distance), so a greyish khaki cloth and a rich brown leather strap of the same
//   hue are told apart, while every light and dark shade of the cloth is kept together. Without `chroma`: pixels whose
//   hue is within `hue` degrees (0..180, default 30) of `color`'s hue and whose saturation is at least `minSat` (0..1,
//   default 0.15). Without `select` every pixel is a candidate.
// keepDark (default 0.12): pixels with lightness below this stay as they are, so outlines stay.
// keepGrey (default 0 for shift, 0.06 for tint): pixels with saturation below this stay, so metal, white and black stay.
// shift: hue moves by `hue` degrees (-180..180); saturation and lightness move by a fraction (-1..1) of the way to
//   0 (negative) or to 1 (positive).
// tint: each candidate takes the hue and saturation of `to`. Its lightness is remapped in two straight pieces so that
//   the candidates' median lightness (weighted by alpha) lands on the lightness of `to`; lighter stays lighter and
//   darker stays darker. The piece below the median runs from keepDark (which stays fixed) so the steps just above an
//   outline stay just above it.
// Alpha is never changed. A pixel that one of the layer's code colours matches is left alone, so codes still work.
// counts (optional, one byte per pixel): only pixels marked 1 count toward a tint's median, so what a maker painted
//   outside the template faces does not change how the clothing tints. Every candidate is still recoloured. When no
//   marked pixel is a candidate, all candidates count.
//
//   RCG.recolour.apply(image, entries, isCode?, counts?) -> a new { width, height, data }, or `image` itself when nothing applies
//   RCG.recolour.signature(entries)               -> text that changes when the result changes
//   RCG.recolour.selectCount(image, entry)        -> how many visible pixels the entry's `select` matches
//   RCG.recolour.validate(project, bad)           -> calls bad(path, message) for each problem
(function (RCG) {
  "use strict";

  const MODES = ["shift", "tint"];
  const isHex = v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const rgbOf = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v, d, lo, hi) => (isNum(v) ? clamp(v, lo, hi) : d);

  // RGB (0..255) -> [h 0..360, s 0..1, l 0..1].
  function toHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    return [h < 0 ? h + 360 : h, s, l];
  }
  function fromHsl(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s, hp = (((h % 360) + 360) % 360) / 60, x = c * (1 - Math.abs((hp % 2) - 1)), m = l - c / 2;
    const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
  // RGB (0..255) -> CIELAB [a*, b*] (D65); lightness is left out on purpose.
  const lin = v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const labF = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  function abOf(r, g, b) {
    const R = lin(r), G = lin(g), B = lin(b);
    const fx = labF((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), fy = labF(0.2126 * R + 0.7152 * G + 0.0722 * B);
    const fz = labF((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
    return [500 * (fx - fy), 200 * (fy - fz)];
  }

  // An entry as the maths needs it, defaults filled in; null when it is not usable.
  function compile(e) {
    if (!e || typeof e !== "object" || !MODES.includes(e.mode)) return null;
    const tint = e.mode === "tint";
    if (tint && !isHex(e.to)) return null;
    const sel = e.select && typeof e.select === "object" && isHex(e.select.color)
      ? { hue: toHsl(...rgbOf(e.select.color))[0], range: num(e.select.hue, 30, 0, 180), minSat: num(e.select.minSat, 0.15, 0, 1),
          chroma: isNum(e.select.chroma) ? clamp(e.select.chroma, 1, 100) : 0, ab: abOf(...rgbOf(e.select.color)) } : null;
    return {
      tint, sel, to: tint ? toHsl(...rgbOf(e.to)) : null,
      dh: num(e.hue, 0, -180, 180), ds: num(e.saturation, 0, -1, 1), dl: num(e.lightness, 0, -1, 1),
      keepDark: num(e.keepDark, 0.12, 0, 1), keepGrey: num(e.keepGrey, tint ? 0.06 : 0, 0, 1),
    };
  }
  function inSelect(c, h, s, r, g, b) {
    if (!c.sel) return true;
    if (c.sel.chroma) { const [a, bb] = abOf(r, g, b); return Math.hypot(a - c.sel.ab[0], bb - c.sel.ab[1]) <= c.sel.chroma; }
    return s >= c.sel.minSat && hueGap(h, c.sel.hue) <= c.sel.range;
  }

  // Lightness remap for a tint: two straight pieces meeting at (median -> target).
  function lightMap(med, target, floor) {
    const lo = target > floor && med > floor ? floor : 0, loOut = lo;
    return l => {
      if (l <= med) return med - lo > 1e-9 ? loOut + (l - lo) * (target - loOut) / (med - lo) : target;
      return med < 1 ? target + (l - med) * (1 - target) / (1 - med) : target;
    };
  }

  // A small direct-mapped cache from an rgb int to a number: flat pictures repeat colours, photo-like ones do not,
  // and a plain Map gets slow with tens of thousands of colours.
  const SLOTS = 8192;
  function memo(compute) {
    const keys = new Int32Array(SLOTS).fill(-1), vals = new Float64Array(SLOTS);
    return key => {
      const slot = (key ^ (key >> 13) ^ (key >> 7)) & (SLOTS - 1);
      if (keys[slot] !== key) { keys[slot] = key; vals[slot] = compute(key); }
      return vals[slot];
    };
  }

  const BINS = 4096;

  // One entry over the pixel data `src` (not changed); returns the new data. `counts`: see apply.
  function step(src, c, isCode, counts) {
    const out = new Uint8ClampedArray(src);
    // The lightness of a pixel this entry may change, or -1.
    const candLight = memo(key => {
      const r = key >> 16, g = (key >> 8) & 255, b = key & 255, [h, s, l] = toHsl(r, g, b);
      return l >= c.keepDark && s >= c.keepGrey && inSelect(c, h, s, r, g, b) && !(isCode && isCode(r, g, b)) ? l : -1;
    });
    let map = null;
    if (c.tint) {
      const weight = new Float64Array(BINS), lsum = new Float64Array(BINS);
      let total = 0;
      const histogram = only => {
        for (let i = 0; i < src.length; i += 4) {
          const a = src[i + 3];
          if (!a || (only && !only[i >> 2])) continue;
          const l = candLight((src[i] << 16) | (src[i + 1] << 8) | src[i + 2]);
          if (l < 0) continue;
          const bin = Math.min(BINS - 1, (l * BINS) | 0);
          weight[bin] += a; lsum[bin] += a * l; total += a;
        }
      };
      histogram(counts && counts.length * 4 === src.length ? counts : null);
      if (!total && counts) histogram(null);
      if (!total) return out;
      let acc = 0, bin = 0;
      for (; bin < BINS; bin++) { acc += weight[bin]; if (acc * 2 >= total) break; }
      map = lightMap(lsum[bin] / weight[bin], c.to[2], c.keepDark);
    }
    // The new colour as a packed rgb int, or -1 when the pixel stays.
    const result = memo(key => {
      if (candLight(key) < 0) return -1;
      let [h, s, l] = toHsl(key >> 16, (key >> 8) & 255, key & 255);
      if (c.tint) { h = c.to[0]; s = c.to[1]; l = clamp(map(l), 0, 1); }
      else {
        h += c.dh;
        s = c.ds >= 0 ? s + (1 - s) * c.ds : s * (1 + c.ds);
        l = c.dl >= 0 ? l + (1 - l) * c.dl : l * (1 + c.dl);
      }
      const [r, g, b] = fromHsl(h, s, l);
      return (r << 16) | (g << 8) | b;
    });
    for (let i = 0; i < src.length; i += 4) {
      if (!src[i + 3]) continue;
      const rgb = result((src[i] << 16) | (src[i + 1] << 8) | src[i + 2]);
      if (rgb < 0) continue;
      out[i] = rgb >> 16; out[i + 1] = (rgb >> 8) & 255; out[i + 2] = rgb & 255;
    }
    return out;
  }

  /** A new picture with every entry applied in order; `image` itself when there is nothing to apply. `isCode(r, g, b)` marks code colours to leave alone;
   *  `counts` (1 per pixel) marks the pixels a tint's median counts, such as the template faces. */
  function apply(image, entries, isCode = null, counts = null) {
    const list = (Array.isArray(entries) ? entries : []).map(compile).filter(Boolean);
    if (!list.length) return image;
    let data = image.data;
    for (const c of list) data = step(data, c, isCode, counts);
    return { width: image.width, height: image.height, data };
  }

  /** How many visible pixels the entry's `select` matches (all visible pixels when it has none). */
  function selectCount(image, entry) {
    const c = compile({ mode: "shift", select: entry && entry.select });
    let n = 0;
    const seen = new Map();
    for (let i = 0; i < image.data.length; i += 4) {
      if (!image.data[i + 3]) continue;
      const key = (image.data[i] << 16) | (image.data[i + 1] << 8) | image.data[i + 2];
      let ok = seen.get(key);
      if (ok === undefined) { const [h, s] = toHsl(image.data[i], image.data[i + 1], image.data[i + 2]); seen.set(key, ok = inSelect(c, h, s, image.data[i], image.data[i + 1], image.data[i + 2])); }
      if (ok) n++;
    }
    return n;
  }

  /** The hue (0..360) of "#rrggbb". */
  const hueOf = color => toHsl(...rgbOf(color))[0];

  const signature = entries => (Array.isArray(entries) && entries.length ? JSON.stringify(entries) : "");

  /** Check each image layer's `recolour`. bad(path, message) is called for every problem. */
  function validate(project, bad) {
    for (const sheetName of Object.keys(project.sheets || {})) {
      const layers = project.sheets[sheetName];
      if (!Array.isArray(layers)) continue;
      layers.forEach((layer, i) => {
        if (!layer || typeof layer !== "object" || layer.recolour === undefined) return;
        const at = `sheets.${sheetName}[${i}].recolour`;
        if (layer.kind !== "image") return bad(at, "only picture layers can be recoloured");
        if (!Array.isArray(layer.recolour)) return bad(at, "must be a list of recolour steps");
        if (layer.recolour.length > 8) bad(at, "has too many steps; use 8 or fewer");
        layer.recolour.forEach((e, j) => {
          const here = `${at}[${j}]`, range = (key, lo, hi) => {
            if (e[key] !== undefined && !(isNum(e[key]) && e[key] >= lo && e[key] <= hi)) bad(`${here}.${key}`, `must be a number from ${lo} to ${hi}`);
          };
          if (!e || typeof e !== "object" || Array.isArray(e)) return bad(here, "a recolour step must be an object");
          if (!MODES.includes(e.mode)) return bad(`${here}.mode`, `must be ${MODES.map(m => `"${m}"`).join(" or ")}`);
          range("hue", -180, 180); range("saturation", -1, 1); range("lightness", -1, 1); range("keepDark", 0, 1); range("keepGrey", 0, 1);
          if (e.mode === "tint" && !isHex(e.to)) bad(`${here}.to`, "a tint step needs the new colour as #rrggbb");
          else if (e.to !== undefined && !isHex(e.to)) bad(`${here}.to`, "must be a colour like #2d4a6b");
          if (e.select !== undefined) {
            const s = e.select;
            if (!s || typeof s !== "object" || Array.isArray(s)) bad(`${here}.select`, "must be an object: { color, chroma } or { color, hue, minSat }");
            else {
              if (!isHex(s.color)) bad(`${here}.select.color`, "must be a colour like #2d4a6b");
              if (s.hue !== undefined && !(isNum(s.hue) && s.hue >= 0 && s.hue <= 180)) bad(`${here}.select.hue`, "must be a number from 0 to 180");
              if (s.minSat !== undefined && !(isNum(s.minSat) && s.minSat >= 0 && s.minSat <= 1)) bad(`${here}.select.minSat`, "must be a number from 0 to 1");
              if (s.chroma !== undefined && !(isNum(s.chroma) && s.chroma >= 1 && s.chroma <= 100)) bad(`${here}.select.chroma`, "must be a number from 1 to 100");
            }
          }
        });
      });
    }
  }

  RCG.recolour = { MODES, apply, signature, selectCount, hueOf, validate };
})(globalThis.RCG || (globalThis.RCG = {}));
