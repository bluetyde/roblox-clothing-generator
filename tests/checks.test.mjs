// Run from the project folder: node --test tests/checks.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

for (const file of ["template", "fabric", "items", "outfit", "codes", "project", "compose", "piece", "checks", "zip", "png"]) await import(`../js/${file}.js`);
const { project: P, compose, checks, png } = globalThis.RCG;

const sheetsOf = (project, images) => compose.render(project, images);

test("a blank project gets the empty-sheet warning", () => {
  const project = P.blank(), results = checks.run(project, sheetsOf(project));
  const empty = results.filter(r => r.code === "empty" && r.level === "warn").map(r => r.sheet);
  assert.deepEqual(empty, ["shirt", "pants"]);
});

test("a picture crossing the R15 leg rows 0-19 gets the cut-row warning with the layer name", () => {
  const project = P.blank();
  project.rig = "r15";
  const solid = new Uint8ClampedArray(8 * 8 * 4).fill(255);
  const url = "data:image/png;base64," + Buffer.from(png.encode(solid, 8, 8, { deflate: deflateSync })).toString("base64");
  project.images.logo = url;
  // A square picture on the right leg's front: centre at 0.5 / 0.1, half the face wide, so it covers rows 0-~32.
  P.addLayer(project, "pants", { id: "L7", kind: "image", src: "img:logo", anchor: "rleg.front", x: 0.5, y: 0.1, scale: 0.5 });
  const images = { logo: { width: 8, height: 8, data: solid } };
  const hit = checks.run(project, sheetsOf(project, images), images).filter(r => r.code === "cut-rows");
  assert.equal(hit.length, 1);
  assert.equal(hit[0].level, "warn");
  assert.equal(hit[0].layer, "L7");
  assert.match(hit[0].message, /L7.*rows 0-19/);
  // The same picture on an R6 outfit is fine.
  project.rig = "r6";
  assert.equal(checks.run(project, sheetsOf(project, images), images).filter(r => r.code === "cut-rows").length, 0);
});

test("a clean example has no errors", () => {
  const project = P.fromJSON(readFileSync(new URL("../examples/varsity-letterman.rcg.json", import.meta.url), "utf8"));
  const results = checks.run(project, sheetsOf(project));
  assert.deepEqual(results.filter(r => r.level === "error"), []);
});

test("text and wrapped layers are checked by the pixels compose draws, not a guessed box", () => {
  const project = P.blank();
  project.rig = "r15";
  // Mid-chest text: clear of the torso's hidden rows 94-96. Wrapped text centred on row 95: crosses them.
  P.addLayer(project, "shirt", { id: "T1", kind: "text", text: "NORTH", font: "pixel", color: "#ffffff", anchor: "torso.front", x: 0.5, y: 0.45, size: 14 });
  P.addLayer(project, "shirt", { id: "T2", kind: "text", text: "LOW", font: "pixel", color: "#ffffff", anchor: "torso.wrap", x: 0.5, y: 95 / 128, size: 14 });
  assert.deepEqual(P.validate(project), []);
  const hits = checks.run(project, sheetsOf(project, {}), {}).filter(r => r.code === "cut-rows").map(r => r.layer);
  assert.deepEqual(hits, ["T2"]);
});

test("a colour outside the code sheet that fills a whole face is flagged as a missing 'not covered' code", () => {
  const { W, H, RECTS } = globalThis.RCG.template;
  // A made-up coded shirt: one code colour for a stripe, and an unknown brown filling the torso's bottom face.
  const data = new Uint8ClampedArray(W * H * 4);
  const fill = ([x0, y0, w, h], rgb) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([...rgb, 255], (y * W + x) * 4); };
  fill(RECTS.torso.front, [255, 0, 0]);
  fill(RECTS.torso.bottom, [0x4c, 0x45, 0x3c]);
  const images = { shirt: { width: W, height: H, data } };
  const run = sheetCodes => {
    const project = P.blank();
    project.images.shirt = "data:image/png;base64," + Buffer.from(png.encode(data, W, H, { deflate: deflateSync })).toString("base64");
    project.codeSheets = { s: { name: "test", tolerance: 0, others: "keep", codes: sheetCodes } };
    P.addLayer(project, "shirt", { id: "L1", kind: "image", src: "img:shirt", anchor: "sheet", codes: "s", base: "#808080" });
    return checks.run(project, sheetsOf(project, images), images).filter(r => r.code === "codes-face-fill");
  };
  const red = { color: "#ff0000", to: "black", opacity: 0.4 };
  const hit = run([red]);
  assert.equal(hit.length, 1);
  assert.equal(hit[0].level, "warn");
  assert.match(hit[0].message, /#4c453c .*torso bottom/);
  assert.equal(run([red, { color: "#4c453c", to: "hide", opacity: 1 }]).length, 0);
});

