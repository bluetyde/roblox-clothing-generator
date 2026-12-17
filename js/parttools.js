// Part tools: move, copy, mirror and trim the body parts of a picture drawn on the whole 585x559 sheet, without
// editing the picture. No DOM here.
//
//   RCG.parttools.apply(image, { limbs, shift, trim })  -> a new picture { width, height, data }, or the same one
//   RCG.parttools.active(layer)                         -> true when the layer has any of the three fields
//   RCG.parttools.signature(layer)                      -> text that changes when the settings change
//   RCG.parttools.fits(image)                           -> true for a 585x559 picture
//   RCG.parttools.validate(layer, sheet, at, bad)
//
// Fields of an image layer (anchor "sheet" or none, 585x559 picture; elsewhere they do nothing):
//   limbs: [{ from, to, mode }]  arm to arm or leg to leg. The source limb lands on the target limb as a mirror image
//          across the middle of the body: outer side onto outer side, inner onto inner, front and back stay put
//          and every face is flipped left to right. mode "copy" draws it over the target and keeps the source,
//          "move" clears the source first, "swap" exchanges the two limbs.
//   shift: { part: rows }        moves the four side faces of a part together, down for a positive number. Top and
//          bottom stay. Rows pushed past the face edge are lost; the rows left behind are clear.
//   trim:  [{ part, from, to, faces? }]  clears the band from..to (fractions of the side height, 0 at the top) of the
//          part's side faces (all four by default).
// They run in that order: limbs, then shift, then trim.
// Pixels a part tool cleared and that are still clear at the end are listed in the result's `cleared` (one byte per
// pixel, only present when there are some). Under a base colour (codes.applyBase) they stay clear instead of being filled.
(function (RCG) {
  "use strict";
  const { W, H, RECTS, PARTS } = RCG.template;

  const MODES = ["copy", "move", "swap"];
  const SIDES = ["front", "back", "right", "left"];
  const FACES = ["front", "back", "right", "left", "top", "bottom"];
  const PAIRS = { larm: "rarm", rarm: "larm", lleg: "rleg", rleg: "lleg" };
  // The face a face lands on after mirroring across the body's middle. Left and right swap: the outer side of one
  // limb is the outer side of the other.
  const MIRROR_FACE = { front: "front", back: "back", top: "top", bottom: "bottom", left: "right", right: "left" };
  const isNum = v => typeof v === "number" && Number.isFinite(v);

  const fits = image => !!image && image.width === W && image.height === H;
  const active = layer => !!layer && ((Array.isArray(layer.limbs) && layer.limbs.length > 0)
    || (!!layer.shift && typeof layer.shift === "object" && Object.keys(layer.shift).length > 0)
    || (Array.isArray(layer.trim) && layer.trim.length > 0));
  const signature = layer => `|pt ${JSON.stringify([layer.limbs || [], layer.shift || {}, layer.trim || []])}`;

  // Copy a face rectangle of `src` onto `dst`, flipped left to right, source-over (or replacing when `replace`).
  function mirrorFace(dst, src, from, to, replace) {
    const [fx, fy, w, h] = from, [tx, ty] = to;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const s = ((fy + y) * W + fx + (w - 1 - x)) * 4, d = ((ty + y) * W + tx + x) * 4, sa = src[s + 3];
      if (replace) { for (let c = 0; c < 4; c++) dst[d + c] = src[s + c]; continue; }
      if (!sa) continue;
      const da = dst[d + 3];
      if (sa === 255 || !da) { for (let c = 0; c < 4; c++) dst[d + c] = src[s + c]; continue; }
      const a = sa / 255, b = da / 255, o = a + b * (1 - a);
      for (let c = 0; c < 3; c++) dst[d + c] = (src[s + c] * a + dst[d + c] * b * (1 - a)) / o;
      dst[d + 3] = o * 255;
    }
  }
  function clearFace(data, rect, cl) {
    const [x, y, w, h] = rect;
    for (let j = 0; j < h; j++) { data.fill(0, ((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4); cl.fill(1, (y + j) * W + x, (y + j) * W + x + w); }
  }

  function limb(data, { from, to, mode }, cl) {
    const before = data.slice();
    if (mode === "swap") {
      for (const face of FACES) {
        mirrorFace(data, before, RECTS[from][face], RECTS[to][MIRROR_FACE[face]], true);
        mirrorFace(data, before, RECTS[to][MIRROR_FACE[face]], RECTS[from][face], true);
      }
      return;
    }
    if (mode === "move") for (const face of FACES) clearFace(data, RECTS[from][face], cl);
    for (const face of FACES) mirrorFace(data, before, RECTS[from][face], RECTS[to][MIRROR_FACE[face]], false);
  }

  function shift(data, part, rows, cl) {
    for (const face of SIDES) {
      const [x, y, w, h] = RECTS[part][face];
      const copy = new Uint8ClampedArray(w * h * 4), flags = new Uint8Array(w * h);
      for (let j = 0; j < h; j++) { copy.set(data.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4); flags.set(cl.subarray((y + j) * W + x, (y + j) * W + x + w), j * w); }
      for (let j = 0; j < h; j++) {
        const o = ((y + j) * W + x) * 4, from = j - rows;
        if (from < 0 || from >= h) { data.fill(0, o, o + w * 4); cl.fill(1, (y + j) * W + x, (y + j) * W + x + w); }
        else { data.set(copy.subarray(from * w * 4, (from + 1) * w * 4), o); cl.set(flags.subarray(from * w, (from + 1) * w), (y + j) * W + x); }
      }
    }
  }

  function trim(data, { part, from, to, faces }, cl) {
    for (const face of faces || SIDES) {
      const [x, y, w, h] = RECTS[part][face];
      for (let j = Math.round(from * h); j < Math.round(to * h); j++) { data.fill(0, ((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4); cl.fill(1, (y + j) * W + x, (y + j) * W + x + w); }
    }
  }

  function apply(image, spec) {
    if (!fits(image) || !active(spec)) return image;
    const data = new Uint8ClampedArray(image.data);
    const cl = new Uint8Array(W * H);
    for (const l of spec.limbs || []) limb(data, l, cl);
    for (const [part, rows] of Object.entries(spec.shift || {})) if (rows) shift(data, part, rows, cl);
    for (const t of spec.trim || []) trim(data, t, cl);
    let any = false;
    for (let p = 0; p < cl.length; p++) { if (cl[p] && data[p * 4 + 3]) cl[p] = 0; else if (cl[p]) any = true; }   // drawn again later: not cleared
    return any ? { width: W, height: H, data, cleared: cl } : { width: W, height: H, data };
  }

  function validate(layer, sheet, at, bad) {
    const parts = PARTS[sheet] || [];
    const part = (v, path) => parts.includes(v) ? true : (bad(path, `must be one of ${parts.join(", ") || "none (this sheet has no body parts)"}`), false);
    if (layer.limbs !== undefined) {
      if (!Array.isArray(layer.limbs)) bad(`${at}.limbs`, "must be a list of { from, to, mode }");
      else layer.limbs.forEach((l, i) => {
        const p = `${at}.limbs[${i}]`;
        if (!l || typeof l !== "object") return bad(p, "must be { from, to, mode }");
        const a = part(l.from, `${p}.from`), b = part(l.to, `${p}.to`);
        if (a && b && PAIRS[l.from] !== l.to) bad(`${p}.to`, `must be the other ${/arm/.test(l.from) ? "arm" : /leg/.test(l.from) ? "leg" : "limb"} (${PAIRS[l.from] || "an arm or a leg"}), not ${JSON.stringify(l.to)}`);
        if (!MODES.includes(l.mode)) bad(`${p}.mode`, `must be one of ${MODES.join(", ")}`);
      });
    }
    if (layer.shift !== undefined) {
      if (!layer.shift || typeof layer.shift !== "object" || Array.isArray(layer.shift)) bad(`${at}.shift`, 'must be an object like { "larm": -12 }');
      else for (const [k, v] of Object.entries(layer.shift)) {
        if (!part(k, `${at}.shift.${k}`)) continue;
        const h = RECTS[k].front[3];
        if (!(Number.isInteger(v) && Math.abs(v) <= h)) bad(`${at}.shift.${k}`, `must be a whole number of rows from -${h} to ${h}`);
      }
    }
    if (layer.trim !== undefined) {
      if (!Array.isArray(layer.trim)) bad(`${at}.trim`, "must be a list of { part, from, to, faces }");
      else layer.trim.forEach((t, i) => {
        const p = `${at}.trim[${i}]`;
        if (!t || typeof t !== "object") return bad(p, "must be { part, from, to }");
        part(t.part, `${p}.part`);
        if (!(isNum(t.from) && t.from >= 0 && t.from <= 1)) bad(`${p}.from`, "must be a number from 0 to 1");
        if (!(isNum(t.to) && t.to >= 0 && t.to <= 1)) bad(`${p}.to`, "must be a number from 0 to 1");
        else if (isNum(t.from) && t.to <= t.from) bad(`${p}.to`, "must be larger than from");
        if (t.faces !== undefined && !(Array.isArray(t.faces) && t.faces.length > 0 && t.faces.every(f => SIDES.includes(f))))
          bad(`${p}.faces`, `must be a non-empty list of ${SIDES.join(", ")}`);
      });
    }
  }

  RCG.parttools = { MODES, SIDES, PAIRS, MIRROR_FACE, fits, active, signature, apply, validate };
})(globalThis.RCG || (globalThis.RCG = {}));
