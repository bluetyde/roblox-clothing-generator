// Rigs: the boxes of a character and, for each box face, which sheets it shows and where on the sheet.
// No DOM here. A rig is { name, fit, boxes: [box] } and a box is
//   { name, box: [x0, x1, y0, y1, z0, z1], faces: { front|back|right|left|top|bottom: face } }
// where face = { sheets: ["pants", "shirt"] (bottom layer first, may be empty), rect: [x, y, w, h] or null,
// decal: "face" (optional) }. Boxes are in template pixels (64 px = 1 stud), same axes as template.js.
// A face's rect on the sheet is read with the template.js `basis` orientation: image-right follows basis u,
// image-down follows basis v.
(function (RCG) {
  "use strict";
  const { RECTS, BOXES, PARTS } = RCG.template;

  // ==========================================================================================
  // R15 DATA TABLE. Every R15 number lives here. Measured in Roblox Studio 0.751 on 2026-12-16 on
  // the default blocky R15 body; how, and the raw numbers, are in docs/WRAPPING.md. The template rows come
  // from that camera reading. The 3D shape (heights, widths, bevels, the head) was measured again later the
  // same day from the meshes themselves (vertex positions and texture coordinates read in Studio), with the
  // feet at 0; see "Bevels and the head" in docs/WRAPPING.md.
  //
  // groups: one per template body part. Each group cuts that part's template box into pieces from top
  //   to bottom. A piece is [name, heightInStuds, templateRows, widthStuds?, bevel?]:
  //     heightInStuds  the visible 3D height of the piece; pieces stack down from the group's top.
  //                    0 means rows that Roblox puts on a part that another part covers (hidden).
  //     templateRows   how many of the face's 128 rows the piece shows, top to bottom (a group's rows
  //                    add up to 128; the same cut is used on the front, back and side faces)
  //     widthStuds     [x, z] of this piece, when it differs from the group's widthStuds (null: the same)
  //     bevel          { edge, edgeTex, top?, bottom? }, for a piece whose mesh has bevelled edges. A value
  //                    written [x, z] differs by direction; one number is used for both:
  //                      edge     each vertical edge is cut off flat; how far the cut runs along the front
  //                               and back faces (x) and along the side faces (z), in studs
  //                      edgeTex  the share of a face's template columns that lies on each half bevel strip,
  //                               [front and back faces, side faces]
  //                      top, bottom  a sloped band at that end of the piece: [height, inset, rowShare,
  //                               edgeAtEnd, past?]: the slope's height inside the piece, how far the end
  //                               steps in ([x, z]), the share of the piece's template rows on the slope, the
  //                               edge cut at the end, and how far the slope goes on into the next piece
  //                               (hidden inside it, so no gap shows at the joint)
  //   topStuds       the group's top relative to the R6 part's top (+ is up)
  //   widthStuds     [x, z] of the group's pieces
  //   xStuds         how far the pieces' centre is from the middle of the body (default: the R6 part's centre)
  //   The first visible piece takes the template's top rectangle, the last its bottom rectangle;
  //   cut faces in between show skin only.
  // head: [x, y, z] size in studs and how far it sinks into the top of the torso (studs).
  // ==========================================================================================
  const ARM_EDGE = { edge: 0.0668, edgeTex: 0.033 };
  const arm = (side) => ({
    part: side === "Right" ? "rarm" : "larm", topStuds: 0.2416, widthStuds: [1.001, 1.002], xStuds: 1.4721,
    pieces: [[side + "UpperArm", 0.976, 63, null, { ...ARM_EDGE, top: [0.074, 0.0455, 0.052, 0.0606] }], ["", 0, 1],
      [side + "LowerArm", 0.8211, 46, null, { ...ARM_EDGE, bottom: [0.0653, 0.0385, 0.069, 0.0617, 0.0127] }], ["", 0, 2],
      [side + "Hand", 0.2754, 16, [0.984, 1.028],
        { edge: 0.067, edgeTex: 0.026, top: [0.0254, 0.0384, 0.058, 0.0264, 0.0176], bottom: [0.043, 0.0675, 0.125, 0] }]],
  });
  const LEG_EDGE = { edge: [0.0664, 0.065], edgeTex: 0.029 };
  const leg = (side) => ({
    part: side === "Right" ? "rleg" : "lleg", topStuds: 0.192, widthStuds: [0.9928, 0.9727], xStuds: 0.4979,
    pieces: [["", 0, 19],
      [side + "UpperLeg", 0.919, 42, null, { ...LEG_EDGE, top: [0.11, [0, 0.075], 0.151, [0.0664, 0.065], 0.04] }], ["", 0, 3],
      [side + "LowerLeg", 1.0426, 44, null, { ...LEG_EDGE, bottom: [0.0576, [0.0328, 0.032], 0.058, 0.0606, 0.0224] }], ["", 0, 4],
      [side + "Foot", 0.2304, 16, [1.0089, 1.0011],
        { edge: [0.0624, 0.0493], edgeTex: 0.027, top: [0.0334, [0.0328, 0.0268], 0.084, [0.0293, 0.0231], 0.0296] }]],
  });
  const R15_TABLE = {
    head: { size: [1.159, 1.182, 1.1606], sink: 0.0152 },
    groups: [
      { part: "torso", topStuds: 0.291, widthStuds: [1.9432, 1.004],
        pieces: [
          ["UpperTorso", 1.698, 94, null, { edge: [0.0595, 0.0495], edgeTex: [0.0196, 0.039],
            top: [0.074, [0.0618, 0.0682], 0.0596, 0], bottom: [0.072, [0.0618, 0.0682], 0.0506, 0] }], ["", 0, 2],
          ["LowerTorso", 0.4007, 32, [1.9914, 1.004], { edge: [0.061, 0.0495], edgeTex: [0.0196, 0.039],
            top: [0.036, [0.0634, 0.0682], 0.153, 0], bottom: [0.041, [0.0634, 0.0682], 0.143, 0] }]] },
      arm("Right"), arm("Left"), leg("Right"), leg("Left"),
    ],
  };
  // ==========================================================================================

  const FACES = ["front", "back", "right", "left", "top", "bottom"];
  const PX = 64;
  const FIT = { centreY: 166, span: 366 };
  const R6_HEAD = [-38, 38, 256, 332, -38, 38];
  const NAMES = { torso: "Torso", rarm: "Right Arm", larm: "Left Arm", rleg: "Right Leg", lleg: "Left Leg" };

  // Garments a template part carries, bottom layer first (pants, then shirt, like the preview).
  function sheetsOf(part) {
    return ["pants", "shirt"].filter(g => PARTS[g].includes(part));
  }

  function headBox(box) {
    const faces = {};
    for (const f of FACES) faces[f] = { sheets: [], rect: null };
    faces.front.decal = "face";
    return { name: "Head", box, faces };
  }

  const r6 = {
    name: "r6",
    fit: FIT,
    boxes: [
      ...Object.keys(BOXES).map(part => {
        const sheets = sheetsOf(part), faces = {};
        for (const f of FACES) faces[f] = { sheets, rect: RECTS[part][f].slice() };
        return { name: NAMES[part], box: BOXES[part].slice(), faces };
      }),
      headBox(R6_HEAD),
    ],
  };

  // A bevelled piece as triangles { face, p: [[x, y, z] x3], st: [[s, t] x3] }: s, t place each corner on that
  // face's rect (0..1 across, 0..1 down). Side faces go front, left, back, right, so each face's right edge meets
  // the next one's left edge; a bevel strip is split down its middle and each half shows the edge of its own face.
  const SIDES = ["front", "left", "back", "right"];
  function bevelFacets(box, bev) {
    const { basis } = RCG.template;
    // Values given as [x, z] or as one number for both; e and k below are [x, z] pairs in template pixels.
    const pair = v => (Array.isArray(v) ? v : [v, v]).map(n => n * PX);
    const [x0, x1, y0, y1, z0, z1] = box, H = y1 - y0, d = pair(bev.edge), tex = Array.isArray(bev.edgeTex) ? bev.edgeTex : [bev.edgeTex, bev.edgeTex];
    const rings = [];   // top to bottom: c (down from the top), e (inset), k (edge cut), t (row share)
    const slope = (spec, atTop) => {
      const h = spec[0] * PX, e = pair(spec[1]), k = pair(spec[3]), past = (spec[4] || 0) * PX, g = (h + past) / h;
      const end = { c: atTop ? 0 : H, e, k, t: atTop ? 0 : 1 }, flat = { c: atTop ? h : H - h, e: [0, 0], k: d, t: atTop ? spec[2] : 1 - spec[2] };
      const far = past ? { c: atTop ? -past : H + past, e: e.map(v => v * g), k: k.map((v, i) => Math.max(0, d[i] + (v - d[i]) * g)), t: end.t } : null;
      return atTop ? [far, end, flat].filter(Boolean) : [flat, end, far].filter(Boolean);
    };
    rings.push(...(bev.top ? slope(bev.top, true) : [{ c: 0, e: [0, 0], k: d, t: 0 }]));
    rings.push(...(bev.bottom ? slope(bev.bottom, false) : [{ c: H, e: [0, 0], k: d, t: 1 }]));
    const out = [];
    const at = (b, a, c, depth) => [0, 1, 2].map(i => b.o[i] + a * b.u[i] + c * b.v[i] - depth * b.n[i]);
    const tri = (face, p, st) => out.push({ face, p, st });
    // One face's four points on a ring, left to right: middle of the left bevel strip, start of the flat part,
    // end of the flat part, middle of the right strip. i is the axis along the face, j the axis into it.
    const ringPts = (b, w, r, i, f) => {
      const j = 1 - i, e = r.e[i], k = r.k[i], dep = r.e[j], kd = r.k[j];
      return [[e + k / 2, dep + kd / 2, 0], [e + k, dep, f], [w - e - k, dep, 1 - f], [w - e - k / 2, dep + kd / 2, 1]]
        .map(([a, depth, s]) => ({ p: at(b, a, r.c, depth), s }));
    };
    const axisOf = face => (face === "front" || face === "back" ? 0 : 1);
    for (const face of SIDES) {
      const b = basis(box, face), ax = axisOf(face), w = ax === 0 ? x1 - x0 : z1 - z0, f = tex[ax];
      for (let i = 0; i + 1 < rings.length; i++) {
        const A = ringPts(b, w, rings[i], ax, f), B = ringPts(b, w, rings[i + 1], ax, f), ta = rings[i].t, tb = rings[i + 1].t;
        for (let j = 0; j < 3; j++) {
          tri(face, [A[j].p, A[j + 1].p, B[j + 1].p], [[A[j].s, ta], [A[j + 1].s, ta], [B[j + 1].s, tb]]);
          tri(face, [A[j].p, B[j + 1].p, B[j].p], [[A[j].s, ta], [B[j + 1].s, tb], [B[j].s, tb]]);
        }
      }
    }
    // End caps: the octagon of the first and last ring, the whole top or bottom rect spread over it.
    for (const [face, r] of [["top", rings[0]], ["bottom", rings[rings.length - 1]]]) {
      const cb = basis(box, face), cw = x1 - x0, ch = z1 - z0;
      const poly = SIDES.flatMap(sd => { const b = basis(box, sd), ax = axisOf(sd), q = ringPts(b, ax === 0 ? x1 - x0 : z1 - z0, r, ax, 0); return [q[1].p, q[2].p]; });
      const stOf = p => { const v = [0, 1, 2].map(i => p[i] - cb.o[i]); const a = v[0] * cb.u[0] + v[1] * cb.u[1] + v[2] * cb.u[2], c = v[0] * cb.v[0] + v[1] * cb.v[1] + v[2] * cb.v[2]; return [(a - r.e[0]) / (cw - 2 * r.e[0]), (c - r.e[1]) / (ch - 2 * r.e[1])]; };
      const mid = [0, 1, 2].map(i => poly.reduce((acc, p) => acc + p[i], 0) / poly.length);
      poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]; tri(face, [mid, p, q], [stOf(mid), stOf(p), stOf(q)]); });
    }
    return out;
  }

  function buildR15(table) {
    const boxes = [];
    for (const g of table.groups) {
      const [bx0, bx1, , by1, bz0, bz1] = BOXES[g.part], rects = RECTS[g.part], sheets = sheetsOf(g.part);
      const mid = (bx0 + bx1) / 2, cx = g.xStuds ? Math.sign(mid) * g.xStuds * PX : mid, cz = (bz0 + bz1) / 2;
      const shown = g.pieces.filter(p => p[1] > 0);
      let top = by1 + (g.topStuds || 0) * PX, t0 = 0;
      for (const piece of g.pieces) {
        const [name, studs, rows, width, bevel] = piece, t1 = t0 + rows / 128;
        if (studs > 0) {
          const [wx, wz] = width || g.widthStuds, hx = wx * PX / 2, hz = wz * PX / 2;
          const bottom = top - studs * PX, faces = {};
          for (const f of FACES) {
            if (f === "top" || f === "bottom") {
              const own = piece === (f === "top" ? shown[0] : shown[shown.length - 1]);
              faces[f] = own ? { sheets, rect: rects[f].slice() } : { sheets: [], rect: null };
            } else {
              const [x, y, w, h] = rects[f];
              faces[f] = { sheets, rect: [x, y + h * t0, w, h * (t1 - t0)] };
            }
          }
          const box = [cx - hx, cx + hx, bottom, top, cz - hz, cz + hz];
          boxes.push(bevel ? { name, box, faces, bevel, facets: bevelFacets(box, bevel) } : { name, box, faces });
          top = bottom;
        }
        t0 = t1;
      }
    }
    // The head sits on the torso's top, centred over it, sunk in a little (Studio's default R15 head).
    const torso = table.groups.find(g => g.part === "torso"), [hx, hy, hz] = table.head.size.map(v => (v * PX) / 2);
    const neck = BOXES.torso[3] + (torso.topStuds || 0) * PX - table.head.sink * PX;
    boxes.push(headBox([-hx, hx, neck, neck + 2 * hy, -hz, hz]));
    return boxes;
  }

  const r15 = { name: "r15", fit: FIT, boxes: buildR15(R15_TABLE) };

  RCG.rigs = { r6, r15, FACES, R15_TABLE, buildR15, bevelFacets };
})(globalThis.RCG || (globalThis.RCG = {}));
