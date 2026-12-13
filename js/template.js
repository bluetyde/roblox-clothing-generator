// The classic shirt/pants template and the body it wraps. No DOM here.
//
// Every garment is painted as a function of a point on the body, not of a pixel on the flat sheet,
// so stripes, camo and hems stay continuous across the sheet's separate faces.
(function (RCG) {
  "use strict";

  const W = 585, H = 559;

  // Face rectangles [x, y, w, h]. "right" and "left" are the character's own right and left.
  const TORSO = {
    front: [231, 74, 128, 128], back: [427, 74, 128, 128], right: [165, 74, 64, 128], left: [361, 74, 64, 128],
    top: [231, 8, 128, 64], bottom: [231, 204, 128, 64],
  };
  // Arms and legs share these two columns: the shirt paints arms here, the pants paint legs.
  const LIMB_RIGHT = {
    front: [217, 355, 64, 128], back: [85, 355, 64, 128], right: [151, 355, 64, 128], left: [19, 355, 64, 128],
    top: [217, 289, 64, 64], bottom: [217, 485, 64, 64],
  };
  const LIMB_LEFT = {
    front: [308, 355, 64, 128], back: [440, 355, 64, 128], right: [506, 355, 64, 128], left: [374, 355, 64, 128],
    top: [308, 289, 64, 64], bottom: [308, 485, 64, 64],
  };
  const RECTS = { torso: TORSO, rarm: LIMB_RIGHT, larm: LIMB_LEFT, rleg: LIMB_RIGHT, lleg: LIMB_LEFT };

  // Body boxes [x0, x1, y0, y1, z0, z1] in template pixels (64 px = 1 stud).
  // x runs to the viewer's right when the character faces you, y up from the feet, z out of the chest.
  const BOXES = {
    torso: [-64, 64, 128, 256, -32, 32],
    rarm: [-128, -64, 128, 256, -32, 32],
    larm: [64, 128, 128, 256, -32, 32],
    rleg: [-64, 0, 0, 128, -32, 32],
    lleg: [0, 64, 0, 128, -32, 32],
  };
  const PARTS = { shirt: ["torso", "rarm", "larm"], pants: ["torso", "rleg", "lleg"] };

  // For one face of a box: the 3D point at the image's top-left, the 3D steps for "right" and "down"
  // on the image, and the outward normal.
  function basis([x0, x1, y0, y1, z0, z1], face) {
    switch (face) {
      case "front": return { o: [x0, y1, z1], u: [1, 0, 0], v: [0, -1, 0], n: [0, 0, 1] };
      case "back": return { o: [x1, y1, z0], u: [-1, 0, 0], v: [0, -1, 0], n: [0, 0, -1] };
      case "right": return { o: [x0, y1, z0], u: [0, 0, 1], v: [0, -1, 0], n: [-1, 0, 0] };
      case "left": return { o: [x1, y1, z1], u: [0, 0, -1], v: [0, -1, 0], n: [1, 0, 0] };
      case "top": return { o: [x0, y1, z0], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0] };
      default: return { o: [x0, y0, z1], u: [1, 0, 0], v: [0, 0, -1], n: [0, -1, 0] };
    }
  }

  // Where each side face starts on the strip that goes once around a box: front, left, back, right.
  function wrapStart(part, face) {
    const [x0, x1, , , z0, z1] = BOXES[part], w = x1 - x0, d = z1 - z0;
    return { front: 0, left: w, back: w + d, right: w + d + w }[face] || 0;
  }

  function surfaces(garment) {
    return PARTS[garment].flatMap(part => Object.keys(RECTS[part]).map(face => ({
      part, face, rect: RECTS[part][face], side: face !== "top" && face !== "bottom",
      s0: wrapStart(part, face), ...basis(BOXES[part], face),
    })));
  }
  const SURFACES = { shirt: surfaces("shirt"), pants: surfaces("pants") };

  /**
   * Paint one garment into RGBA pixels (W×H). `shade(p)` returns [r, g, b] or [r, g, b, alpha] for a body
   * point, or null to leave it bare. p = { part, face, side, fx, fy, w, h, d, s, X, Y, Z }:
   *   fx, fy  position on this face        d  distance down from the top of the body part (0..128)
   *   s       distance around the part     X, Y, Z  position on the body
   * The same p object is reused, so a shade function must not keep it.
   */
  function paint(data, garment, shade, { samples = 2, parts = null } = {}) {
    const n = samples * samples;
    for (const f of SURFACES[garment]) {
      if (parts && !parts.includes(f.part)) continue;
      const [rx, ry, w, h] = f.rect, box = BOXES[f.part], top = box[3];
      const p = { part: f.part, face: f.face, side: f.side, w, h, fx: 0, fy: 0, d: 0, s: 0, X: 0, Y: 0, Z: 0 };
      for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let j = 0; j < samples; j++) for (let i = 0; i < samples; i++) {
          const fx = px + (i + 0.5) / samples, fy = py + (j + 0.5) / samples;
          p.fx = fx; p.fy = fy;
          p.X = f.o[0] + f.u[0] * fx + f.v[0] * fy;
          p.Y = f.o[1] + f.u[1] * fx + f.v[1] * fy;
          p.Z = f.o[2] + f.u[2] * fx + f.v[2] * fy;
          p.d = top - p.Y;
          p.s = f.side ? f.s0 + fx : p.X - box[0];
          const c = shade(p);
          if (!c) continue;
          const ca = c.length > 3 ? c[3] : 1;
          r += c[0] * ca; g += c[1] * ca; b += c[2] * ca; a += ca;
        }
        if (!a) continue;
        const o = ((ry + py) * W + rx + px) * 4;
        data[o] = r / a; data[o + 1] = g / a; data[o + 2] = b / a; data[o + 3] = (a / n) * 255;
      }
    }
    return data;
  }

  RCG.template = { W, H, RECTS, BOXES, PARTS, SURFACES, basis, paint };
})(globalThis.RCG || (globalThis.RCG = {}));
