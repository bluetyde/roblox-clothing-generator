// Export checks: what to look at before the pictures go to Roblox. The core is DOM-free; `panel` is the one
// DOM helper.
//
//   const results = RCG.checks.run(project, sheets, images?);
//   // -> [{ level: "error" | "warn" | "info", code, message, sheet, layer? }]
//   RCG.checks.panel(container, results);
//
// `sheets` is { shirt, pants, tshirt }: RGBA arrays as compose.render makes them (or { width, height, data }).
// `images` is optional: the decoded pictures { key: { width, height } }. Without it a PNG's size is read from its
// data URL, and any other picture is taken as square.
(function (RCG) {
  "use strict";
  const { W, H, RECTS, PARTS } = RCG.template;
  const TSHIRT = 512;
  const SIZES = { shirt: [W, H], pants: [W, H], tshirt: [TSHIRT, TSHIRT] };

  // Template rows (0-127 down a face) that never show on the R15 body, from docs/WRAPPING.md. [from, to) in rows.
  const HIDDEN = {
    torso: { name: "torso", bands: [[94, 96]] },
    rarm: { name: "arm", bands: [[63, 64], [110, 112]] },
    larm: { name: "arm", bands: [[63, 64], [110, 112]] },
    rleg: { name: "leg", bands: [[0, 19], [61, 64], [108, 112]] },
    lleg: { name: "leg", bands: [[0, 19], [61, 64], [108, 112]] },
  };
  const SIDES = ["front", "back", "right", "left"];

  const add = (out, level, code, message, sheet, layer) => out.push(layer ? { level, code, message, sheet, layer } : { level, code, message, sheet });
  const label = n => n.toLocaleString("en-US");

  // ---- Pixel checks --------------------------------------------------------------------------------------

  function unpack(sheet, sheets) {
    const s = sheets?.[sheet];
    if (!s) return null;
    return s.data ? { data: s.data, length: s.data.length, width: s.width, height: s.height } : { data: s, length: s.length };
  }

  // 1 where the template has a face (shirt and pants), else 0.
  const masks = {};
  function maskOf(sheet) {
    if (masks[sheet]) return masks[sheet];
    const m = masks[sheet] = new Uint8Array(W * H);
    for (const part of PARTS[sheet])
      for (const [x, y, w, h] of Object.values(RECTS[part]))
        for (let j = y; j < y + h; j++) m.fill(1, j * W + x, j * W + x + w);
    return m;
  }

  function pixelChecks(sheet, pic, out, own = false) {
    const [w, h] = SIZES[sheet], data = pic.data, total = w * h;
    if (pic.length !== total * 4 || (pic.width && (pic.width !== w || pic.height !== h))) {
      add(out, "error", "size", `The ${sheet} picture is the wrong size. Roblox needs ${w} by ${h} pixels.`, sheet);
      return;
    }
    let drawn = 0, opaque = 0, semi = 0, clear = 0, outside = 0;
    const mask = sheet === "tshirt" ? null : maskOf(sheet);
    for (let i = 0, p = 0; p < total; i += 4, p++) {
      const a = data[i + 3];
      if (a) drawn++;
      if (a === 255) opaque++;
      const inFace = !mask || mask[p];
      if (inFace) { if (a === 0) clear++; else if (a < 255) semi++; }
      else if (a) outside++;
    }
    if (!drawn) {
      add(out, sheet === "tshirt" ? "info" : "warn", "empty",
        sheet === "tshirt" ? "The T-shirt picture is empty. That is fine if you do not plan to upload a T-shirt."
          : `Nothing is drawn on the ${sheet} picture. Roblox would show only bare skin.`, sheet);
      return;
    }
    if (sheet === "tshirt") {
      if (opaque === total) add(out, "info", "tshirt-covers-all", "The T-shirt picture covers all of its square. It hides the shirt under it. Leave clear space where the shirt should show.", sheet);
    } else if (clear) {
      add(out, "info", "skin-shows", `${label(clear)} pixels of the ${sheet} picture, on parts of the body that Roblox shows, are fully clear. Skin shows through there.`, sheet);
    }
    if (semi) add(out, "info", "semi-transparent", `${label(semi)} pixels of the ${sheet} picture are partly see-through. The skin or the shirt under them will show through, so they may look different in Roblox.`, sheet);
    if (outside && !own) add(out, "warn", "outside-template", `${label(outside)} pixels of the ${sheet} picture are drawn outside the template's squares. Roblox ignores them.`, sheet);
  }

  // ---- Where a picture or text layer lies on the sheet ---------------------------------------------------

  function pictureSize(layer, project, images) {
    if (layer.kind === "text") return [1, layer.aspect > 0 ? 1 / layer.aspect : 4];   // text: a wide box unless the layer says
    const key = /^img:(.+)$/.exec(layer.src || "")?.[1];
    const decoded = key && images?.[key];
    if (decoded?.width && decoded?.height) return [decoded.width, decoded.height];
    const url = key && project.images?.[key];
    if (typeof url === "string" && url.startsWith("data:image/png;base64,") && typeof atob === "function") {
      try {
        const b = atob(url.slice(22, 22 + 32));
        const dword = at => ((b.charCodeAt(at) << 24) | (b.charCodeAt(at + 1) << 16) | (b.charCodeAt(at + 2) << 8) | b.charCodeAt(at + 3)) >>> 0;
        const pw = dword(16), ph = dword(20);
        if (pw > 0 && ph > 0) return [pw, ph];
      } catch { /* fall through: take it as square */ }
    }
    return [1, 1];
  }

  // The box a layer covers, in sheet pixels: [x0, y0, x1, y1], cut to its anchor area. Same placement as compose.
  function boxOf(layer, project, images) {
    const anchor = layer.anchor || "sheet", [part, face] = anchor.split(".");
    const rect = anchor === "sheet" ? [0, 0, W, H] : RECTS[part]?.[face];
    if (!rect) return null;
    const [rx, ry, rw, rh] = rect, [iw, ih] = pictureSize(layer, project, images);
    const k = ((layer.scale ?? 1) * rw) / Math.max(iw, ih), dw = iw * k, dh = ih * k;
    const rot = ((layer.rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
    const hw = (dw * c + dh * s) / 2, hh = (dw * s + dh * c) / 2;
    const cx = rx + (layer.x ?? 0.5) * rw, cy = ry + (layer.y ?? 0.5) * rh;
    return [Math.max(rx, cx - hw), Math.max(ry, cy - hh), Math.min(rx + rw, cx + hw), Math.min(ry + rh, cy + hh), anchor];
  }

  // Rows a layer paints in a hidden band. With compose loaded, its own pixels for the layer are used, so
  // text, wrap anchors and mirrored copies count exactly as drawn; otherwise the layer's box (boxOf).
  let composer = null;
  function paintsIn(layer, sheet, project, images) {
    if (RCG.compose?.create) {
      composer = composer || RCG.compose.create();
      const px = composer.layerPixels(layer, sheet, project, images || {});
      return px ? (x0, y0, x1, y1) => {
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (px[(y * W + x) * 4 + 3]) return true;
        return false;
      } : null;
    }
    const box = boxOf(layer, project, images);
    if (!box || box[2] <= box[0] || box[3] <= box[1]) return null;
    return (x0, y0, x1, y1) => x0 < box[2] && x1 > box[0] && y0 < box[3] && y1 > box[1];
  }

  function cutRowChecks(project, images, out) {
    for (const sheet of ["shirt", "pants"]) for (const layer of project.sheets[sheet] || []) {
      if (layer.hidden || (layer.kind !== "image" && layer.kind !== "text")) continue;
      const paints = paintsIn(layer, sheet, project, images);
      if (!paints) continue;
      // Left and right limbs share a name ("arm", "leg"), so their bands are merged into one entry.
      const byName = new Map();
      for (const part of PARTS[sheet]) {
        const { name, bands } = HIDDEN[part];
        for (const [a, b] of bands) {
          if (!SIDES.some(face => { const [rx, ry, rw] = RECTS[part][face]; return paints(rx, ry + a, rx + rw, ry + b); })) continue;
          if (!byName.has(name)) byName.set(name, []);
          if (!byName.get(name).some(([x]) => x === a)) byName.get(name).push([a, b]);
        }
      }
      const hit = [...byName].map(([name, found]) =>
        `${name === "torso" ? "the torso" : `the ${name}s`} (rows ${found.sort((p, q) => p[0] - q[0]).map(([a, b]) => `${a}-${b}`).join(", ")})`);
      if (!hit.length) continue;
      const name = layer.kind === "text" ? "text layer" : "picture layer";
      // A picture on the whole sheet is usually a garment (an imported layer, a full template): cloth that runs
      // through those rows is normal, so it is a note. Logos and text on a face or strip get the warning.
      if (layer.kind === "image" && (layer.anchor || "sheet") === "sheet") add(out, "info", "cut-rows",
        `The picture layer ${layer.id} on the ${sheet} sheet covers rows that are hidden on an R15 body: ${hit.join(" and ")}. That is normal for a whole garment; check that no logo, text or stripe end sits there.`,
        sheet, layer.id);
      else add(out, "warn", "cut-rows",
        `The ${name} ${layer.id} on the ${sheet} sheet crosses rows that are hidden on an R15 body: ${hit.join(" and ")}. Roblox cuts the design there on R15. Move it off those rows.`,
        sheet, layer.id);
    }
  }

  // ---- Part tools (js/parttools.js) ----------------------------------------------------------------------

  // Part tools only work on a 585x559 picture on the whole sheet: say so when they would do nothing. On R15, a
  // limb, shift or trim that puts art into rows that are hidden there (and had none before) is a warning.
  function partToolChecks(project, images, out) {
    const PT = RCG.parttools;
    if (!PT || !images) return;
    for (const sheet of ["shirt", "pants"]) for (const layer of project.sheets[sheet] || []) {
      if (layer.hidden || layer.kind !== "image" || !PT.active(layer)) continue;
      const pic = images[/^img:(.+)$/.exec(layer.src || "")?.[1]];
      if ((layer.anchor || "sheet") !== "sheet" || (pic && !PT.fits(pic))) {
        add(out, "info", "parttools-ignored", `The picture layer ${layer.id} on the ${sheet} sheet has part tools (limbs, shift or trim), but they only work for a ${W} by ${H} picture on the whole sheet. They are ignored.`, sheet, layer.id);
        continue;
      }
      if (!pic || project.rig !== "r15") continue;
      const after = PT.apply(pic, layer), hit = new Set();
      for (const part of PARTS[sheet]) for (const [a, b] of HIDDEN[part].bands) for (const face of SIDES) {
        const [rx, ry, rw] = RECTS[part][face];
        let fresh = false;
        for (let y = ry + a; y < ry + b && !fresh; y++) for (let x = rx; x < rx + rw; x++) {
          const o = (y * W + x) * 4;
          if (after.data[o + 3] && !pic.data[o + 3]) { fresh = true; break; }
        }
        if (fresh) hit.add(`the ${{ torso: "torso", rarm: "right arm", larm: "left arm", rleg: "right leg", lleg: "left leg" }[part]} (rows ${a}-${b})`);
      }
      if (hit.size) add(out, "warn", "parttools-hidden-rows", `The part tools of the picture layer ${layer.id} on the ${sheet} sheet move art into rows that are hidden on an R15 body: ${[...hit].join(", ")}. Roblox cuts the design there. Change the move, copy or trim.`, sheet, layer.id);
    }
  }

  // ---- Colour coded pictures -----------------------------------------------------------------------------

  // A key fill whose colour is in no pixel of its picture, or whose texture picture is missing.
  function keyFillChecks(layer, sheet, project, images, out) {
    const image = images[/^img:(.+)$/.exec(layer.src || "")?.[1]], tol = project.codeSheets?.[layer.codes]?.tolerance;
    layer.keyFills.forEach((f, i) => {
      if (!f || typeof f.color !== "string" || typeof f.fill !== "string") return;
      if (f.texture !== undefined && !images[/^img:(.+)$/.exec(f.texture)?.[1]])
        add(out, "warn", "keyfill-texture-missing", `Key fill ${i + 1} (${f.color}) of the picture layer ${layer.id} on the ${sheet} sheet names the texture ${JSON.stringify(f.texture)}, but there is no such picture in the project. The fill is drawn without a texture.`, sheet, layer.id);
      if (!image?.data) return;
      const one = RCG.keyFills.prepare({ keyFills: [{ ...f, texture: undefined }] }, images, tol, () => 0);
      if (one && !RCG.keyFills.apply(image, one).fixed.includes(1))
        add(out, "warn", "keyfill-unused", `Key fill ${i + 1} (${f.color}) of the picture layer ${layer.id} on the ${sheet} sheet matches no pixel of its picture, so it does nothing. Check the colour and the tolerance.`, sheet, layer.id);
    });
  }

  // A colour that no code matches but that fills (nearly) a whole face of a whole-sheet picture is most likely the
  // maker's "not covered" fill, missing from the sheet. Kept as it is, it is drawn as a flat colour over the cloth below.
  const PART_NAMES = { torso: "torso", rarm: "right arm", larm: "left arm", rleg: "right leg", lleg: "left leg" };
  const FACE_FILL = 0.9;
  // Opaque colours that fill at least FACE_FILL of a face of the sheet's parts, skipping colours `skip` accepts: Map of colour -> faces.
  function wholeFaceColours(image, sheet, skip) {
    const T = RCG.template, d = image.data, found = new Map();
    for (const part of T.PARTS[sheet]) for (const [face, [x0, y0, w, h]] of Object.entries(T.RECTS[part])) {
      const tally = new Map();
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        const i = (y * T.W + x) * 4;
        if (d[i + 3] < 255 || skip(d[i], d[i + 1], d[i + 2])) continue;
        const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
        tally.set(key, (tally.get(key) || 0) + 1);
      }
      for (const [key, n] of tally) if (n >= FACE_FILL * w * h) {
        const color = "#" + key.toString(16).padStart(6, "0");
        if (!found.has(color)) found.set(color, []);
        found.get(color).push(`${PART_NAMES[part]} ${face}`);
      }
    }
    return found;
  }
  function faceFillCheck(layer, sheet, codes, image, out) {
    if (!RCG.codes.baseFits(image) || (layer.anchor || "sheet") !== "sheet") return;
    for (const [color, faces] of wholeFaceColours(image, sheet, RCG.codes.matcher(codes))) {
      add(out, "warn", "codes-face-fill",
        `In the picture layer ${layer.id} on the ${sheet} sheet, the colour ${color} matches no code of "${codes.name || layer.codes}" but fills whole faces (${faces.join(", ")}). That is usually the maker's code for "not covered", missing from the sheet. As it is, it is drawn as a flat colour over the cloth below. Add it to the sheet (most likely as hide).`,
        sheet, layer.id);
    }
  }

  // The same for a picture with no code sheet, limited to key-like colours (one channel near 0 and one near 255, such as
  // #00ffff, #4cff00, #b200ff or #ff006e), so a plain solid garment is not flagged. Colours the layer key-fills are skipped.
  const keyLike = (r, g, b) => Math.min(r, g, b) <= 0x10 && Math.max(r, g, b) >= 0xef;
  function uncodedFillCheck(layer, sheet, image, out) {
    if (layer.codes || layer.hidden || layer.kind !== "image" || !image?.data || !RCG.codes.baseFits(image) || (layer.anchor || "sheet") !== "sheet") return;
    const filled = new Set((Array.isArray(layer.keyFills) ? layer.keyFills : []).map(k => String(k.color || "").toLowerCase()));
    const skip = (r, g, b) => !keyLike(r, g, b) || filled.has("#" + ((r << 16) | (g << 8) | b).toString(16).padStart(6, "0"));
    for (const [color, faces] of wholeFaceColours(image, sheet, skip)) {
      add(out, "warn", "uncoded-face-fill",
        `The picture layer ${layer.id} on the ${sheet} sheet has no colour codes, but the flat key colour ${color} fills whole faces (${faces.join(", ")}). That is usually the maker's mark for "not covered", so it is drawn as a flat colour on the body. Give the layer a code sheet that hides ${color} (or a key fill, if it marks an area for your own colour).`,
        sheet, layer.id);
    }
  }

  // Whole-sheet pictures measured on their own (js/piece.js): a missing base colour, a layer the codes empty, a repeating pattern.
  const FACE_NAMES = { torso: "torso", rlimb: "right arm or leg", llimb: "left arm or leg" };
  const faceName = key => { const [g, f] = key.split("."); return `${FACE_NAMES[g]} ${f}`; };
  function pieceChecks(layer, sheet, project, images, out) {
    if (!RCG.piece || layer.hidden || layer.kind !== "image" || (layer.anchor || "sheet") !== "sheet") return;
    let image = images[/^img:(.+)$/.exec(layer.src || "")?.[1]];
    if (!image?.data || !RCG.codes.baseFits(image)) return;
    const PT = RCG.parttools;
    if (PT && PT.active(layer) && PT.fits(image)) image = PT.apply(image, layer);
    for (const row of RCG.piece.keyRows(image)) {
      if (!row.inFaces) continue;
      const [x, y, w, h] = row.box;
      add(out, "warn", "maker-key",
        `The picture layer ${layer.id} on the ${sheet} sheet has a row of ${row.swatches} colour swatches inside the template squares at x ${x}-${x + w}, y ${y}-${y + h}, most likely the maker's colour key. It will show on the body as a row of blocks. Trim those rows with the part tools, or use another picture.`,
        sheet, layer.id);
    }
    const codes = layer.codes ? project.codeSheets?.[layer.codes] || null : null, m = RCG.piece.measure(image, codes), L = RCG.piece.LIMITS;
    const sheetName = codes ? `"${codes.name || layer.codes}"` : "";
    const keyed = Array.isArray(layer.keyFills) && layer.keyFills.length > 0;   // key fills change which pixels the codes hide: not measured here
    if (!keyed && !layer.base && m.needsBase) {
      const top = Object.entries(m.clearInside).filter(([, n]) => n > 0).sort((p, q) => q[1] - p[1]).slice(0, 3).map(([k, n]) => `${faceName(k)} (${label(n)})`);
      add(out, "warn", "base-missing",
        `The picture layer ${layer.id} on the ${sheet} sheet has fully clear areas inside the template (most on the ${top.join(", ")}) next to pixels that the colour codes ${sheetName} hide. Whatever is below the layer will show through there. The maker probably left these areas for the wearer's colour: set a Base colour on the layer.`,
        sheet, layer.id);
    }
    if (!keyed && m.nearlyEmpty && m.hidden >= L.hideMin)
      add(out, "warn", "layer-empty",
        `The picture layer ${layer.id} on the ${sheet} sheet shows almost nothing (${(m.visibleShare * 100).toFixed(2)}% of the template's squares) because the colour codes ${sheetName} hide ${label(m.hidden)} pixels. Check that the code sheet matches the picture.`,
        sheet, layer.id);
    if (!codes && m.periodic && m.periodic.strength >= L.periodStrength && m.periodic.coverage >= L.periodCoverage)
      add(out, "info", "repeating-pattern",
        `The picture layer ${layer.id} on the ${sheet} sheet is a regular repeating pattern of thin marks over most of the garment. That reads as a printed camo and may look odd; a dirt or wear overlay looks better with uneven, cloudy marks.`,
        sheet, layer.id);
  }

  // Bright colours no code matches, inside the template squares: either key-like themselves or within 8 of a key-like code
  // colour of the sheet (a near miss such as #bbff00 for #b6ff00). They are drawn raw on the body, so this is a warning.
  const NEAR = 8, BRIGHT_MIN = 40;
  const rgbOf = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  function codeMeaning(code) {
    const to = String(code.to || "keep").toLowerCase(), pct = Math.round((typeof code.opacity === "number" ? code.opacity : 1) * 100);
    if (to === "hide") return "hides the pixel";
    if (to === "keep") return "leaves the pixel as it is";
    return `draws ${to} at ${pct}%`;
  }
  function brightUnmappedCheck(layer, sheet, codes, image, out) {
    if (!RCG.codes.baseFits(image) || (layer.anchor || "sheet") !== "sheet") return;
    const isCode = RCG.codes.matcher(codes), T = RCG.template, d = image.data, tally = new Map();
    const keyCodes = (codes.codes || []).filter(c => typeof c?.color === "string" && /^#[0-9a-f]{6}$/i.test(c.color) && keyLike(...rgbOf(c.color)));
    for (const part of T.PARTS[sheet]) for (const [x0, y0, w, h] of Object.values(T.RECTS[part])) {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        const i = (y * T.W + x) * 4;
        if (!d[i + 3] || isCode(d[i], d[i + 1], d[i + 2])) continue;
        const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
        tally.set(key, (tally.get(key) || 0) + 1);
      }
    }
    const hits = [];
    for (const [key, n] of tally) {
      const rgb = [key >> 16, (key >> 8) & 255, key & 255];
      let near = null, best = Infinity;
      for (const c of keyCodes) {
        const dist = Math.max(...rgbOf(c.color).map((v, k) => Math.abs(v - rgb[k])));
        if (dist <= NEAR && dist < best) { best = dist; near = c; }
      }
      if (near || keyLike(...rgb)) hits.push({ color: "#" + key.toString(16).padStart(6, "0"), n, near, dist: best });
    }
    const total = hits.reduce((s, h) => s + h.n, 0);
    if (total < BRIGHT_MIN) return;
    hits.sort((p, q) => q.n - p.n || (p.color < q.color ? -1 : 1));
    const parts = hits.slice(0, 4).map(h => h.near
      ? `${h.color} (${label(h.n)} px) is ${h.dist} away from the code ${h.near.color.toLowerCase()}, which ${codeMeaning(h.near)}: it is most likely the same code; add it to the sheet with the same meaning`
      : `${h.color} (${label(h.n)} px) is a bright key colour that no code covers`);
    add(out, "warn", "codes-unmapped-bright",
      `The picture layer ${layer.id} on the ${sheet} sheet uses the colour codes "${codes.name || layer.codes}", but bright colours in its picture match no code and are drawn as they are on the body. ${parts.join(". ")}.${hits.length > 4 ? ` ${hits.length - 4} more.` : ""}`,
      sheet, layer.id);
  }

  // A coded layer whose picture has colours that no code in its sheet matches: say how many and how many pixels.
  function codeChecks(project, images, out) {
    if (!RCG.codes || !images) return;
    for (const sheet of ["shirt", "pants"]) for (const layer of project.sheets[sheet] || []) {
      if (!layer.hidden && layer.kind === "image" && layer.base) {
        const pic = images[/^img:(.+)$/.exec(layer.src || "")?.[1]];
        if ((layer.anchor || "sheet") !== "sheet" || (pic && !RCG.codes.baseFits(pic)))
          add(out, "info", "base-ignored", `The picture layer ${layer.id} on the ${sheet} sheet has a base colour, but it only works for a ${W} by ${H} picture on the whole sheet. It is ignored.`, sheet, layer.id);
      }
      if (!layer.hidden && layer.kind === "image" && layer.texture !== undefined) {
        const tex = images[/^img:(.+)$/.exec(layer.texture)?.[1]];
        if (!tex) add(out, "warn", "texture-missing", `The picture layer ${layer.id} on the ${sheet} sheet names the texture ${JSON.stringify(layer.texture)}, but there is no such picture in the project. The base colour is drawn without a texture.`, sheet, layer.id);
        else if (!layer.base) add(out, "info", "texture-ignored", `The picture layer ${layer.id} on the ${sheet} sheet has a texture but no base colour. The texture only works under a base colour, so it is ignored.`, sheet, layer.id);
      }
      pieceChecks(layer, sheet, project, images, out);
      uncodedFillCheck(layer, sheet, images[/^img:(.+)$/.exec(layer.src || "")?.[1]], out);
      if (!layer.hidden && layer.kind === "image" && Array.isArray(layer.keyFills) && RCG.keyFills) keyFillChecks(layer, sheet, project, images, out);
      if (layer.hidden || layer.kind !== "image" || !layer.codes) continue;
      const codes = project.codeSheets?.[layer.codes], image = images[/^img:(.+)$/.exec(layer.src || "")?.[1]];
      if (!codes || !image?.data) continue;
      const left = RCG.codes.unmapped(image, codes);
      if (!left.length) continue;
      const pixels = left.reduce((n, c) => n + c.count, 0);
      if (codes.others !== "hide") { faceFillCheck(layer, sheet, codes, image, out); brightUnmappedCheck(layer, sheet, codes, (layer.anchor || "sheet") === "sheet" && RCG.parttools?.active(layer) && RCG.parttools.fits(image) ? RCG.parttools.apply(image, layer) : image, out); }
      add(out, "info", "codes-unmapped",
        `The picture layer ${layer.id} on the ${sheet} sheet uses the colour codes "${codes.name || layer.codes}", but ${label(left.length)} ${left.length === 1 ? "colour" : "colours"} in its picture (${label(pixels)} ${pixels === 1 ? "pixel" : "pixels"}) ${left.length === 1 ? "is" : "are"} not in the sheet. ${codes.others === "hide" ? (left.length === 1 ? "It is" : "They are") + " left out." : (left.length === 1 ? "It is" : "They are") + " drawn as " + (left.length === 1 ? "it is" : "they are") + "."}`,
        sheet, layer.id);
    }
  }

  // A recolour step whose `select` matches no pixel of the picture does nothing.
  function recolourChecks(project, images, out) {
    if (!RCG.recolour || !images) return;
    for (const sheet of ["shirt", "pants"]) for (const layer of project.sheets[sheet] || []) {
      if (layer.hidden || layer.kind !== "image" || !Array.isArray(layer.recolour)) continue;
      const image = images[/^img:(.+)$/.exec(layer.src || "")?.[1]];
      if (!image?.data) continue;
      layer.recolour.forEach((e, i) => {
        if (e && e.select && RCG.recolour.selectCount(image, e) === 0)
          add(out, "warn", "recolour-no-match", `Step ${i + 1} of the recolour on the picture layer ${layer.id} on the ${sheet} sheet selects colour ${e.select.color} within ${e.select.hue ?? 30} degrees of hue, but no pixel of the picture matches. The step does nothing.`, sheet, layer.id);
      });
    }
  }

  // ---- Linked halves (project.link) ----------------------------------------------------------------------

  const LINK_MIN_PIXELS = 200, LINK_MAX_DISTANCE = 24;
  const linkGroups = project => {
    const groups = new Map();
    for (const sheet of ["shirt", "pants"]) for (const layer of project.sheets[sheet] || [])
      if (layer.kind === "image" && typeof layer.link === "string") (groups.get(layer.link) || groups.set(layer.link, []).get(layer.link)).push({ layer, sheet });
    return groups;
  };
  const median = values => { values.sort((a, b) => a - b); return values[values.length >> 1]; };
  // The faces a half shows on the body: all of the shirt's, but only the pants legs (the shirt covers the pants torso).
  // Pixels outside the faces (a maker's background, logo or swatches) never show and are not counted.
  const shownMasks = {};
  function shownMask(sheet) {
    if (shownMasks[sheet]) return shownMasks[sheet];
    const m = shownMasks[sheet] = new Uint8Array(W * H);
    for (const part of PARTS[sheet]) if (sheet === "shirt" || part !== "torso")
      for (const [x, y, w, h] of Object.values(RECTS[part])) for (let j = y; j < y + h; j++) m.fill(1, j * W + x, j * W + x + w);
    return m;
  }
  const hexOf = rgb => "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("");

  // The median colour, on the finished sheet, of the pixels that this half paints solidly and no later layer
  // (other than a clip overlay) covers, so wear and dirt over the half count but a jacket drawn on top does not.
  // Null when there are too few such pixels to say.
  function halfColour(members, sheet, project, images, sheets) {
    const finished = unpack(sheet, sheets);
    if (!finished || !RCG.compose?.create || finished.length !== W * H * 4) return null;
    composer = composer || RCG.compose.create();
    const layers = project.sheets[sheet], shown = shownMask(sheet), red = [], green = [], blue = [];
    for (const { layer } of members) {
      if (layer.hidden) continue;
      const own = composer.layerPixels(layer, sheet, project, images || {});
      if (!own) continue;
      const cover = new Float32Array(W * H);   // how much the later layers hide each pixel, 0 to 1
      for (const later of layers.slice(layers.indexOf(layer) + 1)) {
        if (later.hidden || later.clip === true) continue;
        const px = composer.layerPixels(later, sheet, project, images || {});
        if (px) for (let i = 0; i < cover.length; i++) cover[i] = 1 - (1 - cover[i]) * (1 - (px[i * 4 + 3] / 255) * (later.opacity ?? 1));
      }
      for (let i = 0; i < cover.length; i++) {
        if (!shown[i] || own[i * 4 + 3] < 250 || cover[i] * 255 >= 10 || finished.data[i * 4 + 3] < 250) continue;
        red.push(finished.data[i * 4]); green.push(finished.data[i * 4 + 1]); blue.push(finished.data[i * 4 + 2]);
      }
    }
    return red.length >= LINK_MIN_PIXELS ? [median(red), median(green), median(blue)] : null;
  }

  function linkChecks(project, images, sheets, out) {
    for (const [link, members] of linkGroups(project)) {
      const names = members.map(m => `${m.layer.id} on the ${m.sheet} sheet`);
      if (members.length === 1) {
        add(out, "info", "link-alone", `The picture layer ${members[0].layer.id} on the ${members[0].sheet} sheet is linked as "${link}", but no other layer has that link. Its other half may have been deleted. Link it to another picture, or clear the link.`, members[0].sheet, members[0].layer.id);
        continue;
      }
      const first = members[0].layer;
      const differs = RCG.project.LINKED.filter(k => members.some(m => JSON.stringify(m.layer[k]) !== JSON.stringify(first[k])));
      if (differs.length) add(out, "warn", "link-differs",
        `The linked layers ${names.join(" and ")} ("${link}") differ in ${differs.join(", ")}. The halves of one garment should match. Edit one of them in the page to bring them together again, or set the same values in the file.`,
        members[0].sheet, first.id);
      const top = members.filter(m => m.sheet === "shirt"), bottom = members.filter(m => m.sheet === "pants");
      if (!top.some(m => !m.layer.hidden) || !bottom.some(m => !m.layer.hidden)) continue;
      const a = halfColour(top, "shirt", project, images, sheets), b = halfColour(bottom, "pants", project, images, sheets);
      if (a && b && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > LINK_MAX_DISTANCE)
        add(out, "warn", "link-colour",
          `The two halves of the linked garment "${link}" come out in different colours on the finished sheets: shirt about ${hexOf(a)}, pants about ${hexOf(b)}. Usual causes are a different base colour or texture, or wear and dirt layers over one half only. Make the halves match.`,
          "shirt", top[0].layer.id);
    }
  }

  // ---- Our own background: credits ---------------------------------------------------------------------

  const ONE_PIECE = 0.7;
  const nameOfLayer = layer => layer.name || /^img:(.+)$/.exec(layer.src || "")?.[1] || layer.id;

  function creditChecks(project, images, out) {
    const B = RCG.background;
    for (const sheet of ["shirt", "pants"]) {
      const warned = new Set();
      for (const { layer, key } of B.sheetKeys(project, sheet)) {
        if (String(project.credits?.[key] ?? "").trim() || warned.has(layer.id)) continue;
        warned.add(layer.id);
        add(out, "warn", "credit-missing", `Picture layer ${layer.id} '${nameOfLayer(layer)}' has no credit: with our background its maker is named nowhere.`, sheet, layer.id);
      }
      const placed = B.layout(project, sheet);
      if (placed.dropped) add(out, "warn", "credit-overflow", `Not every credit fits on the ${sheet} picture: ${placed.shown} of ${placed.total} are written and the rest is shown as +${placed.dropped} MORE. Shorten the credits or the title.`, sheet);
    }
    if (!RCG.compose?.create) return;
    composer = composer || RCG.compose.create();
    // One picture (linked halves count as one) that covers most of the clothing is close to an edit of its maker's asset.
    const groups = new Map();
    let total = 0;
    for (const sheet of ["shirt", "pants"]) {
      const mask = maskOf(sheet);
      for (let i = 0; i < mask.length; i++) total += mask[i];
      for (const layer of project.sheets[sheet] || []) {
        if (layer.hidden || layer.kind !== "image") continue;
        const own = composer.layerPixels(layer, sheet, project, images || {});
        if (!own) continue;
        let n = 0;
        for (let i = 0; i < mask.length; i++) if (mask[i] && own[i * 4 + 3] >= 128) n++;
        const id = layer.link !== undefined ? `link:${layer.link}` : `layer:${layer.id}`, g = groups.get(id) || groups.set(id, { layer, sheet, n: 0 }).get(id);
        g.n += n;
      }
    }
    for (const { layer, sheet, n } of groups.values()) {
      if (total && n / total >= ONE_PIECE)
        add(out, "info", "one-piece", `${layer.id} '${nameOfLayer(layer)}' covers ${Math.round((100 * n) / total)}% of the clothing: an outfit that is mostly one maker's piece is close to an edit of their asset; check their terms before replacing their mark.`, sheet, layer.id);
    }
  }

  // ---- Public --------------------------------------------------------------------------------------------

  function run(project, sheets, images) {
    const out = [];
    for (const sheet of Object.keys(SIZES)) {
      const pic = unpack(sheet, sheets);
      if (pic) pixelChecks(sheet, pic, out, sheet !== "tshirt" && !!RCG.background?.isOwn(project));
    }
    if (project && project.sheets && RCG.background?.isOwn(project)) creditChecks(project, images, out);
    if (project && project.sheets) codeChecks(project, images, out);
    if (project && project.sheets) partToolChecks(project, images, out);
    if (project && project.sheets) recolourChecks(project, images, out);
    if (project && project.sheets) linkChecks(project, images, sheets, out);
    if (project && project.rig === "r15" && project.sheets) cutRowChecks(project, images, out);
    if (RCG.stylecheck) out.push(...RCG.stylecheck.notes(project, sheets, images));   // style mismatch and seam notes (js/stylecheck.js)
    return out;
  }

  const ICONS = { error: "[x]", warn: "[!]", info: "[i]" };

  /** Fill `container` with the list of results. Text only. A result gets the class rcg-check and rcg-check-<level>. */
  function panel(container, results) {
    const doc = container.ownerDocument;
    container.textContent = "";
    const list = doc.createElement("ul");
    list.className = "rcg-checks";
    if (!results.length) {
      const li = doc.createElement("li");
      li.className = "rcg-check rcg-check-ok";
      li.textContent = "[ok] No problems found.";
      list.appendChild(li);
    }
    for (const r of results) {
      const li = doc.createElement("li");
      li.className = `rcg-check rcg-check-${r.level}`;
      const icon = doc.createElement("span");
      icon.className = "rcg-check-icon";
      icon.textContent = ICONS[r.level] || "[i]";
      icon.setAttribute("aria-label", r.level);
      li.appendChild(icon);
      li.appendChild(doc.createTextNode(" " + r.message));
      list.appendChild(li);
    }
    container.appendChild(list);
    return list;
  }

  RCG.checks = { run, panel, HIDDEN };
})(globalThis.RCG || (globalThis.RCG = {}));
