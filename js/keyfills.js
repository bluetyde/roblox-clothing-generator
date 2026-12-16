// Key fills: give each flat "key" colour of a picture its own colour and fabric texture. No DOM here.
//
// Many pictures mark areas in flat key colours (one for the body, one for the collar, one for a strap). A layer's
// `keyFills` list says what each key colour becomes:
//
//   keyFills: [{ color: "#rrggbb", tolerance: 0..255, fill: "#rrggbb", shade: true|false,
//                texture: "img:name", textureBlend: "multiply|overlay|normal", textureOpacity: 0..1 }]
//
// A pixel within `tolerance` of `color` (on each of red, green and blue, like a code sheet) becomes `fill`. A missing
// tolerance is the layer's code sheet tolerance, or 0. The first fill that matches wins. The pixel keeps its own
// alpha. With `shade`, the fill is scaled by the pixel's lightness (mean of red, green, blue) divided by the key
// colour's, so key areas drawn in a few steps of one colour keep those steps. The texture is blended over the fill the
// way a base colour texture is (js/codes.js): tiled from the picture's top-left, mixed by opacity times its own alpha.
//
//   RCG.keyFills.prepare(layer, images, tolerance, idOf) -> { list, sig } or null when the layer has no usable fill
//   RCG.keyFills.apply(image, prepared)    -> { image, fixed }: a new picture, and 1 per pixel a fill changed
//   RCG.keyFills.keep(out, source, fixed, hidden?) -> puts the filled pixels back into `out` (a code sheet ran after)
//   RCG.keyFills.validate(project, bad)    -> calls bad(path, message) for each problem
(function (RCG) {
  "use strict";

  const isHex = v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const rgbOf = color => [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)];
  const textureKey = value => (typeof value === "string" && /^img:(.+)$/.exec(value)?.[1]) || "";
  const blends = () => RCG.codes.TEXTURE_BLENDS;

  /** The usable fills of a layer, with colours as numbers and its textures looked up; null when there are none. */
  function prepare(layer, images, tolerance, idOf) {
    if (!RCG.codes || !layer || !Array.isArray(layer.keyFills)) return null;
    const fallback = Math.max(0, Math.min(255, Math.floor(Number(tolerance) || 0))), list = [];
    for (const f of layer.keyFills) {
      if (!f || !isHex(f.color) || !isHex(f.fill)) continue;
      const tol = isNum(f.tolerance) ? Math.max(0, Math.min(255, Math.floor(f.tolerance))) : fallback;
      const tex = images?.[textureKey(f.texture)];
      const texture = tex && tex.width > 0 && tex.height > 0 ? tex : null;
      const key = rgbOf(f.color), lum = (key[0] + key[1] + key[2]) / 3;
      list.push({ key, lum, tol, fill: rgbOf(f.fill), shade: f.shade === true, texture,
        blend: blends().includes(f.textureBlend) ? f.textureBlend : "multiply",
        opacity: isNum(f.textureOpacity) ? Math.max(0, Math.min(1, f.textureOpacity)) : 1 });
    }
    if (!list.length) return null;
    const sig = "|keyfills " + JSON.stringify(list.map(f => [f.key, f.tol, f.fill, f.shade, f.texture ? idOf(f.texture) : 0, f.blend, f.opacity]));
    return { list, sig };
  }

  /** (r, g, b) -> true when a prepared key fill takes that colour (recolour leaves those pixels alone). */
  function matcher(prepared) {
    return (r, g, b) => prepared.list.some(k => Math.abs(r - k.key[0]) <= k.tol && Math.abs(g - k.key[1]) <= k.tol && Math.abs(b - k.key[2]) <= k.tol);
  }

  /** A new picture with each key colour replaced, and a mask (1 = this pixel was filled). The input is not changed. */
  function apply(image, prepared) {
    const { width, height, data } = image, out = new Uint8ClampedArray(data), fixed = new Uint8Array(width * height);
    const mix = RCG.codes.mixChannel;
    for (let p = 0, i = 0; p < width * height; p++, i += 4) {
      if (!data[i + 3]) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const f = prepared.list.find(k => Math.abs(r - k.key[0]) <= k.tol && Math.abs(g - k.key[1]) <= k.tol && Math.abs(b - k.key[2]) <= k.tol);
      if (!f) continue;
      const scale = f.shade && f.lum > 0 ? (r + g + b) / 3 / f.lum : 1;
      const base = [Math.max(0, Math.min(255, f.fill[0] * scale)), Math.max(0, Math.min(255, f.fill[1] * scale)), Math.max(0, Math.min(255, f.fill[2] * scale))];
      let k = 0, ti = 0;
      if (f.texture) {
        const x = p % width, y = (p - x) / width, t = f.texture;
        ti = ((y % t.height) * t.width + (x % t.width)) * 4;
        k = f.opacity * t.data[ti + 3] / 255;
      }
      for (let c = 0; c < 3; c++) {
        out[i + c] = k > 0 ? base[c] + (mix[f.blend](base[c] / 255, f.texture.data[ti + c] / 255) * 255 - base[c]) * k : base[c];
      }
      fixed[p] = 1;
    }
    return { image: { width, height, data: out }, fixed };
  }

  /** Copy the filled pixels of `source` over `out` (a code sheet ran on `source`), and un-hide them. */
  function keep(out, source, fixed, hidden = null) {
    for (let p = 0; p < fixed.length; p++) {
      if (!fixed[p]) continue;
      out.data.set(source.data.subarray(p * 4, p * 4 + 4), p * 4);
      if (hidden) hidden[p] = 0;
    }
  }

  /** Check each image layer's `keyFills`. bad(path, message) is called for every problem. */
  function validate(project, bad) {
    const pictures = project.images && typeof project.images === "object" ? project.images : {};
    for (const sheetName of Object.keys(project.sheets || {})) {
      const layers = project.sheets[sheetName];
      if (!Array.isArray(layers)) continue;
      layers.forEach((layer, i) => {
        if (!layer || typeof layer !== "object" || layer.keyFills === undefined) return;
        const at = `sheets.${sheetName}[${i}].keyFills`;
        if (layer.kind !== "image") return bad(at, "only picture layers can have key fills");
        if (!Array.isArray(layer.keyFills)) return bad(at, "must be a list of fills: { color, fill, tolerance, shade, texture }");
        layer.keyFills.forEach((f, j) => {
          const here = `${at}[${j}]`;
          if (!f || typeof f !== "object" || Array.isArray(f)) return bad(here, "a key fill must be an object");
          if (!isHex(f.color)) bad(`${here}.color`, "must be the key colour of the picture as #rrggbb");
          if (!isHex(f.fill)) bad(`${here}.fill`, "must be the new colour as #rrggbb");
          if (f.tolerance !== undefined && !(Number.isInteger(f.tolerance) && f.tolerance >= 0 && f.tolerance <= 255)) bad(`${here}.tolerance`, "must be a whole number from 0 to 255");
          if (f.shade !== undefined && typeof f.shade !== "boolean") bad(`${here}.shade`, "must be true or false");
          if (f.texture !== undefined) {
            const key = textureKey(f.texture);
            if (!key) bad(`${here}.texture`, 'must look like "img:name"');
            else if (!Object.hasOwn(pictures, key)) bad(`${here}.texture`, `no picture named "${key}" in images`);
          }
          if (f.textureBlend !== undefined && !blends().includes(f.textureBlend)) bad(`${here}.textureBlend`, `unknown blend ${JSON.stringify(f.textureBlend)}; use ${blends().join(", ")}`);
          if (f.textureOpacity !== undefined && !(isNum(f.textureOpacity) && f.textureOpacity >= 0 && f.textureOpacity <= 1)) bad(`${here}.textureOpacity`, "must be a number from 0 to 1");
        });
      });
    }
  }

  RCG.keyFills = { prepare, apply, keep, matcher, validate };
})(globalThis.RCG || (globalThis.RCG = {}));
