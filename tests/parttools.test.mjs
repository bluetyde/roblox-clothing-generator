// Run from the project folder: node --test tests/parttools.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

for (const file of ["template", "fabric", "details", "items", "outfit", "codes", "parttools", "project", "compose", "checks"]) await import(`../js/${file}.js`);
const { template: T, project: P, compose, checks, parttools: PT } = globalThis.RCG;
const { W, H, RECTS } = T;

// A made-up 585x559 picture: every pixel in a face is opaque and unique to its position (r = x, g = y mod 256, b = 1).
function picture(fill) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) fill(data, (y * W + x) * 4, x, y);
  return { width: W, height: H, data };
}
const px = (img, x, y) => Array.from(img.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));
const gradient = picture((d, o, x, y) => { d[o] = x % 256; d[o + 1] = y % 256; d[o + 2] = (x >> 8) * 100 + (y >> 8) * 10 + 1; d[o + 3] = 255; });

test("shift 0 changes nothing; shift k moves each side face's rows together, top and bottom stay", () => {
  assert.equal(PT.apply(gradient, { shift: { larm: 0 } }).data.every((v, i) => v === gradient.data[i]), true);
  const out = PT.apply(gradient, { shift: { larm: -12 } });
  for (const face of ["front", "back", "right", "left"]) {
    const [x, y, w, h] = RECTS.larm[face];
    assert.deepEqual(px(out, x + 5, y), px(gradient, x + 5, y + 12), `${face}: row 0 shows what was row 12`);
    assert.deepEqual(px(out, x + 63, y + h - 13), px(gradient, x + 63, y + h - 1), `${face}: row ${h - 13} shows what was the last row`);
    assert.deepEqual(px(out, x + 5, y + h - 1), [0, 0, 0, 0], `${face}: vacated rows are clear`);
  }
  for (const face of ["top", "bottom"]) { const [x, y] = RECTS.larm[face]; assert.deepEqual(px(out, x + 7, y + 9), px(gradient, x + 7, y + 9)); }
  assert.deepEqual(px(out, 10, 10), px(gradient, 10, 10));                       // another part is untouched
  assert.deepEqual(px(out, RECTS.torso.front[0] + 3, RECTS.torso.front[1] + 3), px(gradient, RECTS.torso.front[0] + 3, RECTS.torso.front[1] + 3));
});

test("limbs mirror the left arm onto the right: outer onto outer, faces flipped; move clears the source", () => {
  // Marker: opaque red on larm's outer side (the left face) at column 10, row 40, and on its front at column 3, row 7.
  const marked = picture(() => {});
  const mark = (rect, cx, cy, rgb) => { const o = ((rect[1] + cy) * W + rect[0] + cx) * 4; marked.data.set([...rgb, 255], o); };
  mark(RECTS.larm.left, 10, 40, [255, 0, 0]);
  mark(RECTS.larm.front, 3, 7, [0, 255, 0]);
  const copy = PT.apply(marked, { limbs: [{ from: "larm", to: "rarm", mode: "copy" }] });
  assert.deepEqual(px(copy, RECTS.rarm.right[0] + 63 - 10, RECTS.rarm.right[1] + 40), [255, 0, 0, 255], "outer side of the right arm, flipped, same height");
  assert.deepEqual(px(copy, RECTS.rarm.front[0] + 63 - 3, RECTS.rarm.front[1] + 7), [0, 255, 0, 255], "front stays front, flipped");
  assert.deepEqual(px(copy, RECTS.rarm.left[0] + 63 - 10, RECTS.rarm.left[1] + 40), [0, 0, 0, 0], "not on the inner side");
  assert.deepEqual(px(copy, RECTS.larm.left[0] + 10, RECTS.larm.left[1] + 40), [255, 0, 0, 255], "copy keeps the source");
  const moved = PT.apply(marked, { limbs: [{ from: "larm", to: "rarm", mode: "move" }] });
  assert.deepEqual(px(moved, RECTS.larm.left[0] + 10, RECTS.larm.left[1] + 40), [0, 0, 0, 0], "move clears the source");
  assert.deepEqual(px(moved, RECTS.rarm.right[0] + 53, RECTS.rarm.right[1] + 40), [255, 0, 0, 255]);
  const swapped = PT.apply(marked, { limbs: [{ from: "rarm", to: "larm", mode: "swap" }] });
  assert.deepEqual(px(swapped, RECTS.rarm.right[0] + 53, RECTS.rarm.right[1] + 40), [255, 0, 0, 255]);
  assert.deepEqual(px(swapped, RECTS.larm.left[0] + 10, RECTS.larm.left[1] + 40), [0, 0, 0, 0]);
});