test("a picture with no code sheet whose flat key colour fills whole faces is flagged; a plain solid garment is not", () => {
  const { W, H, RECTS } = globalThis.RCG.template;
  // A made-up belt: cyan over every face except a black band across the torso front.
  const picture = rgb => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (const part of ["torso", "rarm", "larm"]) for (const [x0, y0, w, h] of Object.values(RECTS[part]))
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([...rgb, 255], (y * W + x) * 4);
    const [fx, fy, fw] = RECTS.torso.front;
    for (let y = fy + 100; y < fy + 110; y++) for (let x = fx; x < fx + fw; x++) data.set([0, 0, 0, 255], (y * W + x) * 4);
    return { width: W, height: H, data };
  };
  const run = (rgb, extra = {}) => {
    const project = P.blank(), pic = picture(rgb), images = { pic };
    project.images.pic = "data:image/png;base64," + Buffer.from(png.encode(pic.data, W, H, { deflate: deflateSync })).toString("base64");
    P.addLayer(project, "shirt", { id: "L1", kind: "image", src: "img:pic", anchor: "sheet", ...extra });
    return checks.run(project, sheetsOf(project, images), images).filter(r => r.code === "uncoded-face-fill");
  };
  const hit = run([0, 255, 255]);
  assert.equal(hit.length, 1);
  assert.equal(hit[0].level, "warn");
  assert.match(hit[0].message, /L1.*#00ffff.*torso back/);
  assert.equal(run([0xd8, 0xd4, 0xc8]).length, 0);                                   // an off-white tee: not a key colour
  assert.equal(run([0, 255, 255], { keyFills: [{ color: "#00ffff", fill: "#556b2f" }] }).length, 0);
});

// ---- Whole-sheet picture checks (js/piece.js): made-up pictures only ------------------------------------------------

const SQUARES = [[231, 74, 128, 128], [427, 74, 128, 128], [165, 74, 64, 128], [361, 74, 64, 128], [231, 8, 128, 64], [231, 204, 128, 64],
  [217, 355, 64, 128], [85, 355, 64, 128], [151, 355, 64, 128], [19, 355, 64, 128], [217, 289, 64, 64], [217, 485, 64, 64],
  [308, 355, 64, 128], [440, 355, 64, 128], [506, 355, 64, 128], [374, 355, 64, 128], [308, 289, 64, 64], [308, 485, 64, 64]];
// A 585x559 picture: `paint(x, y)` gives [r, g, b, a] for pixels inside the template squares, everything else is clear.
function sheetPicture(paint) {
  const d = new Uint8ClampedArray(585 * 559 * 4);
  for (const [x0, y0, w, h] of SQUARES) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const c = paint(x - x0, y - y0, x, y);
    if (c) d.set(c, (y * 585 + x) * 4);
  }
  return { width: 585, height: 559, data: d };
}
function pieceProject(pic, layerExtra = {}, codes = null) {
  const project = P.blank();
  project.images.pic = "data:image/png;base64," + Buffer.from(png.encode(pic.data, 585, 559, { deflate: deflateSync })).toString("base64");
  if (codes) project.codeSheets = { k: codes };
  P.addLayer(project, "shirt", { id: "L1", kind: "image", src: "img:pic", anchor: "sheet", ...(codes ? { codes: "k" } : {}), ...layerExtra });
  const images = { pic };
  return { results: () => checks.run(project, sheetsOf(project, images), images), project };
}
const PURPLE_HIDE = { name: "purple hide", tolerance: 0, others: "keep", codes: [{ color: "#b200ff", to: "hide", opacity: 1 }] };

