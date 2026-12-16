// Two "does it mesh" checks for the export checks list. DOM-free; checks.js calls `notes`. Both only make notes.
//
//   RCG.stylecheck.styleNotes(project, images)  pieces stacked on one sheet that are drawn in different styles
//   RCG.stylecheck.seamNotes(sheets)            lines or colour edges that stop where two faces of the body meet
//   RCG.stylecheck.notes(project, sheets, images) both, as checks.js results { level: "info", code, message, sheet, layer? }
//
// Style: each visible picture or garment layer is measured on its own pixels (after its code sheet and base):
//   line   how thick its dark outline strokes are, in pixels (null when it has no outline to speak of)
//   shade  "flat" (hard shading steps), "soft" (smooth gradients) or "textured" (grain inside flat areas)
// Seams: the composed sheet is read along every edge where two faces of one body part touch in 3D.
(function (RCG) {
  "use strict";
  const { W, H, RECTS, PARTS, basis, BOXES } = RCG.template;

  const T = {
    minPixels: 500,        // a layer drawing fewer opaque pixels than this is not measured
    dark: 70,              // luminance below this counts as outline ink
    inkOfMedian: 0.45,     // ink must also be darker than this share of the layer's median brightness
    maxLine: 6,            // a dark run thicker than this is a fill, not a line
    maxInkShare: 0.25,     // more ink than this share of the drawing is dark cloth, not outline
    minLinePixels: 300,    // outline ink needed before a line weight is trusted
    lineRatio: 2,          // line weights must differ by this factor ...
    lineGap: 1.5,          // ... and by this many pixels
    soft: 10,              // a step between neighbours of 1..soft (largest channel) is a smooth step
    softShare: 0.03,       // share of neighbour pairs in smooth steps that makes a layer "soft"
    noise: 1.5,            // mean second difference inside smooth areas that makes a layer "textured"
    seamJump: 80,          // difference (0-255) across a seam that counts as a break
    seamOver: 60,          // ... and it must exceed the change inside either face by this much
    seamWhole: 0.8,        // a break along more than this share of an edge is a colour change of the whole face
    seamRun: 6,            // a break needs this many pixels in a row to be reported
  };

  const faceMasks = {};
  function maskOf(sheet) {
    if (faceMasks[sheet]) return faceMasks[sheet];
    const m = faceMasks[sheet] = new Uint8Array(W * H);
    for (const part of PARTS[sheet]) for (const [x, y, w, h] of Object.values(RECTS[part]))
      for (let j = y; j < y + h; j++) m.fill(1, j * W + x, j * W + x + w);
    return m;
  }

  // ---- Style ---------------------------------------------------------------------------------------------

  /** Measure one layer's pixels (RGBA, W by H) on `sheet`. Numbers only; `classify` turns them into words. */
  function measure(data, sheet) {
    const mask = maskOf(sheet), lum = new Float32Array(W * H), ok = new Uint8Array(W * H);
    let drawn = 0;
    for (let p = 0, i = 0; p < W * H; p++, i += 4) {
      if (!mask[p] || data[i + 3] < 128) continue;
      ok[p] = 1; drawn++;
      lum[p] = 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
    }
    const out = { drawn, line: null, linePixels: 0, softShare: 0, noise: 0 };
    if (drawn < T.minPixels) return out;

    // Pairs of drawn neighbours: how many are equal, in a smooth step, or a hard step.
    let pairs = 0, smooth = 0;
    const same = (a, b) => ok[a] && ok[b];
    const step = (a, b) => {
      const d = Math.max(Math.abs(data[a * 4] - data[b * 4]), Math.abs(data[a * 4 + 1] - data[b * 4 + 1]), Math.abs(data[a * 4 + 2] - data[b * 4 + 2]));
      return d;
    };
    let curv = 0, curvN = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (!ok[p]) continue;
      if (x + 1 < W && same(p, p + 1)) {
        pairs++;
        const d = step(p, p + 1);
        if (d > 0 && d <= T.soft) {
          smooth++;
          // Second difference along the row where three pixels in a row all change only a little.
          if (x + 2 < W && ok[p + 2]) {
            const e = step(p + 1, p + 2);
            if (e > 0 && e <= T.soft) { curv += Math.abs(lum[p] - 2 * lum[p + 1] + lum[p + 2]); curvN++; }
          }
        }
      }
      if (y + 1 < H && same(p, p + W)) {
        pairs++;
        const d = step(p, p + W);
        if (d > 0 && d <= T.soft) smooth++;
      }
    }
    out.softShare = pairs ? smooth / pairs : 0;
    out.noise = curvN ? curv / curvN : 0;

    // Outline ink: dark pixels; the thickness of a stroke is the shorter of the dark runs through the pixel.
    // Ink is dark against the layer's own cloth: a dark leather glove is not all outline.
    const tones = new Uint32Array(256);
    for (let p = 0; p < W * H; p++) if (ok[p]) tones[Math.min(255, lum[p] | 0)]++;
    let acc = 0, median = 0;
    while (median < 255 && acc * 2 < drawn) acc += tones[median++];
    const cut = Math.min(T.dark, median * T.inkOfMedian);
    const dark = p => ok[p] && lum[p] < cut;
    const hrun = new Uint16Array(W * H), vrun = new Uint16Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (!dark(p) || hrun[p]) continue;
      let e = x; while (e < W && dark(y * W + e)) e++;
      for (let k = x; k < e; k++) hrun[y * W + k] = e - x;
    }
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
      const p = y * W + x;
      if (!dark(p) || vrun[p]) continue;
      let e = y; while (e < H && dark(e * W + x)) e++;
      for (let k = y; k < e; k++) vrun[k * W + x] = e - y;
    }
    const hist = new Uint32Array(T.maxLine + 1);
    let ink = 0;
    for (let p = 0; p < W * H; p++) {
      if (!hrun[p]) continue;
      const t = Math.min(hrun[p], vrun[p]);
      if (t <= T.maxLine) { hist[t]++; ink++; }
    }
    out.linePixels = ink;
    if (ink >= T.minLinePixels) {
      let seen = 0;
      for (let t = 1; t <= T.maxLine; t++) { seen += hist[t]; if (seen * 2 >= ink) { out.line = t; break; }
      }
    }
    return out;
  }

  function classify(m) {
    if (m.drawn < T.minPixels) return null;
    const shade = m.softShare < T.softShare ? "flat" : m.noise >= T.noise ? "textured" : "soft";
    return { shade, line: m.line && m.linePixels <= T.maxInkShare * m.drawn ? m.line : null };
  }

  // Measuring is the slow part, so it is kept by the layer's pixels: the composer hands back the same array
  // until the layer, its code sheet or its base changes.
  const measured = new WeakMap();
  let composer = null;

  function layerLabel(layer) { return layer.name ? String(layer.name) : String(layer.id); }
  const quote = names => names.map(n => `'${n}'`);
  function list(names) {
    const q = quote(names);
    return q.length < 2 ? q.join("") : q.slice(0, -1).join(", ") + " and " + q[q.length - 1];
  }

  const SHADE_WORDS = { flat: "flat shading steps", soft: "soft gradients", textured: "a grainy, textured fill" };
  const cap = text => text.charAt(0).toUpperCase() + text.slice(1);
  const noun = names => names.length === 1 ? "layer" : "layers";
  // Which layers differ, as plain words, for each sheet. `entries` is [{ layer, style }].
  // Only flat against shaded (soft or textured) counts as a shading mismatch: two shaded styles blend better.
  function compare(sheet, entries, out) {
    const flat = entries.filter(e => e.style.shade === "flat"), shaded = entries.filter(e => e.style.shade !== "flat");
    if (flat.length && shaded.length) {
      const groups = {};
      for (const e of shaded) (groups[e.style.shade] = groups[e.style.shade] || []).push(e);
      const say = (es, how) => { const names = es.map(e => layerLabel(e.layer)); return `${noun(names)} ${list(names)} ${names.length === 1 ? "is" : "are"} drawn with ${how}`; };
      const parts = [flat.length >= shaded.length ? say(flat, SHADE_WORDS.flat) : null, ...Object.keys(groups).map(k => say(groups[k], SHADE_WORDS[k])), flat.length < shaded.length ? say(flat, SHADE_WORDS.flat) : null].filter(Boolean);
      out.push({ level: "info", code: "style-shading", sheet, layer: (shaded.length <= flat.length ? shaded : flat)[0].layer.id,
        message: `The pieces on the ${sheet} sheet are not shaded the same way. ${cap(parts.join("; "))}. They may look odd together.` });
    }
    const lined = entries.filter(e => e.style.line && e.style.shade === "flat");   // outlines only mean something on flat, hard-edged art
    if (lined.length > 1) {
      const weights = lined.map(e => e.style.line), lo = Math.min(...weights), hi = Math.max(...weights);
      if (hi / lo >= T.lineRatio && hi - lo >= T.lineGap) {
        const thin = lined.filter(e => e.style.line <= lo), thick = lined.filter(e => e.style.line > lo);
        const say = es => { const names = es.map(e => layerLabel(e.layer)), w = Math.round(es.reduce((n, e) => n + e.style.line, 0) / es.length);
          return `${noun(names)} ${list(names)} ${names.length === 1 ? "has" : "have"} lines about ${w} px thick`; };
        out.push({ level: "info", code: "style-lines", sheet, layer: thick[0].layer.id,
          message: `The outlines on the ${sheet} sheet are not the same thickness. ${cap(say(thin))}; ${say(thick)}. They may look odd together.` });
      }
    }
  }

  function styleNotes(project, images) {
    const out = [];
    if (!RCG.compose?.create || !project?.sheets) return out;
    composer = composer || RCG.compose.create();
    for (const sheet of ["shirt", "pants"]) {
      const entries = [];
      for (const layer of project.sheets[sheet] || []) {
        if (layer.hidden || (layer.kind !== "image" && layer.kind !== "garment")) continue;
        if ((layer.opacity ?? 1) < 0.5 || (layer.blend && layer.blend !== "normal")) continue;
        const px = composer.layerPixels(layer, sheet, project, images || {});
        if (!px) continue;
        let m = measured.get(px);
        if (!m) measured.set(px, m = measure(px, sheet));
        const style = classify(m);
        if (style) entries.push({ layer, style });
      }
      if (entries.length > 1) compare(sheet, entries, out);
    }
    return out;
  }

  // ---- Seams ---------------------------------------------------------------------------------------------

  // Every pair of faces of one body part that share an edge, found from the 3D boxes: for each, the two
  // image edges and whether they run the same way. Computed once.
  const EDGES = ["top", "bottom", "left", "right"];
  function edgeEnds(part, face) {
    const [x, y, w, h] = RECTS[part][face], b = basis(BOXES[part], face);
    const at = (fx, fy) => [0, 1, 2].map(k => b.o[k] + b.u[k] * fx + b.v[k] * fy);
    return {
      top: [at(0, 0), at(w, 0)], bottom: [at(0, h), at(w, h)], left: [at(0, 0), at(0, h)], right: [at(w, 0), at(w, h)],
      rect: [x, y, w, h],
    };
  }
  const same3 = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const FACES = ["front", "back", "right", "left", "top", "bottom"];
  const SEAMS = [];
  for (const part of Object.keys(BOXES)) {
    for (let i = 0; i < FACES.length; i++) for (let j = i + 1; j < FACES.length; j++) {
      const A = edgeEnds(part, FACES[i]), B = edgeEnds(part, FACES[j]);
      for (const ea of EDGES) for (const eb of EDGES) {
        const [a0, a1] = A[ea], [b0, b1] = B[eb];
        if (same3(a0, b0) && same3(a1, b1)) SEAMS.push({ part, a: FACES[i], ea, b: FACES[j], eb, flip: false });
        else if (same3(a0, b1) && same3(a1, b0)) SEAMS.push({ part, a: FACES[i], ea, b: FACES[j], eb, flip: true });
      }
    }
  }

  // The pixel at position `i` along an edge of a face, `d` pixels in from the edge.
  function edgeIndex(rect, edge, i, d) {
    const [x, y, w, h] = rect;
    switch (edge) {
      case "top": return (y + d) * W + x + i;
      case "bottom": return (y + h - 1 - d) * W + x + i;
      case "left": return (y + i) * W + x + d;
      default: return (y + i) * W + x + w - 1 - d;
    }
  }
  // Colour difference between two RGBA pixels, 0-255: the larger of the alpha change and the change in the
  // colours weighted by alpha.
  function gap(data, p, q) {
    const a = data[p * 4 + 3], b = data[q * 4 + 3];
    let c = 0;
    for (let k = 0; k < 3; k++) c += Math.abs((data[p * 4 + k] * a) / 255 - (data[q * 4 + k] * b) / 255);
    return Math.max(Math.abs(a - b), c / 3);
  }
  const hiddenAt = (part, edge, i, hidden) => (edge === "left" || edge === "right") && hidden && (HID[part] || []).some(([a, b]) => i >= a && i < b);
  const HID = { torso: [[94, 96]], rarm: [[63, 64], [110, 112]], larm: [[63, 64], [110, 112]], rleg: [[0, 19], [61, 64], [108, 112]], lleg: [[0, 19], [61, 64], [108, 112]] };

  /** Breaks along the seams of a sheet picture: [{ part, a, b, vertical, from, to, count }] with from/to the rows
   *  (vertical seams) or columns (top and bottom seams) of the first face, hidden R15 rows left out. */
  function seamBreaks(data, sheet) {
    const found = [];
    for (const s of SEAMS) {
      if (!PARTS[sheet].includes(s.part)) continue;
      // The bottom faces (a sole, a cuff, a hem end) usually change colour on purpose, and a leg's top is under the torso.
      if (s.a === "bottom" || s.b === "bottom" || ((s.a === "top" || s.b === "top") && s.part.endsWith("leg"))) continue;
      const ra = RECTS[s.part][s.a], rb = RECTS[s.part][s.b];
      const len = (s.ea === "left" || s.ea === "right") ? ra[3] : ra[2], vertical = s.ea === "left" || s.ea === "right";
      const bad = new Uint8Array(len);
      let counted = 0, flagged = 0;
      for (let i = 0; i < len; i++) {
        if (vertical && hiddenAt(s.part, s.ea, i, true)) continue;
        counted++;
        const j = s.flip ? len - 1 - i : i;
        const a0 = edgeIndex(ra, s.ea, i, 0), a1 = edgeIndex(ra, s.ea, i, 1);
        const b0 = edgeIndex(rb, s.eb, j, 0), b1 = edgeIndex(rb, s.eb, j, 1);
        const jump = gap(data, a0, b0);
        if (jump >= T.seamJump && jump - Math.max(gap(data, a0, a1), gap(data, b0, b1)) >= T.seamOver) { bad[i] = 1; flagged++; }
      }
      // A break along the whole edge is a different material or colour on the next face (a sole, a cuff), not a
      // line that stops.
      if (!counted || flagged > T.seamWhole * counted) continue;
      let run = 0;
      const flush = end => {
        if (run >= T.seamRun) found.push({ part: s.part, a: s.a, b: s.b, vertical, from: end - run, to: end, count: run });
        run = 0;
      };
      for (let i = 0; i < len; i++) if (bad[i]) run++; else flush(i);
      flush(len);
    }
    return found;
  }

  const FACE_WORDS = { front: "front", back: "back", right: "right side", left: "left side", top: "top", bottom: "bottom" };
  const PART_WORDS = { torso: "torso", rarm: "right arm", larm: "left arm", rleg: "right leg", lleg: "left leg" };
  function seamNotes(sheets) {
    const out = [];
    for (const sheet of ["shirt", "pants"]) {
      const s = sheets?.[sheet], data = s && (s.data || s);
      if (!data || data.length !== W * H * 4) continue;
      const byPart = new Map();
      for (const b of seamBreaks(data, sheet)) {
        if (!byPart.has(b.part)) byPart.set(b.part, new Map());
        const key = `${b.a}|${b.b}|${b.vertical}`, m = byPart.get(b.part);
        if (!m.has(key)) m.set(key, { ...b, ranges: [] });
        m.get(key).ranges.push([b.from, b.to]);
      }
      for (const [part, pairs] of byPart) {
        const bits = [...pairs.values()].map(p => {
          const r = p.ranges.map(([a, b]) => `${a}-${b}`).slice(0, 3).join(", ") + (p.ranges.length > 3 ? ", ..." : "");
          return `${FACE_WORDS[p.a]} and ${FACE_WORDS[p.b]} (${p.vertical ? "rows" : "columns"} ${r})`;
        });
        out.push({ level: "info", code: "seam-break", sheet,
          message: `On the ${sheet} sheet, a line or colour edge of the ${PART_WORDS[part]} stops where two faces meet and does not continue on the other face: ${bits.slice(0, 4).join("; ")}${bits.length > 4 ? `; and ${bits.length - 4} more` : ""}. It shows as a jump in Roblox.` });
      }
    }
    return out;
  }

  function notes(project, sheets, images) {
    return [...styleNotes(project, images), ...seamNotes(sheets)];
  }

  RCG.stylecheck = { notes, styleNotes, seamNotes, seamBreaks, measure, classify, SEAMS, thresholds: T };
})(globalThis.RCG || (globalThis.RCG = {}));
