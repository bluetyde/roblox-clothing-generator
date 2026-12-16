// A small software renderer: a rig (see rigs.js) wearing RGBA sheets, parallel projection, depth buffer,
// nearest-texel lookup. No DOM, so the page and the command-line tool make the same pixels.
(function (RCG) {
  "use strict";
  const { basis } = RCG.template;

  const LIGHT = [-0.32, 0.45, 0.83];
  const EDGE = 1e-4;

  function parseHex(css) {
    let s = String(css || "#c9a27e").trim().replace(/^#/, "");
    if (s.length === 3) s = s.replace(/./g, "$&$&");
    const n = parseInt(s, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // The head's simple face in face-local template pixels (same shapes as the canvas preview).
  const SMILE = { cx: 38, cy: 42, r: 16, a0: Math.PI * 0.2, a1: Math.PI * 0.8, half: 1.6 };
  const SMILE_ENDS = [SMILE.a0, SMILE.a1].map(a => [SMILE.cx + SMILE.r * Math.cos(a), SMILE.cy + SMILE.r * Math.sin(a)]);
  function onFaceDecal(a, b) {
    for (const ex of [24, 52]) {
      const dx = (a - ex) / 4.2, dy = (b - 31) / 6.5;
      if (dx * dx + dy * dy <= 1) return true;
    }
    const dx = a - SMILE.cx, dy = b - SMILE.cy, ang = Math.atan2(dy, dx);
    if (ang >= SMILE.a0 && ang <= SMILE.a1 && Math.abs(Math.hypot(dx, dy) - SMILE.r) <= SMILE.half) return true;
    for (const [px, py] of SMILE_ENDS) if (Math.hypot(a - px, b - py) <= SMILE.half) return true;
    return false;
  }
  const DECAL = [28, 26, 26];

  /** Render one frame. Returns { width, height, data } (RGBA, not premultiplied). */
  function render(opts) {
    const { rig } = opts;
    const width = opts.width || 512, height = opts.height || width;
    const ss = Math.max(1, Math.floor(opts.samples || 1));
    const yaw = opts.yaw || 0, pitch = opts.pitch || 0;
    const lighting = opts.lighting !== false, shadow = opts.shadow !== false;
    const skin = parseHex(opts.skin);
    const sheets = opts.sheets || {};
    const fit = rig.fit || { centreY: 166, span: 366 };

    const unit = width / 400;
    const pixelScale = opts.scale != null ? opts.scale : Math.min(1.34, (height / unit - 30) / fit.span) * unit;
    const W = width * ss, H = height * ss, S = pixelScale * ss;
    const ox = W / 2, oy = H / 2;
    const data = new Uint8ClampedArray(W * H * 4);
    const depth = new Float32Array(W * H).fill(-Infinity);

    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const rot = (x, y, z) => {
      const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
      return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
    };

    if (shadow) {
      const ex = 100 * S, ey = (8 + 40 * sp) * S;
      const ccx = ox, ccy = oy + fit.centreY * cp * S + 3 * unit * ss;
      if (ey > 0) {
        const ya = Math.max(0, Math.floor(ccy - ey)), yb = Math.min(H - 1, Math.ceil(ccy + ey));
        const xa = Math.max(0, Math.floor(ccx - ex)), xb = Math.min(W - 1, Math.ceil(ccx + ex));
        for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
          const dx = (x + 0.5 - ccx) / ex, dy = (y + 0.5 - ccy) / ey;
          if (dx * dx + dy * dy <= 1) data[(y * W + x) * 4 + 3] = 82;
        }
      }
    }

    // One pixel of a sheet-textured surface: skin, then each layer's texel at (s, t) of the rect, then shade.
    function texel(i, layers, rect, s, t, shade) {
      let r = skin[0], g = skin[1], bl = skin[2];
      if (rect) {
        const [rx, ry, rw, rh] = rect;
        const tx0 = Math.floor(rx), ty0 = Math.floor(ry), tx1 = Math.max(Math.ceil(rx + rw) - 1, tx0), ty1 = Math.max(Math.ceil(ry + rh) - 1, ty0);
        for (let li = 0; li < layers.length; li++) {
          const sh = layers[li];
          let tx = Math.floor(rx + s * rw), ty = Math.floor(ry + t * rh);
          tx = tx < tx0 ? tx0 : tx > tx1 ? tx1 : tx;
          ty = ty < ty0 ? ty0 : ty > ty1 ? ty1 : ty;
          const o = (ty * sh.width + tx) * 4, ta = sh.data[o + 3];
          if (ta === 255) { r = sh.data[o]; g = sh.data[o + 1]; bl = sh.data[o + 2]; }
          else if (ta) {
            const f = ta / 255;
            r = sh.data[o] * f + r * (1 - f); g = sh.data[o + 1] * f + g * (1 - f); bl = sh.data[o + 2] * f + bl * (1 - f);
          }
        }
      }
      if (shade) { r = r * (1 - shade) + 8 * shade; g = g * (1 - shade) + 6 * shade; bl = bl * (1 - shade) + 14 * shade; }
      const o = i * 4;
      data[o] = r; data[o + 1] = g; data[o + 2] = bl; data[o + 3] = 255;
    }

    // A bevelled piece (rigs.js facets): flat triangles, each textured from one face's rect, lit by its own normal.
    function drawFacets(part) {
      const [x0, x1, y0, y1, z0, z1] = part.box, mc = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
      for (const fc of part.facets) {
        const [p0, p1, p2] = fc.p;
        const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
        let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const len = Math.hypot(n[0], n[1], n[2]);
        if (len < 1e-9) continue;
        const out = (p0[0] + p1[0] + p2[0]) / 3 - mc[0], up = (p0[1] + p1[1] + p2[1]) / 3 - mc[1], fw = (p0[2] + p1[2] + p2[2]) / 3 - mc[2];
        const sign = n[0] * out + n[1] * up + n[2] * fw < 0 ? -1 / len : 1 / len;
        n = n.map(v => v * sign);
        const nr = rot(n[0], n[1], n[2]);
        if (nr[2] <= 0.002) continue;
        const shade = lighting ? 0.34 * (1 - Math.max(0, nr[0] * LIGHT[0] + nr[1] * LIGHT[1] + nr[2] * LIGHT[2])) : 0;
        const q = fc.p.map(p => { const r = rot(p[0], p[1] - fit.centreY, p[2]); return [ox + S * r[0], oy - S * r[1], r[2]]; });
        const area = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
        if (Math.abs(area) < 1e-9) continue;
        const face = part.faces[fc.face], rect = face && face.rect, layers = [];
        if (rect) for (const name of face.sheets) if (sheets[name] && sheets[name].data) layers.push(sheets[name]);
        const xa = Math.max(0, Math.floor(Math.min(q[0][0], q[1][0], q[2][0]) - 1)), xb = Math.min(W - 1, Math.ceil(Math.max(q[0][0], q[1][0], q[2][0]) + 1));
        const ya = Math.max(0, Math.floor(Math.min(q[0][1], q[1][1], q[2][1]) - 1)), yb = Math.min(H - 1, Math.ceil(Math.max(q[0][1], q[1][1], q[2][1]) + 1));
        const [st0, st1, st2] = fc.st, inv = 1 / area;
        for (let y = ya; y <= yb; y++) {
          const py = y + 0.5;
          for (let x = xa; x <= xb; x++) {
            const px = x + 0.5;
            const w0 = ((q[1][0] - px) * (q[2][1] - py) - (q[1][1] - py) * (q[2][0] - px)) * inv;
            const w1 = ((q[2][0] - px) * (q[0][1] - py) - (q[2][1] - py) * (q[0][0] - px)) * inv, w2 = 1 - w0 - w1;
            if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
            const z = w0 * q[0][2] + w1 * q[1][2] + w2 * q[2][2], i = y * W + x;
            if (z <= depth[i]) continue;
            depth[i] = z;
            texel(i, layers, rect, w0 * st0[0] + w1 * st1[0] + w2 * st2[0], w0 * st0[1] + w1 * st1[1] + w2 * st2[1], shade);
          }
        }
      }
    }

    for (const part of rig.boxes) {
      if (part.facets) { drawFacets(part); continue; }
      const [x0, x1, y0, y1, z0, z1] = part.box;
      const size = [x1 - x0, y1 - y0, z1 - z0];
      for (const faceName in part.faces) {
        const face = part.faces[faceName];
        const b = basis(part.box, faceName);
        const n = rot(b.n[0], b.n[1], b.n[2]);
        if (n[2] <= 0.002) continue;
        const w = b.u[0] ? size[0] : b.u[1] ? size[1] : size[2];
        const h = b.v[1] ? size[1] : size[2];
        const r0 = rot(b.o[0], b.o[1] - fit.centreY, b.o[2]), ru = rot(b.u[0], b.u[1], b.u[2]), rv = rot(b.v[0], b.v[1], b.v[2]);
        const px0 = ox + S * r0[0], py0 = oy - S * r0[1];
        const ux = S * ru[0], uy = -S * ru[1], vx = S * rv[0], vy = -S * rv[1];
        const det = ux * vy - uy * vx;
        if (Math.abs(det) < 1e-9) continue;
        const shade = lighting ? 0.34 * (1 - Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2])) : 0;

        // Screen bounding box of the face.
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [a, c] of [[0, 0], [w, 0], [0, h], [w, h]]) {
          const sx = px0 + a * ux + c * vx, sY = py0 + a * uy + c * vy;
          if (sx < minX) minX = sx; if (sx > maxX) maxX = sx;
          if (sY < minY) minY = sY; if (sY > maxY) maxY = sY;
        }
        const xa = Math.max(0, Math.floor(minX - 1)), xb = Math.min(W - 1, Math.ceil(maxX + 1));
        const ya = Math.max(0, Math.floor(minY - 1)), yb = Math.min(H - 1, Math.ceil(maxY + 1));

        // Layers to sample on this face.
        const layers = [];
        let rect = face.rect, rx = 0, ry = 0, rw = 0, rh = 0, kx = 0, ky = 0;
        if (rect) {
          [rx, ry, rw, rh] = rect;
          kx = rw / w; ky = rh / h;
          for (const name of face.sheets) if (sheets[name] && sheets[name].data) layers.push(sheets[name]);
        }
        const tx1 = Math.max(Math.ceil(rx + rw) - 1, Math.floor(rx)), ty1 = Math.max(Math.ceil(ry + rh) - 1, Math.floor(ry));
        const tx0 = Math.floor(rx), ty0 = Math.floor(ry);
        const decal = face.decal === "face";

        for (let y = ya; y <= yb; y++) {
          const dy = y + 0.5 - py0;
          for (let x = xa; x <= xb; x++) {
            const dx = x + 0.5 - px0;
            const a = (dx * vy - vx * dy) / det, c = (ux * dy - uy * dx) / det;
            if (a < -EDGE || a >= w + EDGE || c < -EDGE || c >= h + EDGE) continue;
            const z = r0[2] + a * ru[2] + c * rv[2];
            const i = y * W + x;
            if (z <= depth[i]) continue;
            depth[i] = z;
            let r = skin[0], g = skin[1], bl = skin[2];
            if (decal && onFaceDecal(a, c)) { r = DECAL[0]; g = DECAL[1]; bl = DECAL[2]; }
            for (let li = 0; li < layers.length; li++) {
              const sh = layers[li];
              let tx = Math.floor(rx + a * kx), ty = Math.floor(ry + c * ky);
              tx = tx < tx0 ? tx0 : tx > tx1 ? tx1 : tx;
              ty = ty < ty0 ? ty0 : ty > ty1 ? ty1 : ty;
              const o = (ty * sh.width + tx) * 4, ta = sh.data[o + 3];
              if (ta === 255) { r = sh.data[o]; g = sh.data[o + 1]; bl = sh.data[o + 2]; }
              else if (ta) {
                const f = ta / 255;
                r = sh.data[o] * f + r * (1 - f); g = sh.data[o + 1] * f + g * (1 - f); bl = sh.data[o + 2] * f + bl * (1 - f);
              }
            }
            if (shade) { r = r * (1 - shade) + 8 * shade; g = g * (1 - shade) + 6 * shade; bl = bl * (1 - shade) + 14 * shade; }
            const o = i * 4;
            data[o] = r; data[o + 1] = g; data[o + 2] = bl; data[o + 3] = 255;
          }
        }
      }
    }

    let out = { width, height, data };
    if (ss > 1) {
      const small = new Uint8ClampedArray(width * height * 4), inv = 1 / (ss * ss);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
          const o = ((y * ss + j) * W + x * ss + i) * 4, al = data[o + 3];
          r += data[o] * al; g += data[o + 1] * al; b += data[o + 2] * al; a += al;
        }
        const o = (y * width + x) * 4;
        if (a) { small[o] = r / a; small[o + 1] = g / a; small[o + 2] = b / a; small[o + 3] = a * inv; }
      }
      out = { width, height, data: small };
    }

    const bg = opts.background;
    if (bg && bg[3]) {
      const d = out.data, ba = bg[3] / 255;
      for (let o = 0; o < d.length; o += 4) {
        const fa = d[o + 3] / 255, oa = fa + ba * (1 - fa);
        d[o] = (d[o] * fa + bg[0] * ba * (1 - fa)) / oa;
        d[o + 1] = (d[o + 1] * fa + bg[1] * ba * (1 - fa)) / oa;
        d[o + 2] = (d[o + 2] * fa + bg[2] * ba * (1 - fa)) / oa;
        d[o + 3] = oa * 255;
      }
    }
    return out;
  }

  // The eight standard views. "right" is the character's own right side.
  const VIEWS = [
    ["front", 0, 0], ["right", Math.PI / 2, 0], ["back", Math.PI, 0], ["left", -Math.PI / 2, 0],
    ["front-right", Math.PI / 4, Math.PI / 6], ["back-right", Math.PI * 3 / 4, Math.PI / 6],
    ["back-left", Math.PI * 5 / 4, Math.PI / 6], ["front-left", Math.PI * 7 / 4, Math.PI / 6],
  ];
  function views(opts) {
    return VIEWS.map(([name, yaw, pitch]) => ({ name, yaw, pitch, frame: render({ ...opts, yaw, pitch }) }));
  }

  RCG.raster = { render, views, VIEWS, LIGHT };
})(globalThis.RCG || (globalThis.RCG = {}));
