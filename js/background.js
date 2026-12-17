// Our own background outside the template's squares, with a credit for every picture used. No DOM here.
//
// Roblox only uses the face rectangles of a shirt or pants template; the rest of the 585x559 picture is ignored when
// the clothing is worn, but anyone who opens the file sees it. With `project.background = { mode: "own" }` every pixel
// outside the faces becomes the background colour, and the credits of the pictures used on that sheet are written
// there with the pixel font (js/font.js). Without it (or with mode "makers") nothing here runs.
//
//   RCG.background.apply(data, "shirt", project)    // paint the background and credits into 585x559 RGBA
//   RCG.background.layout(project, "shirt")         // { lines, total, shown, dropped }: where the text goes
// With `background.image` ("img:<key>") the picture is cover-fitted to the sheet, cut at `focus` [fx, fy] and pixelated into
// `pixel` x `pixel` blocks (default 8), each the integer average of the source pixels that fall in it (the picture laid
// over the background colour first). Text colour then follows the picture under each text rectangle, with a 1-pixel outline.
//   RCG.background.sheetKeys(project, "shirt")      // [{ layer, key }]: pictures used, bottom layer first
(function (RCG) {
  "use strict";
  const { W, H } = RCG.template;

  const DEFAULT_COLOR = "#2f3237", MODES = ["makers", "own"], MAX_TITLE = 40, MAX_CREDIT = 80;
  const MARGIN = 2, MIN_W = 24, MIN_H = 9, MAX_RECTS = 10, PAD = 2;   // free-rectangle limits and the gap kept from faces
  const DEFAULT_PIXEL = 8, DEFAULT_FOCUS = [0.5, 0.5];
  const textKey = value => (typeof value === "string" && /^img:(.+)$/.exec(value)?.[1]) || "";
  const clean = text => String(text ?? "").replace(/\s+/g, " ").trim();

  const isOwn = project => project?.background?.mode === "own";
  const colourOf = project => (/^#[0-9a-f]{6}$/i.test(project?.background?.color) ? project.background.color : DEFAULT_COLOR).toLowerCase();

  /** The picture keys a layer uses, in order: its picture, its texture, then its key fills' textures. */
  function keysOf(layer) {
    if (layer?.kind !== "image") return [];
    const keys = [textKey(layer.src), textKey(layer.texture), ...(Array.isArray(layer.keyFills) ? layer.keyFills.map(f => textKey(f?.texture)) : [])];
    return keys.filter((k, i) => k && keys.indexOf(k) === i);
  }

  /** Pictures used by the visible layers of a sheet, bottom layer first: [{ layer, key }]. */
  function sheetKeys(project, sheet) {
    const out = [];
    for (const layer of project.sheets?.[sheet] || []) {
      if (layer.hidden) continue;
      for (const key of keysOf(layer)) out.push({ layer, key });
    }
    return out;
  }

  /** The credit lines of a sheet: the text of each used picture's credit, without repeats (by text). */
  function creditLines(project, sheet) {
    const seen = new Set(), out = [];
    for (const { key } of sheetKeys(project, sheet)) {
      const text = clean(project.credits?.[key]);
      if (text && !seen.has(text)) { seen.add(text); out.push(text); }
    }
    return out;
  }

  // ---- Free rectangles -----------------------------------------------------------------------------------

  // The largest all-clear rectangle of a blocked grid (a histogram per row).
  function largest(blocked) {
    const heights = new Int32Array(W + 1);
    let best = null;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) heights[x] = blocked[y * W + x] ? 0 : heights[x] + 1;
      heights[W] = 0;
      const stack = [];
      for (let x = 0; x <= W; x++) {
        let start = x;
        while (stack.length && stack[stack.length - 1][1] >= heights[x]) {
          const [sx, h] = stack.pop();
          if (h && (!best || h * (x - sx) > best.w * best.h)) best = { x: sx, y: y - h + 1, w: x - sx, h };
          start = sx;
        }
        stack.push([start, heights[x]]);
      }
    }
    return best;
  }

  const rectCache = {};
  /** Empty rectangles outside the faces of a sheet, largest first: { x, y, w, h }. Kept MARGIN pixels from the faces and the edge. */
  function freeRects(sheet) {
    if (rectCache[sheet]) return rectCache[sheet];
    const face = RCG.codes.faceMask(sheet), blocked = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x < PAD || y < PAD || x >= W - PAD || y >= H - PAD) { blocked[y * W + x] = 1; continue; }
      if (!face[y * W + x]) continue;
      for (let j = Math.max(0, y - MARGIN); j <= Math.min(H - 1, y + MARGIN); j++) blocked.fill(1, j * W + Math.max(0, x - MARGIN), j * W + Math.min(W, x + MARGIN + 1));
    }
    const rects = [];
    while (rects.length < MAX_RECTS) {
      const r = largest(blocked);
      if (!r || r.w < MIN_W || r.h < MIN_H) break;
      rects.push(r);
      for (let j = r.y; j < r.y + r.h; j++) blocked.fill(1, j * W + r.x, j * W + r.x + r.w);
    }
    return rectCache[sheet] = rects;
  }

  // ---- Laying the text out -------------------------------------------------------------------------------

  // Break text into lines of at most `max` characters, at spaces when it can; a longer word is cut.
  function wrap(text, max) {
    const lines = [];
    let line = "";
    for (let word of text.split(" ")) {
      while (word.length > max) {
        if (line) { lines.push(line); line = ""; }
        lines.push(word.slice(0, max));
        word = word.slice(max);
      }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= max) line += " " + word;
      else { lines.push(line); line = word; }
    }
    if (line) lines.push(line);
    return lines;
  }

  // Put items ({ text, scale }) into the rectangles in order. An item stays whole in one rectangle.
  function place(items, rects) {
    const lines = [];
    let ri = 0, cursor = rects.length ? rects[0].y : 0;
    for (const { text, scale } of items) {
      const pitch = (RCG.font.GLYPH_H + 2) * scale, tall = RCG.font.GLYPH_H * scale;
      for (;;) {
        if (ri >= rects.length) return { lines, fit: false };
        const r = rects[ri], max = Math.floor((r.w + scale) / ((RCG.font.GLYPH_W + 1) * scale));
        const rows = max >= 1 ? wrap(text, max) : [];
        if (rows.length && cursor + (rows.length - 1) * pitch + tall <= r.y + r.h) {
          rows.forEach((row, i) => lines.push({ text: row, x: r.x, y: cursor + i * pitch, scale, rect: ri }));
          cursor += rows.length * pitch;
          break;
        }
        ri++;
        cursor = ri < rects.length ? rects[ri].y : 0;
      }
    }
    return { lines, fit: true };
  }

  /**
   * Where the title, the CREDITS heading and the credit lines of a sheet go. When not everything fits, as many credits as fit
   * are kept and the last line says "+N MORE". Returns { lines: [{ text, x, y, scale }], total, shown, dropped }.
   */
  function layout(project, sheet) {
    const title = clean(project.background?.title), credits = creditLines(project, sheet), rects = freeRects(sheet);
    const bgKey = imageKey(project), bgCredit = bgKey ? clean(project.credits?.[bgKey]) : "";
    if (bgCredit) { const at = credits.indexOf(`BACKGROUND: ${bgCredit}`); if (at < 0) credits.unshift(`BACKGROUND: ${bgCredit}`); }
    const head = [];
    if (title) head.push({ text: title, scale: 2 });
    if (credits.length) head.push({ text: "CREDITS", scale: 1 });
    for (let k = credits.length; k >= 0; k--) {
      const items = [...head, ...credits.slice(0, k).map(text => ({ text, scale: 1 }))];
      if (k < credits.length) items.push({ text: `+${credits.length - k} MORE`, scale: 1 });
      const placed = place(items, rects);
      if (placed.fit) return { lines: placed.lines, total: credits.length, shown: k, dropped: credits.length - k };
    }
    return { lines: place(head, rects).lines, total: credits.length, shown: 0, dropped: credits.length };
  }

  // ---- Drawing -------------------------------------------------------------------------------------------

  /** The key of the background picture, or "". */
  const imageKey = project => textKey(project?.background?.image);
  const pixelOf = project => { const p = project?.background?.pixel; return Number.isInteger(p) && p >= 1 && p <= 32 ? p : DEFAULT_PIXEL; };
  const focusOf = project => {
    const f = project?.background?.focus;
    return Array.isArray(f) && f.length === 2 && f.every(v => typeof v === "number" && v >= 0 && v <= 1) ? f : DEFAULT_FOCUS;
  };

  // Paint the picture, cover-fitted and pixelated, into every pixel outside the faces.
  function paintPicture(data, face, image, project, rgb) {
    const p = pixelOf(project), [fx, fy] = focusOf(project), s = Math.max(W / image.width, H / image.height);
    const ox = (image.width * s - W) * fx, oy = (image.height * s - H) * fy, src = image.data;
    for (let by = 0; by < H; by += p) for (let bx = 0; bx < W; bx += p) {
      const bw = Math.min(p, W - bx), bh = Math.min(p, H - by);
      let any = false;
      for (let y = by; y < by + bh && !any; y++) for (let x = bx; x < bx + bw; x++) if (!face[y * W + x]) { any = true; break; }
      if (!any) continue;
      const x0 = Math.min(image.width - 1, Math.max(0, Math.floor((bx + ox) / s))), x1 = Math.min(image.width, Math.max(x0 + 1, Math.ceil((bx + bw + ox) / s)));
      const y0 = Math.min(image.height - 1, Math.max(0, Math.floor((by + oy) / s))), y1 = Math.min(image.height, Math.max(y0 + 1, Math.ceil((by + bh + oy) / s)));
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const o = (y * image.width + x) * 4, a = src[o + 3];
        r += Math.floor((src[o] * a + rgb[0] * (255 - a) + 127) / 255);
        g += Math.floor((src[o + 1] * a + rgb[1] * (255 - a) + 127) / 255);
        b += Math.floor((src[o + 2] * a + rgb[2] * (255 - a) + 127) / 255);
        n++;
      }
      const c = [r, g, b].map(v => Math.floor((v + n / 2) / n));
      for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) {
        const q = y * W + x;
        if (face[q]) continue;
        data[q * 4] = c[0]; data[q * 4 + 1] = c[1]; data[q * 4 + 2] = c[2]; data[q * 4 + 3] = 255;
      }
    }
  }

  // The mean colour of a rectangle of the finished sheet.
  function meanColour(data, r) {
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) { const o = (y * W + x) * 4; sr += data[o]; sg += data[o + 1]; sb += data[o + 2]; n++; }
    return n ? [sr / n, sg / n, sb / n] : [0, 0, 0];
  }

  const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const channel = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };

  /** Black or white, whichever contrasts more with the colour. */
  function textRgb(rgb) {
    const l = 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
    return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? [0, 0, 0] : [255, 255, 255];
  }

  /** Paint the background and the credits into a finished 585x559 sheet of "shirt" or "pants". No-op unless mode is "own". */
  function apply(data, sheet, project, images) {
    if (!isOwn(project) || (sheet !== "shirt" && sheet !== "pants")) return null;
    const face = RCG.codes.faceMask(sheet), rgb = rgbOf(colourOf(project));
    for (let p = 0; p < W * H; p++) if (!face[p]) { data[p * 4] = rgb[0]; data[p * 4 + 1] = rgb[1]; data[p * 4 + 2] = rgb[2]; data[p * 4 + 3] = 255; }
    const picture = images?.[imageKey(project)];
    if (picture?.width > 0 && picture?.height > 0) paintPicture(data, face, picture, project, rgb);
    const placed = layout(project, sheet), rects = freeRects(sheet), inks = new Map();
    for (const l of placed.lines) {
      if (!picture) { RCG.font.drawText(data, W, H, l.text, l.x, l.y, l.scale, textRgb(rgb), null); continue; }
      if (!inks.has(l.rect)) inks.set(l.rect, textRgb(meanColour(data, rects[l.rect])));
      const ink = inks.get(l.rect);
      RCG.font.drawText(data, W, H, l.text, l.x, l.y, l.scale, ink, ink[0] ? [0, 0, 0] : [255, 255, 255]);
    }
    return placed;
  }

  RCG.background = { DEFAULT_PIXEL, DEFAULT_FOCUS, imageKey, pixelOf, focusOf, DEFAULT_COLOR, MODES, MAX_TITLE, MAX_CREDIT, isOwn, colourOf, keysOf, sheetKeys, creditLines, freeRects, layout, apply, textRgb };
})(globalThis.RCG || (globalThis.RCG = {}));
