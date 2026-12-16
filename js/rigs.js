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
  // the default blocky R15 body; how, and the raw numbers, are in docs/WRAPPING.md.
  //
  // groups: one per template body part. Each group cuts that part's template box into pieces from top
  //   to bottom. A piece is [name, heightInStuds, templateRows, widthStuds?]:
  //     heightInStuds  the visible 3D height of the piece; pieces stack down from the group's top.
  //                    0 means rows that Roblox puts on a part that another part covers (hidden).
  //     templateRows   how many of the face's 128 rows the piece shows, top to bottom (a group's rows
  //                    add up to 128; the same cut is used on the front, back and side faces)
  //     widthStuds     [x, z] of this piece, when it differs from the group's widthStuds
  //   topStuds       the group's top relative to the R6 part's top (+ is up)
  //   widthStuds     [x, z] of the group's pieces (they are centred on the R6 part)
  //   The first visible piece takes the template's top rectangle, the last its bottom rectangle;
  //   cut faces in between show skin only.
  // head: the head box in template pixels (same as the old preview).
  // ==========================================================================================
  const arm = (side) => ({
    part: side === "Right" ? "rarm" : "larm", topStuds: -0.011, widthStuds: [1.001, 1.002],
    pieces: [[side + "UpperArm", 0.968, 63], ["", 0, 1], [side + "LowerArm", 0.754, 46], ["", 0, 2],
      [side + "Hand", 0.275, 16, [0.984, 1.028]]],
  });
  const leg = (side) => ({
    part: side === "Right" ? "rleg" : "lleg", topStuds: 0, widthStuds: [0.993, 0.973],
    pieces: [["", 0, 19], [side + "UpperLeg", 0.840, 42], ["", 0, 3], [side + "LowerLeg", 0.966, 44], ["", 0, 4],
      [side + "Foot", 0.210, 16, [1.009, 1.001]]],
  });
  const R15_TABLE = {
    head: [-38, 38, 256, 332, -38, 38],
    groups: [
      { part: "torso", topStuds: 0.049, widthStuds: [1.943, 1.004],
        pieces: [["UpperTorso", 1.671, 94], ["", 0, 2], ["LowerTorso", 0.378, 32, [1.991, 1.004]]] },
      arm("Right"), arm("Left"), leg("Right"), leg("Left"),
    ],
  };
  // ==========================================================================================

  const FACES = ["front", "back", "right", "left", "top", "bottom"];
  const PX = 64;
  const FIT = { centreY: 166, span: 366 };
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
      headBox(R15_TABLE.head),
    ],
  };

  function buildR15(table) {
    const boxes = [];
    for (const g of table.groups) {
      const [bx0, bx1, , by1, bz0, bz1] = BOXES[g.part], rects = RECTS[g.part], sheets = sheetsOf(g.part);
      const cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2;
      const shown = g.pieces.filter(p => p[1] > 0);
      let top = by1 + (g.topStuds || 0) * PX, t0 = 0;
      for (const piece of g.pieces) {
        const [name, studs, rows, width] = piece, t1 = t0 + rows / 128;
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
          boxes.push({ name, box: [cx - hx, cx + hx, bottom, top, cz - hz, cz + hz], faces });
          top = bottom;
        }
        t0 = t1;
      }
    }
    boxes.push(headBox(table.head));
    return boxes;
  }

  const r15 = { name: "r15", fit: FIT, boxes: buildR15(R15_TABLE) };

  RCG.rigs = { r6, r15, FACES, R15_TABLE, buildR15 };
})(globalThis.RCG || (globalThis.RCG = {}));
