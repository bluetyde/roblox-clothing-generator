// Measurements of one picture on the whole sheet, after its colour codes. No DOM here.
//
//   RCG.piece.measure(image, codes, opts?) -> {
//     sheetSized, faceArea, visible, visibleShare, hidden, clearInside, clearTotal, clearBig, needsBase,
//     nearlyEmpty, offFaceFill, outside, periodic }
//
// image = { width, height, data } (RGBA, or RGB which is taken as opaque); codes = a code sheet or null.
// Squares are the template's: the torso and the two limbs. Arms and legs share their squares, so they count once.
// Face keys: "torso.front" ... "torso.bottom", "rlimb.front" ... "llimb.bottom".
//   hidden        drawn pixels in squares that a code (or `others: "hide"`) made clear
//   clearInside   per face: pixels in squares that are clear in the picture itself and that no code hid
//   needsBase     the sheet hides pixels AND real clear areas are left. Per the README a base colour paints every pixel
//                 inside the squares that a code did not hide, so when "not covered" is marked with a hidden key colour,
//                 the clear pixels are what the maker left for the wearer's colour.
//   offFaceFill   opaque colours no code matches that fill a whole face (same rule as the face-fill check)
//   periodic      null, or { dx, dy, strength, coverage, rhythm }: a field of thin repeated strokes. strength is the share of
//                 drawn pixels in 1 px wide strokes (a field of short dashes gives nearly 1, dirt and cloth under 0.2);
//                 coverage is the share of 16 px blocks with any drawing; dx, dy and rhythm are the best repeat distance
//                 of the drawn/clear mask and how far its correlation climbs back after the dip (information only)
// `opts.limits` overrides LIMITS (for tests and tuning).
//
//   RCG.piece.keyRows(image) -> [{ box: [x, y, w, h], swatches, inFaces }]: rows of small solid squares of different colours
//   (a maker's colour key drawn on the sheet). inFaces = pixels of the row's box that lie inside the template's squares.
//   More than LIMITS.keyMaxRows rows is a pattern of squares (pixel art), not a key: then none.
(function (RCG) {
  "use strict";

  const LIMITS = {
    clearAlpha: 8,      // alpha below this counts as clear: faint 1-7 values are anti-alias dust, not drawn
    hideMin: 2000,      // pixels a sheet must hide before a clear area means "left for the base": a few stray hidden pixels do not
    clearMin: 150,      // clear pixels (in blobs of `specks`+) before a base is missed: a strap is hundreds, a flaw is tens
    specks: 6,          // a clear blob must have this many pixels to count: 1-5 px holes are noise
    emptyShare: 0.005,  // visible share of the squares below which the layer shows almost nothing
    faceFill: 0.9,      // share of a face one unmatched opaque colour must fill (the face-fill check's rule)
    maxLag: 24,         // longest repeat distance tried, in pixels
    minLag: 2,          // the shortest: 1 px lags only measure smoothness
    periodStrength: 0.5,// share of drawn pixels in 1 px strokes at which a picture is a dash or line field (dirt and cloth sit under 0.2)
    periodCoverage: 0.6,// share of 16 px blocks with drawing for the pattern to count as "over the garment"
    keySide: [6, 24],   // key swatch: both sides in this range, in px
    keyRatio: [0.75, 1.33],// width / height of a swatch
    keyFill: 0.9,       // share of its bounding box a swatch of one exact colour must fill
    keyMin: 4,          // least swatches in a row
    keyColours: 4,      // least different colours in a row
    keySizeSpread: 3,   // sides of the swatches in a row differ by at most this
    keyTopSpread: 3,    // top edges in a row differ by at most this
    keyGapSpread: 4,    // gaps between neighbours differ by at most this
    keyGapMax: 2,       // a gap is at most this many times the swatch side
    keyMaxRows: 4,      // more rows than this on the sheet is a pattern of squares (pixel art), not a maker's key
    periodMinShare: 0.02,// least visible share for a pattern test: a few marks cannot make a field
  };

  const FACES = ["front", "back", "right", "left", "top", "bottom"];
  const GROUPS = [["torso", "torso"], ["rlimb", "rarm"], ["llimb", "larm"]];
  let layout = null;
  function faces() {
    if (layout) return layout;
    const { RECTS } = RCG.template;
    layout = [];
    for (const [key, part] of GROUPS) for (const f of FACES) layout.push({ key: `${key}.${f}`, group: key, face: f, rect: RECTS[part][f] });
    return layout;
  }

  function rgba(image) {
    const n = image.width * image.height, d = image.data;
    if (d.length === n * 4) return d;
    if (d.length !== n * 3) return null;
    const out = new Uint8ClampedArray(n * 4);
    for (let p = 0; p < n; p++) { out[p * 4] = d[p * 3]; out[p * 4 + 1] = d[p * 3 + 1]; out[p * 4 + 2] = d[p * 3 + 2]; out[p * 4 + 3] = 255; }
    return out;
  }

  // Number of clear pixels (flag array over one face, w x h) in 4-connected blobs of at least `min` pixels.
  function bigBlobs(flag, w, h, min) {
    const seen = new Uint8Array(w * h), stack = [];
    let total = 0;
    for (let s = 0; s < w * h; s++) {
      if (!flag[s] || seen[s]) continue;
      let n = 0;
      seen[s] = 1; stack.push(s);
      while (stack.length) {
        const p = stack.pop(), x = p % w;
        n++;
        if (x > 0 && flag[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
        if (x < w - 1 && flag[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
        if (p >= w && flag[p - w] && !seen[p - w]) { seen[p - w] = 1; stack.push(p - w); }
        if (p < w * h - w && flag[p + w] && !seen[p + w]) { seen[p + w] = 1; stack.push(p + w); }
      }
      if (n >= min) total += n;
    }
    return total;
  }

  // Repeating pattern in the drawn/clear mask of the picture after codes. For each direction (across, down, two diagonals),
  // the Pearson correlation of the signal with itself shifted by k px, inside one face. A smooth blotchy picture
  // only falls with k. A regular pattern falls and then climbs again, so what counts is how far r(k) climbs above
  // the lowest value at shorter lags.
  const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
  // Share of drawn pixels that are part of a 1 px wide stroke (clear on both sides, drawn above or below, or the same
  // across): the mark of a field of short dashes. The larger of the upright and the sideways share.
  function streak(alpha, list) {
    const { W } = RCG.template;
    let up = 0, side = 0, n = 0;
    for (const f of list) {
      const [x0, y0, w, h] = f.rect;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const p = (y0 + y) * W + x0 + x;
        if (!alpha[p]) continue;
        n++;
        if (!alpha[p - 1] && !alpha[p + 1] && (alpha[p - W] || alpha[p + W])) up++;
        if (!alpha[p - W] && !alpha[p + W] && (alpha[p - 1] || alpha[p + 1])) side++;
      }
    }
    return n ? Math.round(Math.max(up, side) / n * 1000) / 1000 : 0;
  }
  function periodic(alpha, list, L, visibleShare) {
    const { W } = RCG.template;
    let coverage = 0, blocks = 0;
    for (const f of list) {
      const [x0, y0, w, h] = f.rect;
      for (let by = 0; by < h; by += 16) for (let bx = 0; bx < w; bx += 16) {
        blocks++;
        let any = false;
        for (let y = y0 + by; y < y0 + Math.min(h, by + 16) && !any; y++) for (let x = x0 + bx; x < x0 + Math.min(w, bx + 16); x++) if (alpha[y * W + x]) { any = true; break; }
        if (any) coverage++;
      }
    }
    coverage /= blocks;
    if (visibleShare < L.periodMinShare) return { dx: 0, dy: 0, strength: 0, coverage, rhythm: 0 };
    const mask = new Uint8Array(alpha.length);
    for (let p = 0; p < mask.length; p++) mask[p] = alpha[p] ? 255 : 0;
    let best = { dx: 0, dy: 0, strength: 0 };
    for (const [ux, uy] of DIRS) {
      let low = 1;
      for (let k = 1; k <= L.maxLag; k++) {
        const dx = ux * k, dy = uy * k;
        let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
        for (const f of list) {
          const [x0, y0, w, h] = f.rect;
          const xa = Math.max(0, -dx), xb = Math.min(w, w - dx), ya = Math.max(0, -dy), yb = Math.min(h, h - dy);
          for (let y = ya; y < yb; y++) {
            let p = (y0 + y) * W + x0 + xa;
            const step = dy * W + dx;
            for (let x = xa; x < xb; x++, p++) {
              const a = mask[p], b = mask[p + step];
              n++; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
            }
          }
        }
        const va = saa - sa * sa / n, vb = sbb - sb * sb / n;
        if (n < 100 || va <= 0 || vb <= 0) break;
        const r = (sab - sa * sb / n) / Math.sqrt(va * vb);
        if (k >= L.minLag) {
          const strength = Math.min(r, r - low);
          if (strength > best.strength) best = { dx, dy, strength };
        }
        if (r < low) low = r;
      }
    }
    return { dx: best.dx, dy: best.dy, strength: streak(alpha, list), coverage: Math.round(coverage * 1000) / 1000, rhythm: Math.round(best.strength * 1000) / 1000 };
  }

  function measure(image, codes, opts = {}) {
    const L = { ...LIMITS, ...(opts.limits || {}) }, T = RCG.template, { W, H } = T, list = faces();
    const faceArea = list.reduce((n, f) => n + f.rect[2] * f.rect[3], 0);
    const clearInside = Object.fromEntries(list.map(f => [f.key, 0]));
    const m = { sheetSized: false, faceArea, visible: 0, visibleShare: 0, hidden: 0, clearInside, clearTotal: 0, clearBig: 0,
      needsBase: false, nearlyEmpty: false, offFaceFill: [], outside: 0, periodic: null };
    if (!image || image.width !== W || image.height !== H) return m;
    const src = rgba(image);
    if (!src) return m;
    m.sheetSized = true;
    const out = codes ? RCG.codes.apply({ width: W, height: H, data: src }, codes).data : src;
    const inSquare = new Uint8Array(W * H), alpha = new Uint8Array(W * H);
    let clearBig = 0;
    for (const f of list) {
      const [x0, y0, w, h] = f.rect, flag = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = (y0 + y) * W + x0 + x, i = p * 4, sa = src[i + 3], oa = out[i + 3];
        inSquare[p] = 1;
        alpha[p] = oa;
        if (oa > 0) m.visible++;
        if (sa > 0 && oa === 0) m.hidden++;
        else if (sa < L.clearAlpha) { m.clearInside[f.key]++; flag[y * w + x] = 1; }
      }
      clearBig += bigBlobs(flag, w, h, L.specks);
    }
    for (const k of Object.keys(clearInside)) m.clearTotal += clearInside[k];
    m.clearBig = clearBig;
    for (let p = 0; p < W * H; p++) if (!inSquare[p] && out[p * 4 + 3]) m.outside++;
    m.visibleShare = m.visible / faceArea;
    m.needsBase = m.hidden >= L.hideMin && clearBig >= L.clearMin;
    m.nearlyEmpty = m.visibleShare < L.emptyShare;

    if (codes && codes.others !== "hide") {
      const isCode = RCG.codes.matcher(codes), found = new Map();
      for (const f of list) {
        const [x0, y0, w, h] = f.rect, tally = new Map();
        for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
          const i = (y * W + x) * 4;
          if (src[i + 3] < 255 || isCode(src[i], src[i + 1], src[i + 2])) continue;
          const key = (src[i] << 16) | (src[i + 1] << 8) | src[i + 2];
          tally.set(key, (tally.get(key) || 0) + 1);
        }
        for (const [key, n] of tally) if (n >= L.faceFill * w * h) {
          if (!found.has(key)) found.set(key, []);
          found.get(key).push(f.key);
        }
      }
      m.offFaceFill = [...found].map(([key, fs]) => ({ color: "#" + key.toString(16).padStart(6, "0"), faces: fs }));
    }

    m.periodic = m.visible ? periodic(alpha, list, L, m.visibleShare) : null;
    return m;
  }

  // Rows of colour swatches (a maker's colour key). One labelling pass over the picture for components of one exact colour.
  function keyRows(image, opts = {}) {
    const L = { ...LIMITS, ...(opts.limits || {}) };
    if (!image || !image.width || !image.height) return [];
    const src = rgba(image);
    if (!src) return [];
    const w = image.width, h = image.height, seen = new Uint8Array(w * h), stack = new Int32Array(w * h), cands = [];
    for (let s = 0; s < w * h; s++) {
      if (seen[s]) continue;
      const i0 = s * 4;
      if (!src[i0 + 3]) { seen[s] = 1; continue; }
      const r = src[i0], g = src[i0 + 1], b = src[i0 + 2];
      let sp = 0, n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
      seen[s] = 1; stack[sp++] = s;
      while (sp) {
        const p = stack[--sp], x = p % w, y = (p - x) / w;
        n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let k = 0; k < 4; k++) {
          const q = k === 0 ? (x > 0 ? p - 1 : -1) : k === 1 ? (x < w - 1 ? p + 1 : -1) : k === 2 ? (y > 0 ? p - w : -1) : (y < h - 1 ? p + w : -1);
          if (q < 0 || seen[q]) continue;
          const i = q * 4;
          if (src[i + 3] && src[i] === r && src[i + 1] === g && src[i + 2] === b) { seen[q] = 1; stack[sp++] = q; }
        }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (bw < L.keySide[0] || bw > L.keySide[1] || bh < L.keySide[0] || bh > L.keySide[1]) continue;
      const ratio = bw / bh;
      if (ratio < L.keyRatio[0] || ratio > L.keyRatio[1] || n < L.keyFill * bw * bh) continue;
      cands.push({ x: x0, y: y0, w: bw, h: bh, color: (r << 16) | (g << 8) | b });
    }
    // Group by top edge, then sweep each group left to right for evenly spaced runs.
    cands.sort((p, q) => p.y - q.y || p.x - q.x);
    const rows = [], list = faces(), used = new Set();
    for (let a = 0; a < cands.length; a++) {
      if (used.has(a)) continue;
      const top = cands[a].y, group = [];
      for (let b = a; b < cands.length && cands[b].y - top <= L.keyTopSpread; b++) if (!used.has(b)) group.push(b);
      group.sort((p, q) => cands[p].x - cands[q].x);
      for (let i = 0; i < group.length;) {
        const run = [group[i]];
        let minW = cands[group[i]].w, maxW = minW, minH = cands[group[i]].h, maxH = minH, minGap = Infinity, maxGap = -Infinity;
        for (let j = i + 1; j < group.length; j++) {
          const c = cands[group[j]], prev = cands[run[run.length - 1]], gap = c.x - (prev.x + prev.w);
          const nMinW = Math.min(minW, c.w), nMaxW = Math.max(maxW, c.w), nMinH = Math.min(minH, c.h), nMaxH = Math.max(maxH, c.h);
          const nMinGap = Math.min(minGap, gap), nMaxGap = Math.max(maxGap, gap);
          if (gap < 0 || nMaxW - nMinW > L.keySizeSpread || nMaxH - nMinH > L.keySizeSpread || nMaxGap - nMinGap > L.keyGapSpread || gap > L.keyGapMax * Math.max(nMaxW, nMaxH)) break;
          run.push(group[j]); minW = nMinW; maxW = nMaxW; minH = nMinH; maxH = nMaxH; minGap = nMinGap; maxGap = nMaxGap;
        }
        if (run.length >= L.keyMin && new Set(run.map(k => cands[k].color)).size >= L.keyColours) {
          let bx0 = w, by0 = h, bx1 = 0, by1 = 0;
          for (const k of run) { const c = cands[k]; used.add(k); bx0 = Math.min(bx0, c.x); by0 = Math.min(by0, c.y); bx1 = Math.max(bx1, c.x + c.w); by1 = Math.max(by1, c.y + c.h); }
          let inFaces = 0;
          for (const f of list) {
            const [fx, fy, fw, fh] = f.rect;
            const ox = Math.min(bx1, fx + fw) - Math.max(bx0, fx), oy = Math.min(by1, fy + fh) - Math.max(by0, fy);
            if (ox > 0 && oy > 0) inFaces += ox * oy;
          }
          rows.push({ box: [bx0, by0, bx1 - bx0, by1 - by0], swatches: run.length, inFaces });
          i += run.length;
        } else i++;
      }
    }
    return rows.length > L.keyMaxRows ? [] : rows;
  }

  RCG.piece = { measure, keyRows, LIMITS, FACES: faces };
})(globalThis.RCG || (globalThis.RCG = {}));
