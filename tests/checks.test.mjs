// Run from the project folder: node --test tests/checks.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

for (const file of ["template", "fabric", "items", "outfit", "codes", "project", "compose", "checks", "zip", "png"]) await import(`../js/${file}.js`);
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
