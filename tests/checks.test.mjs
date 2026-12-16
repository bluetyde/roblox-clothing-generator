// Run from the project folder: node --test tests/checks.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

for (const file of ["template", "fabric", "items", "outfit", "project", "compose", "checks", "zip", "png"]) await import(`../js/${file}.js`);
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