test("trim clears exactly the band of the chosen faces; validate rejects bad values", () => {
  const out = PT.apply(gradient, { trim: [{ part: "torso", from: 0.5, to: 1, faces: ["front", "left"] }] });
  for (const face of ["front", "left"]) {
    const [x, y] = RECTS.torso[face];
    assert.deepEqual(px(out, x + 2, y + 63), px(gradient, x + 2, y + 63), `${face} row 63 stays`);
    assert.deepEqual(px(out, x + 2, y + 64), [0, 0, 0, 0], `${face} row 64 cleared`);
    assert.deepEqual(px(out, x + 2, y + 127), [0, 0, 0, 0], `${face} row 127 cleared`);
  }
  const [bx, by] = RECTS.torso.back;
  assert.deepEqual(px(out, bx + 2, by + 100), px(gradient, bx + 2, by + 100), "back is not in faces");

  const project = P.blank();
  project.images.a = "data:image/png;base64,AA==";
  P.addLayer(project, "shirt", { kind: "image", src: "img:a", anchor: "sheet", limbs: [{ from: "larm", to: "lleg", mode: "copy" }], shift: { rleg: 3, torso: 500 }, trim: [{ part: "larm", from: 0.8, to: 0.2 }] });
  const paths = P.validate(project).map(e => e.path).sort();
  assert.deepEqual(paths, ["sheets.shirt[0].limbs[0].to", "sheets.shirt[0].shift.rleg", "sheets.shirt[0].shift.torso", "sheets.shirt[0].trim[0].to"].sort());
});

test("in a layer: parts move before the base fills, and a part tool moved into R15 hidden rows is flagged", () => {
  const project = P.blank();
  project.rig = "r15";
  project.images.a = "data:image/png;base64,AA==";
  // Opaque only on the left arm's front, rows 0-4: nothing in the hidden rows (63, 110-111).
  const art = picture((d, o, x, y) => { const [rx, ry, w] = RECTS.larm.front; if (x >= rx && x < rx + w && y >= ry && y < ry + 5) d.set([9, 9, 9, 255], o); });
  const layer = P.addLayer(project, "shirt", { kind: "image", src: "img:a", anchor: "sheet", x: 0.5, y: 0.5, scale: 1, shift: { larm: 63 } });
  const images = { a: art };
  const sheets = compose.create().render(project, images);
  const [rx, ry] = RECTS.larm.front, at = (x, y) => Array.from(sheets.shirt.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));
  assert.deepEqual(at(rx + 1, ry + 63), [9, 9, 9, 255]);
  assert.deepEqual(at(rx + 1, ry), [0, 0, 0, 0]);
  const hit = checks.run(project, sheets, images).filter(r => r.code === "parttools-hidden-rows");
  assert.equal(hit.length, 1);
  assert.match(hit[0].message, /left arm \(rows 63-64\)/);
  layer.shift = { larm: 10 };
  assert.equal(checks.run(project, compose.create().render(project, images), images).filter(r => r.code === "parttools-hidden-rows").length, 0);
});

test("under a base colour, pixels the part tools cleared stay clear; other clear pixels still get the base", () => {
  const project = P.blank();
  project.images.a = "data:image/png;base64,AA==";
  // Opaque red on the whole left arm; the right arm and the legs are plain clear.
  const art = picture((d, o, x, y) => {
    const inArm = ["front", "back", "right", "left", "top", "bottom"].some(f => { const [rx, ry, w, h] = RECTS.larm[f]; return x >= rx && x < rx + w && y >= ry && y < ry + h; });
    if (inArm) d.set([200, 0, 0, 255], o);
  });
  P.addLayer(project, "shirt", { kind: "image", src: "img:a", anchor: "sheet", x: 0.5, y: 0.5, scale: 1, base: "#336699",
    limbs: [{ from: "larm", to: "rarm", mode: "move" }], trim: [{ part: "torso", from: 0, to: 0.5, faces: ["front"] }] });
  const sheets = compose.create().render(project, { a: art });
  const at = (x, y) => Array.from(sheets.shirt.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));
  const [ax, ay] = RECTS.larm.front, [rx, ry] = RECTS.rarm.front, [lx, ly] = RECTS.torso.back, [tx, ty] = RECTS.torso.front;
  assert.deepEqual(at(ax + 5, ay + 5), [0, 0, 0, 0], "the moved-away arm stays clear");
  assert.deepEqual(at(rx + 5, ry + 5), [200, 0, 0, 255], "the target arm shows the moved picture");
  assert.deepEqual(at(tx + 5, ty + 5), [0, 0, 0, 0], "the trimmed band stays clear");
  assert.deepEqual(at(lx + 20, ly + 20), [0x33, 0x66, 0x99, 255], "clear pixels no part tool touched still get the base");
});
