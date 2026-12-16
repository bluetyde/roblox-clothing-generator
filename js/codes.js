// Colour code sheets: turn the flat colours of a "colour coded" picture into overlays. No DOM here.
//
// A colour coded asset paints each overlay (stitching, a highlight, shading) in one flat code colour. A code
// sheet says what each code colour stands for: black or white at some opacity, another colour, clear, or
// unchanged. The sheet is plain data in `project.codeSheets[id]`, and an image layer picks one with `codes: id`.
//
//   sheet = { name, tolerance: 0..32, others: "keep" | "hide", codes: [{ color: "#rrggbb", to, opacity }] }
//   to: "black" | "white" | "#rrggbb" | "hide" | "keep"        opacity: 0 to 1
//
// Per source pixel: alpha 0 stays clear. Otherwise the first code whose colour is within `tolerance` on every
// channel wins. black, white and #rrggbb give that colour with alpha = round(opacity * source alpha); hide
// gives clear; keep leaves the pixel as it is. When no code matches, `others` decides (keep it or make it clear).
//
//   RCG.codes.apply(image, sheet, hidden?)  -> a new { width, height, data }; `hidden` (a Uint8Array, one byte per
//                                      pixel) is set to 1 where a code or `others: "hide"` cleared a drawn pixel
//   RCG.codes.applyBase(image, base, mask, hidden?, texture?) -> the picture with the base colour (and a blended texture) under it, inside `mask`
//   RCG.codes.mixChannel               -> { multiply, overlay, normal }: one channel of a texture over a colour, both 0..1 (key fills use it too)
//   RCG.codes.faceMask(sheet)          -> 1 where the template has a face (sheet "shirt" or "pants"), else 0
//   RCG.codes.baseFits(image)          -> true when a base colour can apply (the picture is 585x559)
//   RCG.codes.palette(image, limit)    -> { colors: [{ color, count }], total, more }
//   RCG.codes.unmapped(image, sheet)   -> [{ color, count }]: colours no code matches
//   RCG.codes.signature(sheet)         -> text that changes when the sheet's meaning changes
//   RCG.codes.validate(project, bad)   -> calls bad(path, message) for each problem
(function (RCG) {
  "use strict";

  const TARGETS = ["black", "white", "hide", "keep"];
  const OTHERS = ["keep", "hide"];
  const MAX_TOLERANCE = 32;
  const isHex = v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const hex = (r, g, b) => "#" + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
  const rgbOf = color => [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)];

  // The sheet as the maths needs it: numbers for colours, defaults filled in, codes that are not usable left out.
  function compile(sheet) {
    const tolerance = Math.max(0, Math.min(MAX_TOLERANCE, Math.floor(Number(sheet?.tolerance) || 0)));
    const codes = [];
    for (const code of sheet?.codes || []) {
      if (!code || !isHex(code.color)) continue;
      const to = typeof code.to === "string" ? code.to.toLowerCase() : "keep";
      if (!TARGETS.includes(to) && !isHex(to)) continue;
      const opacity = isNum(code.opacity) ? Math.max(0, Math.min(1, code.opacity)) : 1;
      codes.push({ at: rgbOf(code.color), to, opacity, rgb: to === "black" ? [0, 0, 0] : to === "white" ? [255, 255, 255] : isHex(to) ? rgbOf(to) : null });
    }
    return { tolerance, hide: sheet?.others === "hide", codes };
  }

  // The first code within tolerance of (r, g, b), or null.
  function match(c, r, g, b) {
    for (const code of c.codes) {
      const [cr, cg, cb] = code.at;
      if (Math.abs(r - cr) <= c.tolerance && Math.abs(g - cg) <= c.tolerance && Math.abs(b - cb) <= c.tolerance) return code;
    }
    return null;
  }

  /** A new picture: `image` with every code colour replaced as `sheet` says. The input is not changed. */
  function apply(image, sheet, hidden = null) {
    const { width, height, data } = image, c = compile(sheet), out = new Uint8ClampedArray(data.length);
    const seen = new Map();   // rgb -> the code that wins for it (or null): flat pictures repeat colours
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (!a) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2], key = (r << 16) | (g << 8) | b;
      let code = seen.get(key);
      if (code === undefined) seen.set(key, code = match(c, r, g, b));
      if (!code) {
        if (!c.hide) { out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a; }
        else if (hidden) hidden[i >> 2] = 1;
      } else if (code.to === "keep") { out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a; }
      else if (code.to !== "hide") {
        out[i] = code.rgb[0]; out[i + 1] = code.rgb[1]; out[i + 2] = code.rgb[2];
        out[i + 3] = Math.round(code.opacity * a);
      } else if (hidden) hidden[i >> 2] = 1;
    }
    return { width, height, data: out };
  }

  // A base colour needs a picture the size of the template, so its pixels line up with the template's faces.
  const baseFits = image => !!image && image.width === RCG.template.W && image.height === RCG.template.H;

  const masks = {};
  /** 1 where the template has a face of the sheet ("shirt" or "pants"), else 0. Do not change the result. */
  function faceMask(sheet) {
    if (masks[sheet]) return masks[sheet];
    const { W, H, RECTS, PARTS } = RCG.template, m = masks[sheet] = new Uint8Array(W * H);
    for (const part of PARTS[sheet])
      for (const [x, y, w, h] of Object.values(RECTS[part]))
        for (let j = y; j < y + h; j++) m.fill(1, j * W + x, j * W + x + w);
    return m;
  }

  const TEXTURE_BLENDS = ["multiply", "overlay", "normal"];
  // One channel of the texture laid over the base, both 0..1.
  const mixChannel = {
    multiply: (b, t) => b * t,
    overlay: (b, t) => (b < 0.5 ? 2 * b * t : 1 - 2 * (1 - b) * (1 - t)),
    normal: (b, t) => t,
  };

  /**
   * A new picture: inside `mask`, `base` ("#rrggbb") opaque with the picture over it; a pixel that `hidden` marks
   * stays clear. Outside `mask` the picture is unchanged. The input is not changed.
   * `texture` ({ image, blend, opacity }, optional) is laid over the base first: the picture tiles from the sheet's
   * top-left at its own size, is blended with the base (multiply, overlay or normal), and is mixed back into the
   * plain base by opacity times its own alpha. The picture goes over that backdrop.
   */
  function applyBase(image, base, mask, hidden = null, texture = null) {
    const { width, height, data } = image, out = new Uint8ClampedArray(data), [br, bg, bb] = rgbOf(base);
    const tex = texture && texture.image && texture.image.width > 0 && texture.image.height > 0 ? texture.image : null;
    const mixer = mixChannel[texture?.blend] || mixChannel.multiply;
    const opacity = isNum(texture?.opacity) ? Math.max(0, Math.min(1, texture.opacity)) : 1;
    const bn = [br / 255, bg / 255, bb / 255];
    for (let p = 0, i = 0; p < width * height; p++, i += 4) {
      if (!mask[p] || (hidden && hidden[p])) continue;
      const a = data[i + 3];
      if (a === 255) continue;
      let r = br, g = bg, b = bb;
      if (tex) {
        const x = p % width, y = (p - x) / width, ti = ((y % tex.height) * tex.width + (x % tex.width)) * 4, k = opacity * tex.data[ti + 3] / 255;
        if (k > 0) {
          r = br + (mixer(bn[0], tex.data[ti] / 255) * 255 - br) * k;
          g = bg + (mixer(bn[1], tex.data[ti + 1] / 255) * 255 - bg) * k;
          b = bb + (mixer(bn[2], tex.data[ti + 2] / 255) * 255 - bb) * k;
        }
      }
      const t = a / 255;
      out[i] = data[i] * t + r * (1 - t); out[i + 1] = data[i + 1] * t + g * (1 - t); out[i + 2] = data[i + 2] * t + b * (1 - t);
      out[i + 3] = 255;
    }
    return { width, height, data: out };
  }

  // Every colour of the picture with alpha above 0, as Map(rgb int -> pixel count).
  function counts(image) {
    const { data } = image, map = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }
  const listOf = map => [...map].map(([key, count]) => ({ color: hex(key >> 16, (key >> 8) & 255, key & 255), count }))
    .sort((p, q) => q.count - p.count || (p.color < q.color ? -1 : 1));

  /** The colours of a picture, most common first (pixels with alpha 0 are not counted). `more` is how many colours are left out of the list. */
  function palette(image, limit = 64) {
    const all = listOf(counts(image)), colors = all.slice(0, limit);
    return { colors, total: all.length, more: all.length - colors.length };
  }

  /** The colours of a picture that no code in the sheet matches, most common first. */
  function unmapped(image, sheet) {
    const c = compile(sheet), map = counts(image);
    for (const key of [...map.keys()]) if (match(c, key >> 16, (key >> 8) & 255, key & 255)) map.delete(key);
    return listOf(map);
  }

  /** A function (r, g, b) -> true when a code of `sheet` matches that colour. */
  function matcher(sheet) {
    const c = compile(sheet), seen = new Map();
    return (r, g, b) => {
      const key = (r << 16) | (g << 8) | b;
      let hit = seen.get(key);
      if (hit === undefined) seen.set(key, hit = !!match(c, r, g, b));
      return hit;
    };
  }

  /** The code of `sheet` that wins for this colour ("#rrggbb"), or null. */
  function find(sheet, color) {
    const c = compile(sheet), [r, g, b] = rgbOf(color), code = match(c, r, g, b);
    return code ? hex(...code.at) : null;
  }

  /** A text that is the same for sheets that paint the same way. Names are left out. */
  function signature(sheet) {
    const c = compile(sheet);
    return JSON.stringify([c.tolerance, c.hide ? "hide" : "keep", c.codes.map(k => [hex(...k.at), k.to, k.opacity])]);
  }

  /** Check project.codeSheets and each layer's `codes`. bad(path, message) is called for every problem. */
  function validate(project, bad) {
    const sheets = project.codeSheets;
    if (sheets !== undefined && (!sheets || typeof sheets !== "object" || Array.isArray(sheets))) bad("codeSheets", "must be an object of colour code sheets");
    const known = sheets && typeof sheets === "object" && !Array.isArray(sheets) ? sheets : {};
    for (const [id, sheet] of Object.entries(known)) {
      const at = `codeSheets.${id}`;
      if (!sheet || typeof sheet !== "object" || Array.isArray(sheet)) { bad(at, "a colour code sheet must be an object"); continue; }
      if (sheet.name !== undefined && !(typeof sheet.name === "string" && sheet.name.length <= 60)) bad(`${at}.name`, "must be text of 60 characters or fewer");
      if (sheet.tolerance !== undefined && !(Number.isInteger(sheet.tolerance) && sheet.tolerance >= 0 && sheet.tolerance <= MAX_TOLERANCE)) bad(`${at}.tolerance`, `must be a whole number from 0 to ${MAX_TOLERANCE}`);
      if (sheet.others !== undefined && !OTHERS.includes(sheet.others)) bad(`${at}.others`, `must be ${OTHERS.map(o => `"${o}"`).join(" or ")}`);
      if (!Array.isArray(sheet.codes)) { bad(`${at}.codes`, "must be a list of codes: { color, to, opacity }"); continue; }
      sheet.codes.forEach((code, i) => {
        const here = `${at}.codes[${i}]`;
        if (!code || typeof code !== "object") return bad(here, "a code must be an object");
        if (!isHex(code.color)) bad(`${here}.color`, "must be the code colour as #rrggbb");
        if (!(typeof code.to === "string" && (TARGETS.includes(code.to) || isHex(code.to)))) bad(`${here}.to`, `must be ${TARGETS.join(", ")} or a colour like #2d4a6b`);
        if (code.opacity !== undefined && !(isNum(code.opacity) && code.opacity >= 0 && code.opacity <= 1)) bad(`${here}.opacity`, "must be a number from 0 to 1");
      });
    }
    for (const sheetName of Object.keys(project.sheets || {})) {
      const layers = project.sheets[sheetName];
      if (!Array.isArray(layers)) continue;
      layers.forEach((layer, i) => {
        if (layer && typeof layer === "object" && layer.base !== undefined) {
          if (layer.kind !== "image") bad(`sheets.${sheetName}[${i}].base`, "only picture layers can have a base colour");
          else if (!isHex(layer.base)) bad(`sheets.${sheetName}[${i}].base`, "must be a colour like #2d4a6b");
        }
        if (layer && typeof layer === "object" && layer.kind === "image") {
          const at = `sheets.${sheetName}[${i}]`, pictures = project.images && typeof project.images === "object" ? project.images : {};
          if (layer.texture !== undefined) {
            const key = typeof layer.texture === "string" && /^img:(.+)$/.exec(layer.texture)?.[1];
            if (!key) bad(`${at}.texture`, 'must look like "img:name"');
            else if (!Object.hasOwn(pictures, key)) bad(`${at}.texture`, `no picture named "${key}" in images`);
          }
          if (layer.textureBlend !== undefined && !TEXTURE_BLENDS.includes(layer.textureBlend)) bad(`${at}.textureBlend`, `unknown blend ${JSON.stringify(layer.textureBlend)}; use ${TEXTURE_BLENDS.join(", ")}`);
          if (layer.textureOpacity !== undefined && !(isNum(layer.textureOpacity) && layer.textureOpacity >= 0 && layer.textureOpacity <= 1)) bad(`${at}.textureOpacity`, "must be a number from 0 to 1");
        }
        if (!layer || typeof layer !== "object" || layer.codes === undefined) return;
        const at = `sheets.${sheetName}[${i}].codes`;
        if (layer.kind !== "image") bad(at, "only picture layers can use a colour code sheet");
        else if (typeof layer.codes !== "string") bad(at, "must be the id of a sheet in codeSheets");
        else if (!Object.hasOwn(known, layer.codes)) bad(at, `no colour code sheet "${layer.codes}" in codeSheets${Object.keys(known).length ? "; use " + Object.keys(known).join(", ") : ""}`);
      });
    }
  }

  RCG.codes = { TARGETS, TEXTURE_BLENDS, OTHERS, MAX_TOLERANCE, apply, applyBase, mixChannel, faceMask, baseFits, palette, unmapped, matcher, find, signature, validate };
})(globalThis.RCG || (globalThis.RCG = {}));