test("a hidden key colour beside a clear strap warns for a missing base colour, and a base colour silences it", () => {
  // Purple everywhere (hidden by the code), except a diagonal strap on the torso front: black outlines, clear inside.
  const strap = (fx, fy, x, y) => {
    if (!(x >= 231 && x < 359 && y >= 74 && y < 202)) return [178, 0, 255, 255];
    const t = fx - fy;                                       // diagonal band, 20 px across
    return t >= 0 && t < 20 ? (t === 0 || t === 19 ? [0, 0, 0, 255] : [0, 0, 0, 0]) : [178, 0, 255, 255];
  };
  const pic = sheetPicture(strap);
  const hit = pieceProject(pic, {}, PURPLE_HIDE).results().filter(r => r.code === "base-missing");
  assert.equal(hit.length, 1);
  assert.equal(hit[0].level, "warn");
  assert.equal(hit[0].layer, "L1");
  assert.match(hit[0].message, /L1.*torso front.*Base colour/);
  assert.equal(pieceProject(pic, { base: "#556b2f" }, PURPLE_HIDE).results().filter(r => r.code === "base-missing").length, 0);
  // With no hide code, clear just means "not covered": no warning.
  assert.equal(pieceProject(pic, {}, { name: "none", tolerance: 0, others: "keep", codes: [] }).results().filter(r => r.code === "base-missing").length, 0);
});

test("a picture whose codes hide nearly everything gets the layer-empty warning", () => {
  const pic = sheetPicture((fx, fy, x, y) => (x === 240 && y >= 80 && y < 90 ? [0, 0, 0, 255] : [178, 0, 255, 255]));
  const hit = pieceProject(pic, {}, PURPLE_HIDE).results().filter(r => r.code === "layer-empty");
  assert.equal(hit.length, 1);
  assert.equal(hit[0].level, "warn");
  assert.match(hit[0].message, /L1.*purple hide/);
  // The same picture with a plain full-colour fill is not empty.
  assert.equal(pieceProject(sheetPicture(() => [10, 10, 10, 255])).results().filter(r => r.code === "layer-empty").length, 0);
});

test("a field of short vertical dashes gets the repeating-pattern note; random noise does not", () => {
  // 1 px wide dashes 5 px long, one every 4 px across and 8 px down, every second column shifted down by 4.
  const dashes = sheetPicture((fx, fy) => (fx % 4 === 1 && (fy + (fx % 8 === 1 ? 0 : 4)) % 8 < 5 ? [60, 40, 20, 255] : null));
  const one = pieceProject(dashes).results().filter(r => r.code === "repeating-pattern");
  assert.equal(one.length, 1);
  assert.equal(one[0].level, "info");
  assert.match(one[0].message, /L1.*repeating pattern/);
  let seed = 7;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const noise = sheetPicture(() => (rnd() < 0.3 ? [60, 40, 20, 255] : null));
  assert.equal(pieceProject(noise).results().filter(r => r.code === "repeating-pattern").length, 0);
});

test("a row of outlined colour swatches inside a leg square gets the maker-key warning; outside the squares or with 3 swatches it does not", () => {
  // Swatches 12x12, outlined in black (14 px pitch), at (x0, y0). The right leg's front square is x 217-281, y 355-483.
  const COLORS = [[255, 0, 255], [255, 0, 0], [0, 0, 255], [0, 255, 255], [0, 255, 0], [128, 128, 128]];
  const keyPicture = (x0, y0, count) => {
    const pic = { width: 585, height: 559, data: new Uint8ClampedArray(585 * 559 * 4) };
    for (let k = 0; k < count; k++) for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
      const edge = x === 0 || y === 0 || x === 13 || y === 13;
      pic.data.set(edge ? [0, 0, 0, 255] : [...COLORS[k], 255], ((y0 + y) * 585 + x0 + k * 14 + x) * 4);
    }
    return pic;
  };
  const run = pic => pieceProject(pic, {}).results().filter(r => r.code === "maker-key");
  const hit = run(keyPicture(220, 400, 6));
  assert.equal(hit.length, 1);
  assert.equal(hit[0].level, "warn");
  assert.match(hit[0].message, /L1.*shirt sheet has a row of 6 colour swatches inside the template squares at x 221-303, y 401-413/);
  assert.equal(run(keyPicture(20, 20, 6)).length, 0);       // outside all squares (top-left corner of the sheet)
  assert.equal(run(keyPicture(220, 400, 3)).length, 0);
  assert.equal(globalThis.RCG.piece.keyRows(keyPicture(20, 20, 6))[0].inFaces, 0);
  // pixel art: six such rows stacked in the square is a pattern, not a key
  const grid = keyPicture(220, 400, 6);
  for (let r = 1; r < 6; r++) for (let y = 0; y < 14; y++) grid.data.copyWithin(((400 + r * 16 + y) * 585 + 220) * 4, ((400 + y) * 585 + 220) * 4, ((400 + y) * 585 + 220 + 84) * 4);
  assert.equal(run(grid).length, 0);
});

