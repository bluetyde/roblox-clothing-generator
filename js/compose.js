// Project -> RGBA sheets. No DOM here: it works on plain typed arrays, so a command-line tool can use it.
//
//   const composer = RCG.compose.create();
//   const { shirt, pants, tshirt } = composer.render(project, images, hooks);
//
// `images` maps a project image key to its decoded picture { width, height, data } (RGBA). Compose never decodes.
// `hooks.draw(item, kit, geom)` is optional: built-in text and emblems are drawn with a canvas, so only a
// browser can supply it. It returns RGBA for geom (width, height, scale, ox, oy), or null. Without it those
// items are left out.
//
// An image layer with `codes: "<id>"` is drawn through that colour code sheet of project.codeSheets (js/codes.js).
// Layer kinds drawn here: garment, image, fill (colour or pattern on chosen regions), text (a built-in pixel
// font, so no canvas is needed) and paint (vector strokes). `detail` and `shade` are reserved and skipped.
// A layer with `sym: true` is also drawn on the opposite side of the body (the body's left/right symmetry,
// not a flip of the sheet). A layer anchored to "part.wrap" (for example "torso.wrap") is placed on the strip
// that goes once around that body part, so it runs from the front onto the side without a seam.
// With project.background.mode "own", the shirt and pants sheets get our colour outside the faces and credits (js/background.js).
(function (RCG) {
  "use strict";
  const { W, H, RECTS, BOXES, paint } = RCG.template;
  const O = RCG.outfit;

  const TSHIRT = 512;
  const SHEET = { width: W, height: H, scale: 1, ox: 0, oy: 0 };

  // ---- Putting one layer over the sheet ------------------------------------------------------------------

  const BLEND = {
    multiply: (s, d) => (s * d) / 255,
    screen: (s, d) => 255 - ((255 - s) * (255 - d)) / 255,
    overlay: (s, d) => (d < 128 ? (2 * s * d) / 255 : 255 - (2 * (255 - s) * (255 - d)) / 255),
  };

  // Source-over on straight (not premultiplied) RGBA. Plain normal blending at full opacity is the case
  // the built-in garments use, so it stays a simple loop.
  function over(dst, src, opacity = 1, blend = "normal") {
    const mode = BLEND[blend];
    for (let i = 0; i < dst.length; i += 4) {
      if (!src[i + 3]) continue;
      const as = (src[i + 3] / 255) * opacity;
      if (!as) continue;
      const ad = dst[i + 3] / 255, ao = as + ad * (1 - as);
      for (let c = 0; c < 3; c++) {
        let s = src[i + c];
        if (mode && ad) s = (1 - ad) * s + ad * mode(s, dst[i + c]);
        dst[i + c] = (s * as + dst[i + c] * ad * (1 - as)) / ao;
      }
      dst[i + 3] = ao * 255;
    }
  }

  // ---- Where a layer sits on the body --------------------------------------------------------------------

  // The strip that goes once around a body part: front, left, back, right. s runs along it, d down from the top.
  // A picture, text or stroke placed on this strip crosses from the front onto the side without a seam.
  const WRAP = {};
  for (const part of Object.keys(BOXES)) {
    const [x0, x1, , , z0, z1] = BOXES[part], w = x1 - x0, d = z1 - z0;
    const start = { front: 0, left: w, back: w + d, right: 2 * w + d };
    WRAP[part] = { w, d, C: 2 * (w + d), h: 128, faces: ["front", "left", "back", "right"].map(face => ({ face, rect: RECTS[part][face], s0: start[face] })) };
  }

  // The body's left/right symmetry: the other arm or leg, and the other side face.
  const SWAP = { torso: "torso", rarm: "larm", larm: "rarm", rleg: "lleg", lleg: "rleg" };
  const SWAP_FACE = { left: "right", right: "left" };
  const mirrorRegion = r => { const [part, face] = r.split("."); return face ? `${SWAP[part]}.${SWAP_FACE[face] || face}` : SWAP[part]; };

  // The same layer on the other side: swapped part, x mirrored, the picture flipped, the turn reversed.
  function mirrorLayer(layer) {
    const [part, face] = (layer.anchor || "sheet").split(".");
    return { ...layer, anchor: `${SWAP[part]}.${SWAP_FACE[face] || face}`, x: 1 - (layer.x ?? 0.5), rot: -(layer.rot || 0), mirror: !layer.mirror };
  }
  const variants = layer => (layer.sym && (layer.anchor || "sheet") !== "sheet" ? [layer, mirrorLayer(layer)] : [layer]);

  // The area an anchor covers, in layer units: its rectangle on the sheet, or for a wrap the front width by the part height.
  function areaOf(anchor) {
    const [part, face] = (anchor || "sheet").split(".");
    if (!face) return { rect: [0, 0, W, H], rw: W, rh: H, wrap: null };
    if (face === "wrap") return { rect: null, rw: WRAP[part].w, rh: WRAP[part].h, wrap: WRAP[part] };
    const rect = RECTS[part][face];
    return { rect, rw: rect[2], rh: rect[3], wrap: null };
  }

  // ---- Resampling a picture ------------------------------------------------------------------------------

  // Halve a picture with a 2x2 average (premultiplied), so a big logo shrinks without jagged edges.
  function halve({ width, height, data }) {
    const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1), out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const o = (Math.min(height - 1, y * 2 + j) * width + Math.min(width - 1, x * 2 + i)) * 4, al = data[o + 3];
        r += data[o] * al; g += data[o + 1] * al; b += data[o + 2] * al; a += al;
      }
      const o = (y * w + x) * 4;
      if (a) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = a / 4; }
    }
    return { width: w, height: h, data: out };
  }
  const mips = new WeakMap();
  function mip(image, level) {
    const chain = mips.get(image) || (mips.set(image, [image]), mips.get(image));
    while (chain.length <= level && chain[chain.length - 1].width > 1 && chain[chain.length - 1].height > 1) chain.push(halve(chain[chain.length - 1]));
    return chain[Math.min(level, chain.length - 1)];
  }

  // Bilinear sample at texel position (u, v), outside the picture is clear. Writes straight RGBA into out.
  function sample({ width, height, data }, u, v, out, o) {
    const x0 = Math.floor(u - 0.5), y0 = Math.floor(v - 0.5), fx = u - 0.5 - x0, fy = v - 0.5 - y0;
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const x = x0 + i, y = y0 + j;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const t = (i ? fx : 1 - fx) * (j ? fy : 1 - fy), p = (y * width + x) * 4, al = data[p + 3] * t;
      r += data[p] * al; g += data[p + 1] * al; b += data[p + 2] * al; a += al;
    }
    if (!a) return;
    out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = a;
  }

  /**
   * Paint a bitmap into a fresh RGBA buffer for `geom`. `k` is sheet pixels per bitmap pixel. The layer sits on
   * `anchor`: "sheet", a face such as "torso.front", or a strip such as "torso.wrap". x, y are the bitmap's centre
   * as fractions of that area (a strip: of the front width and the part height); rot is in degrees; mirror flips it
   * left to right. Anything outside the area is cut off. A strip is periodic: the right edge meets the front again.
   */
  function paintBitmap(layer, image, k, geom) {
    const out = new Uint8ClampedArray(geom.width * geom.height * 4);
    const { rect, rw, rh, wrap } = areaOf(layer.anchor);
    const cx = (rect ? rect[0] : 0) + (layer.x ?? 0.5) * rw, cy = (rect ? rect[1] : 0) + (layer.y ?? 0.5) * rh;
    const rot = ((layer.rot || 0) * Math.PI) / 180, cos = Math.cos(rot), sin = Math.sin(rot);
    const level = Math.max(0, Math.floor(Math.log2(1 / (k * geom.scale))));
    const src = level ? mip(image, level) : image, shrink = src.width / image.width;
    const regions = wrap ? wrap.faces.map(f => ({ rect: f.rect, ax: f.s0 - f.rect[0] })) : [{ rect, ax: 0 }];
    for (const region of regions) {
      const [rx, ry, w, h] = region.rect;
      const pxa = Math.max(0, Math.floor((rx - geom.ox) * geom.scale)), pxb = Math.min(geom.width, Math.ceil((rx + w - geom.ox) * geom.scale));
      const pya = Math.max(0, Math.floor((ry - geom.oy) * geom.scale)), pyb = Math.min(geom.height, Math.ceil((ry + h - geom.oy) * geom.scale));
      for (let py = pya; py < pyb; py++) for (let px = pxa; px < pxb; px++) {
        const sx = geom.ox + (px + 0.5) / geom.scale, sy = geom.oy + (py + 0.5) / geom.scale;
        if (sx < rx || sy < ry || sx >= rx + w || sy >= ry + h) continue;
        let dx, dy;
        if (wrap) {
          dx = sx + region.ax - cx;
          dx -= wrap.C * Math.round(dx / wrap.C);
          dy = sy - ry - cy;
        } else { dx = sx - cx; dy = sy - cy; }
        let u = (dx * cos + dy * sin) / k + image.width / 2;
        const v = (-dx * sin + dy * cos) / k + image.height / 2;
        if (layer.mirror) u = image.width - u;
        sample(src, u * shrink, v * shrink, out, (py * geom.width + px) * 4);
      }
    }
    return out;
  }

  // Sheet pixels per picture pixel for an image layer: `scale` is its longer side as a fraction of the area's width.
  const imageK = (layer, image) => ((layer.scale ?? 1) * areaOf(layer.anchor).rw) / Math.max(image.width, image.height);
  const paintImage = (layer, image, geom) => paintBitmap(layer, image, imageK(layer, image), geom);

  // ---- Text: a built-in 5x7 pixel font, so a text layer needs no canvas ----------------------------------

  // Seven rows per glyph, five bits a row, in hex. Own drawing. Lower case draws as capitals; anything else as "?".
  const GLYPH_ROWS = {
    A: "0E,11,11,1F,11,11,11", B: "1E,11,11,1E,11,11,1E", C: "0E,11,10,10,10,11,0E", D: "1E,11,11,11,11,11,1E",
    E: "1F,10,10,1E,10,10,1F", F: "1F,10,10,1E,10,10,10", G: "0E,11,10,17,11,11,0F", H: "11,11,11,1F,11,11,11",
    I: "0E,04,04,04,04,04,0E", J: "07,02,02,02,02,12,0C", K: "11,12,14,18,14,12,11", L: "10,10,10,10,10,10,1F",
    M: "11,1B,15,15,11,11,11", N: "11,11,19,15,13,11,11", O: "0E,11,11,11,11,11,0E", P: "1E,11,11,1E,10,10,10",
    Q: "0E,11,11,11,15,12,0D", R: "1E,11,11,1E,14,12,11", S: "0F,10,10,0E,01,01,1E", T: "1F,04,04,04,04,04,04",
    U: "11,11,11,11,11,11,0E", V: "11,11,11,11,11,0A,04", W: "11,11,11,15,15,15,0A", X: "11,11,0A,04,0A,11,11",
    Y: "11,11,0A,04,04,04,04", Z: "1F,01,02,04,08,10,1F",
    0: "0E,11,13,15,19,11,0E", 1: "04,0C,04,04,04,04,0E", 2: "0E,11,01,02,04,08,1F", 3: "1F,02,04,02,01,11,0E",
    4: "02,06,0A,12,1F,02,02", 5: "1F,10,1E,01,01,11,0E", 6: "06,08,10,1E,11,11,0E", 7: "1F,01,02,04,08,08,08",
    8: "0E,11,11,0E,11,11,0E", 9: "0E,11,11,0F,01,02,0C",
    " ": "00,00,00,00,00,00,00", "!": "04,04,04,04,04,00,04", "?": "0E,11,01,02,04,00,04", ".": "00,00,00,00,00,0C,0C",
    ",": "00,00,00,00,0C,04,08", ":": "00,0C,0C,00,0C,0C,00", "-": "00,00,00,1F,00,00,00", "+": "00,04,04,1F,04,04,00",
    "/": "01,01,02,04,08,10,10", "'": "04,04,08,00,00,00,00", "&": "0C,12,14,08,15,12,0D", "@": "0E,11,17,15,17,10,0E",
    "#": "0A,0A,1F,0A,1F,0A,0A", "%": "18,19,02,04,08,13,03", "(": "02,04,08,08,08,04,02", ")": "08,04,02,02,02,04,08",
    "*": "00,15,0E,1F,0E,15,00", "=": "00,00,1F,00,1F,00,00", _: "00,00,00,00,00,00,1F", "<": "02,04,08,10,08,04,02",
    ">": "08,04,02,01,02,04,08", $: "04,0F,14,0E,05,1E,04",
  };
  const GLYPHS = {};
  for (const [key, rows] of Object.entries(GLYPH_ROWS)) GLYPHS[key] = rows.split(",").map(h => parseInt(h, 16));
  const FONT_STYLES = { pixel: { sx: 1, ex: 0, ey: 0 }, bold: { sx: 1, ex: 0.4, ey: 0.12 }, wide: { sx: 1.6, ex: 0, ey: 0 } };

  const rgbOf = hex => RCG.fabric.rgb(/^#[0-9a-f]{6}$/i.test(hex) ? hex : "#000000");
  const glyphOf = ch => GLYPHS[ch] || GLYPHS[String(ch).toUpperCase()] || GLYPHS["?"];

  // Stamp a disc of `radius` pixels at every set pixel of a mask; returns a new mask.
  function dilate(mask, w, h, radius) {
    const out = new Uint8Array(mask.length), r = Math.ceil(radius);
    const reach = [];
    for (let dy = -r; dy <= r; dy++) reach.push([dy, Math.floor(Math.sqrt(Math.max(0, radius * radius - dy * dy)))]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      for (const [dy, hx] of reach) {
        const yy = y + dy;
        if (yy >= 0 && yy < h) out.fill(255, yy * w + Math.max(0, x - hx), yy * w + Math.min(w, x + hx + 1));
      }
    }
    return out;
  }

  const bitmaps = new Map();
  /** The text of a text layer as straight RGBA { width, height, data, k }: k is sheet pixels per bitmap pixel. */
  function textBitmap(layer) {
    const size = Math.min(128, Math.max(4, +layer.size || 14)), outline = Math.max(0, +layer.outline || 0), shadow = Math.max(0, +layer.shadow || 0);
    const font = layer.font in FONT_STYLES ? layer.font : "pixel";
    const key = JSON.stringify([layer.text, font, size, layer.color, outline, layer.outlineColor, shadow, layer.shadowColor]);
    let hit = bitmaps.get(key);
    if (hit) return hit;
    const f = FONT_STYLES[font], Q = Math.min(8, Math.max(2, Math.round(size / 3.5))), k = size / (7 * Q);
    const chars = [...String(layer.text ?? "")].slice(0, 40);
    const ro = outline / k, so = Math.round(shadow / k), pad = Math.ceil(ro) + so + 2;
    const lead = Math.ceil(f.ex * Q), width = Math.max(1, Math.ceil((chars.length * 6 * f.sx - f.sx) * Q)) + 2 * (pad + lead), height = 7 * Q + 2 * pad;
    const mask = new Uint8Array(width * height);
    chars.forEach((ch, i) => {
      const g = glyphOf(ch);
      for (let gy = 0; gy < 7; gy++) {
        const bits = g[gy];
        for (let gx = 0; gx < 5; gx++) {
          if (!(bits & (16 >> gx))) continue;
          const x0 = Math.round(pad + lead + ((i * 6 + gx) * f.sx - f.ex) * Q), x1 = Math.round(pad + lead + ((i * 6 + gx + 1) * f.sx + f.ex) * Q);
          const y0 = Math.round(pad + (gy - f.ey) * Q), y1 = Math.round(pad + (gy + 1 + f.ey) * Q);
          for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) mask.fill(255, y * width + Math.max(0, x0), y * width + Math.min(width, x1));
        }
      }
    });
    const edge = ro > 0 ? dilate(mask, width, height, ro) : mask;
    const data = new Uint8ClampedArray(width * height * 4);
    const put = (m, color, alpha, dx = 0, dy = 0) => {
      const c = rgbOf(color);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        if (!m[y * width + x]) continue;
        const tx = x + dx, ty = y + dy;
        if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
        const o = (ty * width + tx) * 4;
        data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = alpha;
      }
    };
    if (shadow > 0) put(edge, layer.shadowColor, 170, so, so);
    if (ro > 0) put(edge, layer.outlineColor, 255);
    put(mask, layer.color, 255);
    hit = { width, height, data, k };
    if (bitmaps.size > 60) bitmaps.delete(bitmaps.keys().next().value);
    bitmaps.set(key, hit);
    return hit;
  }

  // ---- Paint: vector strokes drawn on the around-the-body strip of a part ---------------------------------

  // The strokes of a paint layer, each followed by its mirror image when the layer is mirrored.
  function strokeList(layer) {
    const out = [];
    for (const st of layer.strokes || []) {
      if (!WRAP[st.part]) continue;
      out.push(st);
      if (layer.sym) out.push({ ...st, part: SWAP[st.part], pts: st.pts.map(([s, d]) => [WRAP[st.part].w - s, d]) });
    }
    return out;
  }

  const segDist = (x, y, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  };

  // One brush, line or eraser stroke into the strip buffer `buf` (bw x bh, S pixels per template pixel).
  function drawStroke(buf, cov, bw, bh, st, S) {
    const pts = st.pts.map(([s, d]) => [s * S, d * S]), r = Math.max(0.5, (st.size || 4) / 2) * S, period = bw;
    const col = st.tool === "eraser" ? null : rgbOf(st.color);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const ya = Math.max(0, Math.floor(minY - r - 1)), yb = Math.min(bh, Math.ceil(maxY + r + 1));
    let lo = bw, hi = 0;
    for (const shift of [-period, 0, period]) {
      const xa = Math.max(0, Math.floor(minX + shift - r - 1)), xb = Math.min(bw, Math.ceil(maxX + shift + r + 1));
      if (xa >= xb) continue;
      lo = Math.min(lo, xa); hi = Math.max(hi, xb);
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[Math.min(i + 1, pts.length - 1)];
        const sa = Math.max(xa, Math.floor(Math.min(ax, bx) + shift - r - 1)), sb = Math.min(xb, Math.ceil(Math.max(ax, bx) + shift + r + 1));
        const ta = Math.max(ya, Math.floor(Math.min(ay, by) - r - 1)), tb = Math.min(yb, Math.ceil(Math.max(ay, by) + r + 1));
        for (let y = ta; y < tb; y++) for (let x = sa; x < sb; x++) {
          const c = Math.min(1, Math.max(0, r - segDist(x + 0.5, y + 0.5, ax + shift, ay, bx + shift, by) + 0.5));
          if (c > cov[y * bw + x]) cov[y * bw + x] = c;
        }
      }
    }
    for (let y = ya; y < yb; y++) for (let x = lo; x < hi; x++) {
      const c = cov[y * bw + x];
      if (!c) continue;
      cov[y * bw + x] = 0;
      const o = (y * bw + x) * 4;
      if (!col) { buf[o + 3] *= 1 - c; continue; }
      const ad = buf[o + 3] / 255, ao = c + ad * (1 - c);
      for (let j = 0; j < 3; j++) buf[o + j] = (col[j] * c + buf[o + j] * ad * (1 - c)) / ao;
      buf[o + 3] = ao * 255;
    }
  }

  // Bucket fill: every pixel joined to the seed whose colour is close to the seed's, wrapping around the strip.
  function floodFill(buf, bw, bh, st, S) {
    const [s, d] = st.pts[0], sx = ((Math.floor(s * S) % bw) + bw) % bw, sy = Math.floor(d * S);
    if (sy < 0 || sy >= bh) return;
    const tol = st.tol ?? 96, col = rgbOf(st.color), pm = (o, j) => (j === 3 ? buf[o + 3] : (buf[o + j] * buf[o + 3]) / 255);
    const seed = [0, 1, 2, 3].map(j => pm((sy * bw + sx) * 4, j)), seen = new Uint8Array(bw * bh), stack = [sy * bw + sx];
    seen[stack[0]] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % bw, y = (i - x) / bw, o = i * 4;
      buf[o] = col[0]; buf[o + 1] = col[1]; buf[o + 2] = col[2]; buf[o + 3] = 255;
      for (const [nx, ny] of [[(x + 1) % bw, y], [(x + bw - 1) % bw, y], [x, y + 1], [x, y - 1]]) {
        if (ny < 0 || ny >= bh || seen[ny * bw + nx]) continue;
        seen[ny * bw + nx] = 1;
        const no = (ny * bw + nx) * 4;
        if ([0, 1, 2, 3].every(j => Math.abs(pm(no, j) - seed[j]) <= tol)) stack.push(ny * bw + nx);
      }
    }
  }

  /** Paint a paint layer into a fresh RGBA buffer for `geom`. */
  function paintStrokes(layer, geom) {
    const out = new Uint8ClampedArray(geom.width * geom.height * 4), byPart = new Map();
    for (const st of strokeList(layer)) (byPart.get(st.part) || byPart.set(st.part, []).get(st.part)).push(st);
    const S = geom.scale;
    for (const [part, strokes] of byPart) {
      const wrap = WRAP[part], bw = Math.round(wrap.C * S), bh = Math.round(wrap.h * S);
      const buf = new Uint8ClampedArray(bw * bh * 4), cov = new Float32Array(bw * bh);
      for (const st of strokes) {
        if (st.tool === "fill") floodFill(buf, bw, bh, st, S);
        else if (st.pts?.length) drawStroke(buf, cov, bw, bh, st, S);
      }
      for (const f of wrap.faces) {
        const [rx, ry, w, h] = f.rect;
        const pxa = Math.max(0, Math.floor((rx - geom.ox) * S)), pxb = Math.min(geom.width, Math.ceil((rx + w - geom.ox) * S));
        const pya = Math.max(0, Math.floor((ry - geom.oy) * S)), pyb = Math.min(geom.height, Math.ceil((ry + h - geom.oy) * S));
        for (let py = pya; py < pyb; py++) for (let px = pxa; px < pxb; px++) {
          const sx = geom.ox + (px + 0.5) / S, sy = geom.oy + (py + 0.5) / S;
          if (sx < rx || sy < ry || sx >= rx + w || sy >= ry + h) continue;
          const bx = Math.min(bw - 1, Math.floor((f.s0 + sx - rx) * S)), by = Math.min(bh - 1, Math.floor((sy - ry) * S));
          const o = (by * bw + bx) * 4, p = (py * geom.width + px) * 4;
          out[p] = buf[o]; out[p + 1] = buf[o + 1]; out[p + 2] = buf[o + 2]; out[p + 3] = buf[o + 3];
        }
      }
    }
    return out;
  }

  // ---- Region fills ----------------------------------------------------------------------------------------

  // A colour or pattern over chosen regions ("torso", "rarm", "torso.front" ...), optionally only a band of rows.
  function paintFill(layer, garment, geom, shading) {
    const regions = new Set(layer.regions || []);
    if (layer.sym) for (const r of [...regions]) regions.add(mirrorRegion(r));
    const kit = RCG.makeKit({ color: layer.color, color2: layer.color2 || layer.color, pattern: layer.pattern || "Solid" }, shading);
    const [b0, b1] = layer.band || [0, 1], parts = [...regions].map(r => r.split(".")[0]);
    return paint(new Uint8ClampedArray(geom.width * geom.height * 4), garment,
      p => ((regions.has(p.part) || regions.has(`${p.part}.${p.face}`)) && p.d >= b0 * 128 && p.d < b1 * 128 ? kit.main(p) : null), { parts });
  }

  // How big a layer is on the sheet, before it is turned: { w, h } in sheet pixels. Null when it has no size.
  function sizeOf(layer, images) {
    if (layer.kind === "image") {
      const image = images?.[/^img:(.+)$/.exec(layer.src || "")?.[1]];
      if (!image) return null;
      const k = imageK(layer, image);
      return { w: image.width * k, h: image.height * k };
    }
    if (layer.kind === "text") { const b = textBitmap(layer); return { w: b.width * b.k, h: b.height * b.k }; }
    return null;
  }

  // ---- The composer --------------------------------------------------------------------------------------

  const imageIds = new WeakMap();
  let nextImageId = 1;
  const imageId = image => imageIds.get(image) || (imageIds.set(image, nextImageId), nextImageId++);

  // A colour coded picture: the picture recoloured (js/recolour.js), then with its code sheet applied (js/codes.js). Kept by picture and sheet, so a
  // layer repaints without mapping every pixel again, and the same result keeps the same identity (and mips).
  const mapped = new Map();
  // `base` fills the inside of the template faces under a sheet-anchored 585x559 picture (codes.applyBase).
  function codedImage(layer, image, project, sheetName, images) {
    // Stage 1, part tools (js/parttools.js): limbs, shift, trim on a whole-sheet picture. Later stages see the result.
    const PT = RCG.parttools;
    if (PT && PT.active(layer) && (layer.anchor || "sheet") === "sheet" && (sheetName === "shirt" || sheetName === "pants") && PT.fits(image)) {
      const sig = PT.signature(layer), id = `${imageId(image)}${sig}|${sheetName}`;
      let moved = mapped.get(id);
      if (!moved) {
        moved = PT.apply(image, layer);
        if (mapped.size >= 24) mapped.delete(mapped.keys().next().value);
        mapped.set(id, moved);
      }
      const rest = codedStages(layer, moved, project, sheetName, images);
      return { image: rest.image, sig: sig + rest.sig };
    }
    return codedStages(layer, image, project, sheetName, images);
  }
  function codedStages(layer, image, project, sheetName, images) {
    const sheet = layer.codes && project.codeSheets?.[layer.codes];
    const base = RCG.codes && typeof layer.base === "string" && /^#[0-9a-f]{6}$/i.test(layer.base) && (layer.anchor || "sheet") === "sheet"
      && (sheetName === "shirt" || sheetName === "pants") && RCG.codes.baseFits(image) ? layer.base.toLowerCase() : "";
    const kf = RCG.keyFills && RCG.keyFills.prepare(layer, images, sheet?.tolerance, imageId);
    const rec = RCG.recolour && Array.isArray(layer.recolour) && layer.recolour.length ? layer.recolour : null;
    // A whole-sheet picture's tint counts only the template faces, so a maker's background outside them does not change it.
    const faces = rec && RCG.codes && (layer.anchor || "sheet") === "sheet" && (sheetName === "shirt" || sheetName === "pants") && RCG.codes.baseFits(image)
      ? RCG.codes.faceMask(sheetName) : null;
    if ((!sheet || !RCG.codes) && !base && !kf && !rec) return { image, sig: "" };
    const texKey = base && typeof layer.texture === "string" ? /^img:(.+)$/.exec(layer.texture)?.[1] : "", texImage = texKey && images?.[texKey];
    const texture = texImage && RCG.codes.TEXTURE_BLENDS ? { image: texImage, blend: RCG.codes.TEXTURE_BLENDS.includes(layer.textureBlend) ? layer.textureBlend : "multiply",
      opacity: typeof layer.textureOpacity === "number" && layer.textureOpacity >= 0 && layer.textureOpacity <= 1 ? layer.textureOpacity : 1 } : null;
    const sig = (sheet && RCG.codes ? RCG.codes.signature(sheet) : "") + (rec ? `|recolour ${RCG.recolour.signature(rec)}${faces ? " faces" : ""}` : "") + (base ? `|base ${base} ${sheetName}` : "")
      + (texture ? `|texture ${imageId(texture.image)} ${texture.blend} ${texture.opacity}` : "") + (kf ? kf.sig : ""), id = `${imageId(image)}|${sig}`;
    let hit = mapped.get(id);
    if (!hit) {
      const hidden = base ? new Uint8Array(image.width * image.height) : null;
      // Stage 2, recolour: code colours and key-fill colours stay as they are, so the later stages still find them.
      const codeHit = rec && sheet && RCG.codes ? RCG.codes.matcher(sheet) : null, keyHit = rec && kf ? RCG.keyFills.matcher(kf) : null;
      const keepColour = codeHit && keyHit ? (r, g, b) => codeHit(r, g, b) || keyHit(r, g, b) : codeHit || keyHit;
      const recoloured = rec ? RCG.recolour.apply(image, rec, keepColour, faces) : image;
      // Stage 3, key fills: before the code sheet, and they win over it.
      const filled = kf ? RCG.keyFills.apply(recoloured, kf) : null;
      hit = sheet && RCG.codes ? RCG.codes.apply(filled ? filled.image : recoloured, sheet, hidden) : filled ? filled.image : recoloured;
      if (filled) RCG.keyFills.keep(hit, filled.image, filled.fixed, hidden);
      if (hidden && image.cleared) for (let p = 0; p < hidden.length; p++) if (image.cleared[p]) hidden[p] = 1;   // part tools cleared these: they stay clear under the base
      if (base) hit = RCG.codes.applyBase(hit, base, RCG.codes.faceMask(sheetName), hidden, texture);
      if (mapped.size >= 24) mapped.delete(mapped.keys().next().value);
      mapped.set(id, hit);
    }
    return { image: hit, sig };
  }

  function create() {
    const cache = new Map();   // "sheet/layer id" -> { key, data }: a layer's painted result, kept until it changes

    // One layer on its own, painted for `geom`; null when it paints nothing (or isn't drawn yet).
    // `under` is the sheet composed so far; detail and shade layers clip to the cloth in it.
    function paintLayer(layer, sheet, geom, project, images, hooks, used, under = null) {
      let key, make;
      if (layer.kind === "garment") {
        const item = O.byId.get(layer.item);
        if (!item || (!item.shade && !(item.draw && hooks?.draw))) return null;
        const values = { ...O.defaults(item), ...layer.params }, shading = project.shading !== false;
        key = JSON.stringify([layer.item, values, shading, geom.scale, item.draw ? !!hooks?.draw : 0]);
        make = () => {
          const kit = RCG.makeKit(values, shading);
          if (item.draw) return hooks.draw(item, kit, geom);
          return paint(new Uint8ClampedArray(geom.width * geom.height * 4), item.garment, p => item.shade(p, kit), { parts: item.parts });
        };
      } else if (layer.kind === "image" || layer.kind === "text") {
        const text = layer.kind === "text", source = text ? textBitmap(layer) : images?.[/^img:(.+)$/.exec(layer.src || "")?.[1]];
        if (!source) return null;
        const { image, sig } = text ? { image: source, sig: "" } : codedImage(layer, source, project, sheet, images);
        const { id, hidden, opacity, blend, name, locked, link, ...shape } = layer;
        key = JSON.stringify([shape, text ? 0 : imageId(image), geom.scale, sig]);
        make = () => {
          const parts = variants(layer).map(v => paintBitmap(v, image, text ? image.k : imageK(v, image), geom));
          for (let i = 1; i < parts.length; i++) over(parts[0], parts[i]);
          return parts[0];
        };
      } else if (layer.kind === "fill") {
        if (sheet === "tshirt" || !layer.regions?.length || !layer.color) return null;
        const { id, hidden, opacity, blend, name, locked, ...shape } = layer, shading = project.shading !== false;
        key = JSON.stringify([shape, shading, geom.scale]);
        make = () => paintFill(layer, sheet, geom, shading);
      } else if (layer.kind === "paint") {
        if (!layer.strokes?.length) return null;
        const { id, hidden, opacity, blend, name, locked, ...shape } = layer;
        key = JSON.stringify([shape, geom.scale]);
        make = () => paintStrokes(layer, geom);
      } else if (layer.kind === "detail" || layer.kind === "shade") {
        if (!RCG.details || sheet === "tshirt") return null;
        key = RCG.details.key(layer, sheet, project, under) + geom.scale;
        make = () => RCG.details.draw(layer, sheet, geom, project, under);
      } else return null;
      const slot = `${sheet}/${layer.id}`;
      used.add(slot);
      let hit = cache.get(slot);
      if (hit?.key !== key) cache.set(slot, hit = { key, data: make() });
      // `clip`: a picture, text or paint layer shows only over the cloth composed below it (its alpha times theirs),
      // so a wear or dirt overlay stays off bare skin. The cached pixels stay unclipped.
      if (layer.clip === true && under && hit.data && (layer.kind === "image" || layer.kind === "text" || layer.kind === "paint")) {
        const out = new Uint8ClampedArray(hit.data);
        for (let i = 3; i < out.length; i += 4) if (out[i]) out[i] = (out[i] * under[i]) / 255;
        return out;
      }
      return hit.data;
    }

    function stack(layers, sheet, geom, project, images, hooks, used, keep = () => true) {
      const out = new Uint8ClampedArray(geom.width * geom.height * 4);
      for (const layer of layers) {
        if (layer.hidden || !keep(layer)) continue;
        const data = paintLayer(layer, sheet, geom, project, images, hooks, used, out);
        if (data) over(out, data, layer.opacity ?? 1, layer.blend);
      }
      return out;
    }

    // A classic T-shirt is one square picture of the chest: the front graphics and logos, without the fabric.
    const isArt = layer => (layer.kind === "garment" ? !!O.byId.get(layer.item)?.draw
      : (layer.kind === "image" || layer.kind === "text") ? (layer.anchor || "sheet") !== "sheet" : layer.kind === "paint");

    function render(project, images = {}, hooks = null) {
      const used = new Set(), sheets = project.sheets;
      const shirt = stack(sheets.shirt, "shirt", SHEET, project, images, hooks, used);
      const pants = stack(sheets.pants, "pants", SHEET, project, images, hooks, used);
      const [x, y] = RECTS.torso.front;
      if (RCG.background?.isOwn(project)) { RCG.background.apply(shirt, "shirt", project, images); RCG.background.apply(pants, "pants", project, images); }   // js/background.js
      const tshirt = stack(sheets.shirt, "tshirt", { width: TSHIRT, height: TSHIRT, scale: 4, ox: x, oy: y }, project, images, hooks, used, isArt);
      for (const slot of cache.keys()) if (!used.has(slot)) cache.delete(slot);
      return { shirt, pants, tshirt };
    }
    // One layer's own pixels on the sheet (for picking what is under the pointer); null when it paints nothing.
    function layerPixels(layer, sheet, project, images, hooks) {
      return paintLayer(layer, sheet, SHEET, project, images, hooks, new Set());
    }
    return { render, layerPixels, cacheSize: () => cache.size };
  }

  const shared = create();
  const render = (...args) => shared.render(...args);
  const isBlank = data => { for (let i = 3; i < data.length; i += 4) if (data[i]) return false; return true; };

  RCG.compose = { W, H, TSHIRT, WRAP, SWAP, create, render, over, paintImage, paintBitmap, isBlank, mirrorLayer, mirrorRegion, areaOf, sizeOf, textBitmap, strokeList };
})(globalThis.RCG || (globalThis.RCG = {}));
