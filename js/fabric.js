// Colour, patterns, lighting and small shape tests used by the garments. No DOM here.
(function (RCG) {
  "use strict";

  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const mul = (c, f) => [Math.min(255, c[0] * f), Math.min(255, c[1] * f), Math.min(255, c[2] * f)];
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  function hash(x, y, z) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  // Smooth 3D value noise, 0..1.
  function noise(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const ease = t => t * t * (3 - 2 * t);
    const tx = ease(x - xi), ty = ease(y - yi), tz = ease(z - zi);
    const lerp = (a, b, t) => a + (b - a) * t;
    const plane = k => lerp(
      lerp(hash(xi, yi, k), hash(xi + 1, yi, k), tx),
      lerp(hash(xi, yi + 1, k), hash(xi + 1, yi + 1, k), tx), ty);
    return lerp(plane(zi), plane(zi + 1), tz);
  }

  const odd = n => (((Math.floor(n) % 2) + 2) % 2) === 1;

  const PATTERNS = ["Solid", "Stripes", "Vertical stripes", "Pinstripe", "Plaid", "Checker", "Camo"];
  function pattern(p, base, accent, kind) {
    switch (kind) {
      case "Stripes": return odd(p.Y / 12) ? accent : base;
      case "Vertical stripes": return odd(p.s / 16) ? accent : base;
      case "Pinstripe": return p.s % 16 < 1.2 ? mix(base, accent, 0.75) : base;
      case "Plaid": {
        const across = ((p.Y % 32) + 32) % 32, along = ((p.s % 32) + 32) % 32;
        const t = (across < 11 ? 0.42 : 0) + (along < 11 ? 0.42 : 0);
        const thread = Math.abs(across - 22) < 1 || Math.abs(along - 22) < 1;
        return mix(base, thread ? [240, 240, 240] : accent, thread ? 0.35 : t);
      }
      case "Checker": return odd(p.s / 16) !== odd(p.Y / 16) ? accent : base;
      case "Camo": {
        if (noise(p.X / 21, p.Y / 16, p.Z / 21) > 0.6) return accent;
        if (noise(p.X / 15 + 40, p.Y / 12 + 7, p.Z / 15 + 13) > 0.63) return mul(base, 0.58);
        if (noise(p.X / 13 + 91, p.Y / 11 + 55, p.Z / 13 + 3) > 0.67) return mix(base, [214, 200, 160], 0.4);
        return base;
      }
      default: return base;
    }
  }

  // How much light the fabric gets at a point: edge shadow, a top-to-bottom falloff, weave and creases.
  function light(p) {
    let f = 1.045 - 0.1 * (p.d / 128);
    if (p.side) {
      const edge = Math.min(p.fx, p.w - p.fx);
      if (edge < 10) f *= 0.9 + 0.1 * (edge / 10);
      const limb = p.part !== "torso";
      if ((p.face === "front" || p.face === "back")) {
        const creases = limb ? [57, 66, 74] : [96, 107];
        for (let i = 0; i < creases.length; i++) {
          const at = creases[i] + 3.5 * Math.sin(p.s / 13 + creases[i]);
          const reach = Math.abs(p.d - at);
          if (reach < 2.6 && noise(p.s / 17, creases[i], 0) > 0.42) f *= 0.945 + 0.021 * reach;
        }
      }
    } else if (p.face === "bottom") f *= 0.86;
    return f * (1 + (hash(Math.floor(p.X), Math.floor(p.Y), Math.floor(p.Z)) - 0.5) * 0.065);
  }

  // Point-in-polygon, and the distance from a point to the polygon's outline.
  function inPoly(x, y, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[j];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  }
  function segDist(x, y, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  }
  // 0 = outside the shape, 2 = inside within `edge` px of its outline, 1 = inside further in.
  function patch(x, y, pts, edge = 1.6) {
    if (!inPoly(x, y, pts)) return 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
      if (segDist(x, y, pts[j][0], pts[j][1], pts[i][0], pts[i][1]) < edge) return 2;
    return 1;
  }
  // Below 1 inside an ellipse with these radii.
  const oval = (dx, dy) => Math.hypot(dx, dy);

  RCG.fabric = { rgb, mul, mix, hash, noise, odd, PATTERNS, pattern, light, inPoly, segDist, patch, oval };
})(globalThis.RCG || (globalThis.RCG = {}));
