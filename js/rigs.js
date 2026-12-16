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
  // R15 DATA TABLE. Every R15 number lives here; replace it with Roblox Studio measurements.
  // (Start values are an unverified community claim.)
  //
  // groups: one per template body part. Each group cuts that part's template box into pieces from top
  //   to bottom. A piece is [name, heightInStuds, templateFraction]:
  //     heightInStuds     the 3D height of the piece (pieces stack down from the top of the R6 part)
  //     templateFraction  the share of the template's face height that the piece shows (the fractions
  //                       of one group should add up to 1; they are cut across the side faces)
  //   widthStuds [x, z]   the size of every piece in the group (they are centred on the R6 part)
  //   The outermost top piece takes the template's top rectangle, the last piece its bottom rectangle;
  //   cut faces in between show skin only.
  // head: the head box in template pixels (same as the old preview).
  // ==========================================================================================
  const R15_TABLE = {
    head: [-38, 38, 256, 332, -38, 38],
    groups: [
      { part: "torso", widthStuds: [2, 1], pieces: [["UpperTorso", 1.6, 0.8], ["LowerTorso", 0.4, 0.2]] },
      { part: "rarm", widthStuds: [1, 1], pieces: [["RightUpperArm", 1.2, 0.6], ["RightLowerArm", 0.6, 0.3], ["RightHand", 0.2, 0.1]] },
      { part: "larm", widthStuds: [1, 1], pieces: [["LeftUpperArm", 1.2, 0.6], ["LeftLowerArm", 0.6, 0.3], ["LeftHand", 0.2, 0.1]] },
      { part: "rleg", widthStuds: [1, 1], pieces: [["RightUpperLeg", 1.2, 0.6], ["RightLowerLeg", 0.6, 0.3], ["RightFoot", 0.2, 0.1]] },
      { part: "lleg", widthStuds: [1, 1], pieces: [["LeftUpperLeg", 1.2, 0.6], ["LeftLowerLeg", 0.6, 0.3], ["LeftFoot", 0.2, 0.1]] },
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
      const hx = g.widthStuds[0] * PX / 2, hz = g.widthStuds[1] * PX / 2;
      let top = by1, t0 = 0;
      g.pieces.forEach(([name, studs, frac], i) => {
        const bottom = top - studs * PX, t1 = t0 + frac;
        const faces = {};
        for (const f of FACES) {
          if (f === "top" || f === "bottom") {
            const own = f === "top" ? i === 0 : i === g.pieces.length - 1;
            faces[f] = own ? { sheets, rect: rects[f].slice() } : { sheets: [], rect: null };
          } else {
            const [x, y, w, h] = rects[f];
            faces[f] = { sheets, rect: [x, y + h * t0, w, h * (t1 - t0)] };
          }
        }
        boxes.push({ name, box: [cx - hx, cx + hx, bottom, top, cz - hz, cz + hz], faces });
        top = bottom;
        t0 = t1;
      });
    }
    boxes.push(headBox(table.head));
    return boxes;
  }

  const r15 = { name: "r15", fit: FIT, boxes: buildR15(R15_TABLE) };

  RCG.rigs = { r6, r15, FACES, R15_TABLE, buildR15 };
})(globalThis.RCG || (globalThis.RCG = {}));
