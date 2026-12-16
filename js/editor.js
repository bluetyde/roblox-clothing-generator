// Editor helpers that need no DOM: new layers, where a layer sits, fitting, mirroring and picking a point on
// the 3D preview. The page's controls (editor-ui.js) and the tests both call these.
//
// Two kinds of point are used here:
//   a hit    { part, face, fx, fy, sx, sy }  a point on one face of the template: fx, fy inside the face, sx, sy on the sheet
//   a layer-space point [lx, ly]             where a layer's centre is measured: sheet pixels for "sheet" and face anchors,
//                                            (s, d) along and down the strip for a "torso.wrap" style anchor
(function (RCG) {
  "use strict";
  const { RECTS, PARTS } = RCG.template;
  const C = RCG.compose, P = RCG.project;
  const WRAP = C.WRAP;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---- New layers ----------------------------------------------------------------------------------------

  const keep = (layer, extra) => Object.assign(layer, extra);

  function newText(project, sheet, extra = {}) {
    return P.addLayer(project, sheet, keep({ kind: "text", name: "Text", text: "HELLO", font: "pixel", size: 14, color: "#ffffff",
      outline: 0, outlineColor: "#000000", shadow: 0, shadowColor: "#000000", anchor: "torso.wrap", x: 0.5, y: 0.3, rot: 0, sym: false,
      blend: "normal", opacity: 1 }, extra));
  }
  function newFill(project, sheet, extra = {}) {
    return P.addLayer(project, sheet, keep({ kind: "fill", name: "Fill", regions: ["torso"], color: "#b03a2e", color2: "#6e2018", pattern: "Solid",
      sym: false, blend: "normal", opacity: 1 }, extra));
  }
  function newPaint(project, sheet, extra = {}) {
    return P.addLayer(project, sheet, keep({ kind: "paint", name: "Paint", strokes: [], sym: false, blend: "normal", opacity: 1 }, extra));
  }

  /** Move a layer one step up (+1) or down (-1) in its sheet's drawing order. Returns true when it moved. */
  function reorder(project, sheet, layer, step) {
    const layers = project.sheets[sheet], at = layers.indexOf(layer), to = at + step;
    if (at < 0 || to < 0 || to >= layers.length) return false;
    layers.splice(at, 1);
    layers.splice(to, 0, layer);
    return true;
  }

  // ---- Points on the body --------------------------------------------------------------------------------

  /** Which face of the garment's template holds the sheet point (sx, sy)? A hit, or null. */
  function locate(garment, sx, sy) {
    for (const part of PARTS[garment === "tshirt" ? "shirt" : garment])
      for (const [face, [rx, ry, w, h]] of Object.entries(RECTS[part]))
        if (sx >= rx && sy >= ry && sx < rx + w && sy < ry + h) return { part, face, fx: sx - rx, fy: sy - ry, sx, sy };
    return null;
  }

  /** The point on the around-the-body strip for a hit on a side face: { part, s, d }, or null for top and bottom. */
  function wrapPoint(hit) {
    const f = hit && WRAP[hit.part]?.faces.find(x => x.face === hit.face);
    return f ? { part: hit.part, s: f.s0 + hit.fx, d: hit.fy } : null;
  }

  /**
   * The face under the pointer on the 3D preview, found the way raster.render draws it (same camera, so the
   * answer matches the picture). `opts` are the render options (rig, width, height, yaw, pitch, scale); x and y are
   * canvas pixels. Returns { box, face, sheets, sx, sy } (sx, sy on the sheet; null for a face with no sheet) or null.
   */
  function pick(opts, x, y) {
    const rig = opts.rig, width = opts.width || 512, height = opts.height || width, fit = rig.fit || { centreY: 166, span: 366 };
    const yaw = opts.yaw || 0, pitch = opts.pitch || 0, { basis } = RCG.template;
    const unit = width / 400, S = opts.scale != null ? opts.scale : Math.min(1.34, (height / unit - 30) / fit.span) * unit;
    const ox = width / 2, oy = height / 2, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const rot = (a, b, c) => { const x1 = a * cy + c * sy, z1 = -a * sy + c * cy; return [x1, b * cp - z1 * sp, b * sp + z1 * cp]; };
    let best = null, bestZ = -Infinity;
    for (const part of rig.boxes) {
      if (part.facets) {
        // A bevelled piece: the nearest of its triangles under the pointer, by the same test raster.js draws with.
        const [x0, x1, y0, y1, z0, z1] = part.box, mc = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
        for (const fc of part.facets) {
          const [p0, p1, p2] = fc.p, e1 = [0, 1, 2].map(i => p1[i] - p0[i]), e2 = [0, 1, 2].map(i => p2[i] - p0[i]);
          let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
          const g = [0, 1, 2].map(i => (p0[i] + p1[i] + p2[i]) / 3 - mc[i]);
          if (n[0] * g[0] + n[1] * g[1] + n[2] * g[2] < 0) n = n.map(v => -v);
          if (rot(n[0], n[1], n[2])[2] <= 0.002) continue;
          const q = fc.p.map(p => { const r = rot(p[0], p[1] - fit.centreY, p[2]); return [ox + S * r[0], oy - S * r[1], r[2]]; });
          const area = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
          if (Math.abs(area) < 1e-9) continue;
          const w0 = ((q[1][0] - x) * (q[2][1] - y) - (q[1][1] - y) * (q[2][0] - x)) / area;
          const w1 = ((q[2][0] - x) * (q[0][1] - y) - (q[2][1] - y) * (q[0][0] - x)) / area, w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * q[0][2] + w1 * q[1][2] + w2 * q[2][2];
          if (z <= bestZ) continue;
          bestZ = z;
          const face = part.faces[fc.face], rect = face && face.rect, s = w0 * fc.st[0][0] + w1 * fc.st[1][0] + w2 * fc.st[2][0], t = w0 * fc.st[0][1] + w1 * fc.st[1][1] + w2 * fc.st[2][1];
          best = { box: part.name, face: fc.face, sheets: face ? face.sheets : [], sx: rect ? rect[0] + s * rect[2] : null, sy: rect ? rect[1] + t * rect[3] : null };
        }
        continue;
      }
      const [x0, x1, y0, y1, z0, z1] = part.box, size = [x1 - x0, y1 - y0, z1 - z0];
      for (const name in part.faces) {
        const face = part.faces[name], b = basis(part.box, name), n = rot(b.n[0], b.n[1], b.n[2]);
        if (n[2] <= 0.002) continue;
        const w = b.u[0] ? size[0] : b.u[1] ? size[1] : size[2], h = b.v[1] ? size[1] : size[2];
        const r0 = rot(b.o[0], b.o[1] - fit.centreY, b.o[2]), ru = rot(b.u[0], b.u[1], b.u[2]), rv = rot(b.v[0], b.v[1], b.v[2]);
        const px0 = ox + S * r0[0], py0 = oy - S * r0[1], ux = S * ru[0], uy = -S * ru[1], vx = S * rv[0], vy = -S * rv[1];
        const det = ux * vy - uy * vx;
        if (Math.abs(det) < 1e-9) continue;
        const dx = x - px0, dy = y - py0, a = (dx * vy - vx * dy) / det, c = (ux * dy - uy * dx) / det;
        if (a < 0 || a >= w || c < 0 || c >= h) continue;
        const z = r0[2] + a * ru[2] + c * rv[2];
        if (z <= bestZ) continue;
        bestZ = z;
        const rect = face.rect;
        best = { box: part.name, face: name, sheets: face.sheets, sx: rect ? rect[0] + (a / w) * rect[2] : null, sy: rect ? rect[1] + (c / h) * rect[3] : null };
      }
    }
    return best;
  }

  // ---- Where a layer is, in layer space --------------------------------------------------------------------

  const wrapOf = layer => { const [part, face] = (layer.anchor || "sheet").split("."); return face === "wrap" ? WRAP[part] : null; };

  /** A layer's centre as a layer-space point. */
  function centerOf(layer) {
    const { rect, rw, rh } = C.areaOf(layer.anchor);
    return [(rect ? rect[0] : 0) + (layer.x ?? 0.5) * rw, (rect ? rect[1] : 0) + (layer.y ?? 0.5) * rh];
  }

  /** Put a layer's centre at a layer-space point. */
  function setCenter(layer, lx, ly) {
    const { rect, rw, rh, wrap } = C.areaOf(layer.anchor);
    layer.x = (lx - (rect ? rect[0] : 0)) / rw;
    layer.y = (ly - (rect ? rect[1] : 0)) / rh;
    if (wrap) layer.x = ((layer.x % (wrap.C / wrap.w)) + wrap.C / wrap.w) % (wrap.C / wrap.w);
  }

  /** The sheet point where a layer's centre is drawn; layer-space steps added to it give sheet points near it. */
  function centerOnSheet(layer) {
    const wrap = wrapOf(layer), [cx, cy] = centerOf(layer);
    if (!wrap) return [cx, cy];
    const s = ((cx % wrap.C) + wrap.C) % wrap.C, f = wrap.faces.find(x => s >= x.s0 && s < x.s0 + x.rect[2]) || wrap.faces[0];
    return [f.rect[0] + s - f.s0, f.rect[1] + cy];
  }

  /** A hit as a layer-space point near `near`; null when the hit is somewhere this layer cannot be placed. */
  function toLayerSpace(layer, hit, near = centerOf(layer)) {
    if (!hit) return null;
    const wrap = wrapOf(layer);
    if (!wrap) return [hit.sx, hit.sy];
    const p = wrapPoint(hit);
    if (!p || WRAP[p.part] !== wrap) return null;
    return [p.s + wrap.C * Math.round((near[0] - p.s) / wrap.C), p.d];
  }

  /** A sheet point as a layer-space point, by the flat frame around the layer's centre (used when no face is hit). */
  function linearSpace(layer, sx, sy) {
    const [cx, cy] = centerOf(layer), [mx, my] = centerOnSheet(layer);
    return [cx + (sx - mx), cy + (sy - my)];
  }

  // ---- Fitting ---------------------------------------------------------------------------------------------

  /** Scale a picture or text layer to fill its region as far as it fits, centred and upright. `size` is compose.sizeOf. */
  function fit(layer, size) {
    if (!size || !size.w || !size.h) return false;
    const { rw, rh } = C.areaOf(layer.anchor), f = Math.min(rw / size.w, rh / size.h);
    if (layer.kind === "text") layer.size = clamp(Math.round(layer.size * f * 10) / 10, 4, 128);
    else layer.scale = (layer.scale ?? 1) * f;
    layer.x = 0.5;
    layer.y = 0.5;
    layer.rot = 0;
    return true;
  }

  // ---- Paint strokes ---------------------------------------------------------------------------------------

  /** Add one stroke to a paint layer. Returns it. */
  function addStroke(layer, stroke) {
    layer.strokes.push(stroke);
    return layer.strokes[layer.strokes.length - 1];
  }

  /** The point on the strip for a hit, unwrapped to be near the last point of a stroke (so it can cross the seam). */
  function stropoint(hit, last) {
    const p = wrapPoint(hit);
    if (!p) return null;
    const { C: period } = WRAP[p.part];
    return { part: p.part, pt: [last ? p.s + period * Math.round((last[0] - p.s) / period) : p.s, p.d] };
  }

  RCG.editor = {
    newText, newFill, newPaint, reorder, locate, wrapPoint, pick, centerOf, setCenter, centerOnSheet, toLayerSpace, linearSpace,
    fit, addStroke, stropoint,
  };
})(globalThis.RCG || (globalThis.RCG = {}));
