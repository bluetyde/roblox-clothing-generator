// A block character wearing the two templates, drawn on a plain 2D canvas. Each face of each box is the
// matching rectangle of the template, placed with an affine transform (an exact fit without perspective).
(function (RCG) {
  "use strict";
  const { RECTS, BOXES, basis } = RCG.template;

  const HEAD = [-38, 38, 256, 332, -38, 38];
  const FACES = ["front", "back", "right", "left", "top", "bottom"];
  const LIGHT = [-0.32, 0.45, 0.83];
  const CENTRE_Y = 166;

  function view(yaw, pitch) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    return ([x, y, z]) => {
      const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
      return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
    };
  }

  function drawFace(ctx, part, face, box, o) {
    const { rotate, scale, origin, unit } = o;
    const b = basis(box, face), n = rotate(b.n);
    if (n[2] <= 0.002) return;
    const [x0, x1, y0, y1, z0, z1] = box;
    const size = { x: x1 - x0, y: y1 - y0, z: z1 - z0 };
    const w = b.u[0] ? size.x : b.u[1] ? size.y : size.z;
    const h = b.v[1] ? size.y : size.z;
    const project = p => {
      const [x, y] = rotate([p[0], p[1] - CENTRE_Y, p[2]]);
      return [origin[0] + x * scale, origin[1] - y * scale];
    };
    const p0 = project(b.o);
    const right = project(b.o.map((v, i) => v + b.u[i] * w));
    const down = project(b.o.map((v, i) => v + b.v[i] * h));
    const ux = (right[0] - p0[0]) / w, uy = (right[1] - p0[1]) / w;
    const vx = (down[0] - p0[0]) / h, vy = (down[1] - p0[1]) / h;
    if (Math.abs(ux * vy - uy * vx) < 1e-4) return;
    ctx.setTransform(ux * unit, uy * unit, vx * unit, vy * unit, p0[0] * unit, p0[1] * unit);
    // Overlap neighbouring faces by under a pixel so no seam shows through.
    const ex = 0.6 / Math.max(Math.hypot(ux, uy), 0.05), ey = 0.6 / Math.max(Math.hypot(vx, vy), 0.05);
    const place = [-ex, -ey, w + 2 * ex, h + 2 * ey];
    ctx.fillStyle = o.skin;
    ctx.fillRect(...place);
    if (part !== "head") {
      const rect = RECTS[part][face];
      if (part !== "rarm" && part !== "larm") ctx.drawImage(o.pants, ...rect, ...place);
      if (part !== "rleg" && part !== "lleg") ctx.drawImage(o.shirt, ...rect, ...place);
    } else if (face === "front") {
      ctx.fillStyle = "#1c1a1a";
      for (const x of [24, 52]) {
        ctx.beginPath();
        ctx.ellipse(x, 31, 4.2, 6.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = "#1c1a1a";
      ctx.lineWidth = 3.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(38, 42, 16, Math.PI * 0.2, Math.PI * 0.8);
      ctx.stroke();
    }
    const lit = Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
    ctx.fillStyle = `rgba(8, 6, 14, ${(0.34 * (1 - lit)).toFixed(3)})`;
    ctx.fillRect(...place);
  }

  /** Draw the character. canvas.width/height are device pixels; `unit` is device pixels per drawing unit. */
  function draw(canvas, { yaw, pitch, skin, shirt, pants }) {
    const ctx = canvas.getContext("2d");
    const unit = canvas.width / 400, height = canvas.height / unit;
    const scale = Math.min(1.34, (height - 30) / 366);
    const rotate = view(yaw, pitch), origin = [200, height / 2];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const floor = origin[1] + (CENTRE_Y * Math.cos(pitch)) * scale;
    ctx.setTransform(unit, 0, 0, unit, 0, 0);
    ctx.fillStyle = "rgba(0, 0, 0, 0.32)";
    ctx.beginPath();
    ctx.ellipse(origin[0], floor + 3, 100 * scale, (8 + 40 * Math.sin(pitch)) * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    const opts = { rotate, scale, origin, unit, skin, shirt, pants };
    const depth = part => {
      const [x0, x1, y0, y1, z0, z1] = BOXES[part];
      return rotate([(x0 + x1) / 2, (y0 + y1) / 2 - CENTRE_Y, (z0 + z1) / 2])[2];
    };
    // Looking level or from above, lower boxes can go first; within a level, far before near.
    const order = [["rleg", "lleg"], ["torso", "rarm", "larm"]].flatMap(level => level.sort((a, b) => depth(a) - depth(b)));
    for (const part of order) for (const face of FACES) drawFace(ctx, part, face, BOXES[part], opts);
    for (const face of FACES) drawFace(ctx, "head", face, HEAD, opts);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  RCG.preview = { draw, view, HEAD };
})(globalThis.RCG || (globalThis.RCG = {}));