test("a line colour 5 off a lime code gets the bright-unmapped warning naming the code; the exact code colour does not", () => {
  const LIME = { name: "lime sheet", tolerance: 0, others: "keep", codes: [{ color: "#b6ff00", to: "black", opacity: 0.08 }] };
  const lines = rgb => sheetPicture((fx, fy, x, y) => (x >= 231 && x < 359 && y >= 74 && y < 202 && fy % 4 === 0 ? [...rgb, 255] : null));
  const hit = pieceProject(lines([0xbb, 0xff, 0]), {}, LIME).results().filter(r => r.code === "codes-unmapped-bright");
  assert.equal(hit.length, 1);
  assert.equal(hit[0].level, "warn");
  assert.match(hit[0].message, /#bbff00 \([\d,]+ px\) is 5 away from the code #b6ff00, which draws black at 8%/);
  assert.equal(pieceProject(lines([0xb6, 0xff, 0]), {}, LIME).results().filter(r => r.code === "codes-unmapped-bright").length, 0);
});

// ---- Linked garment halves -----------------------------------------------------------------------------

const flat = (width, height, rgba) => { const d = new Uint8ClampedArray(width * height * 4); for (let i = 0; i < d.length; i += 4) d.set(rgba, i); return { width, height, data: d }; };

test("link: validate checks the text, and link, sync and unlink move the shared settings", () => {
  const project = P.blank();
  project.images.a = "data:image/png;base64,AA==";
  const top = P.addLayer(project, "shirt", { kind: "image", src: "img:a", base: "#336699", texture: "img:a", hidden: true });
  const bottom = P.addLayer(project, "pants", { kind: "image", src: "img:a", base: "#ffffff", opacity: 0.5 });
  P.linkLayers(project, top, bottom);
  assert.equal(top.link, bottom.link);
  assert.deepEqual(P.validate(project), []);
  assert.deepEqual([bottom.base, bottom.texture, bottom.hidden, bottom.opacity], ["#336699", "img:a", true, undefined]);
  top.base = "#112233"; P.syncLink(project, top);
  assert.equal(bottom.base, "#112233");
  bottom.link = "bad/text";
  assert.equal(P.validate(project).length, 1);
  bottom.link = top.link;
  P.unlink(project, bottom);
  assert.deepEqual([top.link, bottom.link], [undefined, undefined]);
});

test("link-differs fires when the halves' base colours differ and not when they match", () => {
  const project = P.blank();
  project.images.a = "data:image/png;base64,AA==";
  const top = P.addLayer(project, "shirt", { kind: "image", src: "img:a", base: "#336699", link: "g1" });
  const bottom = P.addLayer(project, "pants", { kind: "image", src: "img:a", base: "#336699", link: "g1" });
  const hits = () => checks.run(project, sheetsOf(project), {}).filter(r => r.code === "link-differs");
  assert.equal(hits().length, 0);
  bottom.base = "#996633";
  assert.equal(hits().length, 1);
  assert.match(hits()[0].message, /base/);
});

test("link-colour fires when wear darkens only the pants half, not when it covers both", () => {
  const project = P.blank();
  project.shading = false;
  project.images = { cloth: "data:image/png;base64,AA==", wear: "data:image/png;base64,AA==" };
  const images = { cloth: flat(585, 559, [200, 120, 40, 255]), wear: flat(585, 559, [0, 0, 0, 160]) };
  P.addLayer(project, "shirt", { kind: "image", src: "img:cloth", link: "g1" });
  P.addLayer(project, "pants", { kind: "image", src: "img:cloth", link: "g1" });
  const wearPants = P.addLayer(project, "pants", { kind: "image", src: "img:wear", clip: true });
  const hits = () => checks.run(project, sheetsOf(project, images), images).filter(r => r.code === "link-colour");
  assert.equal(hits().length, 1);
  assert.match(hits()[0].message, /shirt about #c87828, pants about #/);
  P.addLayer(project, "shirt", { kind: "image", src: "img:wear", clip: true });
  assert.equal(hits().length, 0);
  assert.ok(wearPants);
  // A maker's dark background outside the faces never shows on the body, so it must not count.
  const bg = flat(585, 559, [20, 20, 20, 255]);
  for (const part of ["torso", "rleg", "lleg"]) for (const [x, y, w, h] of Object.values(globalThis.RCG.template.RECTS[part]))
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) bg.data.set([200, 120, 40, 255], (j * 585 + i) * 4);
  project.images.clothbg = "data:image/png;base64,AA==";
  images.clothbg = bg;
  project.sheets.pants.find(l => l.link === "g1").src = "img:clothbg";
  assert.equal(hits().length, 0);
});
