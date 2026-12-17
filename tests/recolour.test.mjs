// Run from the project folder: node --test tests/recolour.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

for (const file of ["template", "fabric", "details", "items", "outfit", "codes", "recolour", "project", "compose", "checks"]) await import(`../js/${file}.js`);
const { project: P, compose, codes, recolour, checks } = globalThis.RCG;

// A picture as { width, height, data } from a list of [r, g, b, a] pixels, one row.
const row = pixels => ({ width: pixels.length, height: 1, data: Uint8ClampedArray.from(pixels.flat()) });
const px = (image, i) => [...image.data.subarray(i * 4, i * 4 + 4)];
const light = ([r, g, b]) => (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
const hue = ([r, g, b]) => { const d = Math.max(r, g, b) - Math.min(r, g, b); const h = Math.max(r, g, b) === r ? ((g - b) / d) % 6 : Math.max(r, g, b) === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };

test("shift: a known pixel gives a known output, and alpha never changes", () => {
  const image = row([[255, 0, 0, 200], [255, 0, 0, 255], [255, 0, 0, 255]]);
  const out = recolour.apply(image, [{ mode: "shift", hue: 120, lightness: -0.2, keepDark: 0 }]);
  // pure red: hue 0, saturation 1, lightness 0.5. Hue +120 and lightness 20% toward 0 (0.4) is (0, 204, 0).
  assert.deepEqual(px(out, 0), [0, 204, 0, 200]);
  const less = recolour.apply(image, [{ mode: "shift", saturation: -0.5, keepDark: 0 }]);
  assert.deepEqual(px(less, 1), [191, 64, 64, 255]);   // saturation 1 -> 0.5 at lightness 0.5
  assert.deepEqual([...image.data.slice(0, 4)], [255, 0, 0, 200], "the input is not changed");
});

test("tint: steps keep their order and the median lands on the target; outlines, greys, other hues and codes stay", () => {
  const dark = [102, 68, 34, 255], mid = [153, 102, 51, 255], lite = [204, 136, 68, 255];   // one tan hue, lightness 0.27, 0.4, 0.53
  const outline = [20, 12, 6, 255], silver = [150, 152, 150, 255], blue = [40, 80, 200, 255], code = [255, 0, 255, 255], clear = [153, 102, 51, 0];
  const image = row([dark, mid, lite, outline, silver, blue, code, clear]);
  const isCode = (r, g, b) => r === 255 && g === 0 && b === 255;
  const out = recolour.apply(image, [{ mode: "tint", to: "#808000", select: { color: "#996633", hue: 25 } }], isCode);
  const [d, m, l] = [px(out, 0), px(out, 1), px(out, 2)];
  assert.ok(light(d) < light(m) && light(m) < light(l), "shade order kept");
  assert.ok(Math.abs(light(m) - 0.25) < 0.01, `median lightness ${light(m)} should be near 0.25`);
  assert.ok(Math.abs(hue(m) - 60) < 2 && Math.abs(hue(l) - 60) < 2, "new hue");
  for (const i of [3, 4, 5, 6]) assert.deepEqual(px(out, i), px(image, i), `pixel ${i} stays`);
  assert.equal(out.data[31], 0, "alpha stays");
  assert.deepEqual(px(out, 7).slice(0, 3), [153, 102, 51], "a clear pixel is not touched");
});

test("tint without select changes the blue too; keepDark and keepGrey are settable", () => {
  const image = row([[40, 80, 200, 255], [30, 60, 150, 255], [20, 40, 100, 255], [150, 152, 150, 255]]);   // lightness 0.47, 0.35, 0.24, then a silver grey
  const all = recolour.apply(image, [{ mode: "tint", to: "#808000" }]);
  assert.ok(Math.abs(hue(px(all, 0)) - 60) < 2);
  assert.deepEqual(px(all, 3), px(image, 3), "a grey stays under the default keepGrey");
  const kept = recolour.apply(image, [{ mode: "tint", to: "#808000", keepDark: 0.3 }]);
  assert.deepEqual(px(kept, 2), px(image, 2), "darker than keepDark stays");
});

test("no recolour gives the same picture; compose draws it before the code sheet and keys the cache by it", () => {
  const image = row([[153, 102, 51, 255], [255, 0, 255, 255]]);
  assert.equal(recolour.apply(image, undefined), image);
  assert.equal(recolour.apply(image, []), image);
  const build = rec => {
    const project = P.blank();
    project.images = { a: "data:image/png;base64,AA==" };
    project.codeSheets = { s1: { name: "t", tolerance: 0, codes: [{ color: "#ff00ff", to: "white", opacity: 1 }] } };
    P.addLayer(project, "shirt", { kind: "image", src: "img:a", anchor: "sheet", codes: "s1", scale: 2 / 585, x: 11 / 585, y: 20.5 / 559, ...(rec ? { recolour: rec } : {}) });
    assert.deepEqual(P.validate(project), []);
    return compose.create().render(project, { a: image }).shirt;
  };
  const at = (data, x) => [...data.subarray(((20) * 585 + x) * 4, ((20) * 585 + x) * 4 + 4)];
  const plain = build(null), same = build([]), red = build([{ mode: "tint", to: "#c02020" }]);
  assert.deepEqual(same, plain);
  assert.deepEqual(at(plain, 10), [153, 102, 51, 255]);
  assert.notDeepEqual(at(red, 10), at(plain, 10));
  assert.ok(hue(at(red, 10)) < 5 || hue(at(red, 10)) > 355, "tan became red");
  assert.deepEqual(at(red, 11), [255, 255, 255, 255], "the code colour still turns white");
});

test("a whole-sheet tint counts only the template faces: a maker's background outside them does not move it", () => {
  // Faces tan at lightness 0.4; everything outside them a darker tan at 0.2 (more pixels than the faces). Tint to a blue
  // at lightness 0.6: the faces' median (0.4) must land on 0.6. Counting the outside too would put the faces at 0.7.
  const W = 585, H = 559, faces = codes.faceMask("pants"), data = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p++) data.set(faces[p] ? [153, 102, 51, 255] : [76, 51, 26, 255], p * 4);
  const project = P.blank();
  project.images = { a: "data:image/png;base64,AA==" };
  P.addLayer(project, "pants", { kind: "image", src: "img:a", anchor: "sheet", recolour: [{ mode: "tint", to: "#5c85d6" }] });
  assert.deepEqual(P.validate(project), []);
  const out = compose.create().render(project, { a: { width: W, height: H, data } }).pants;
  const at = (x, y) => [...out.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
  assert.ok(Math.abs(light(at(295, 138)) - 0.6) < 0.01, `face lightness ${light(at(295, 138))} should be 0.6`);
  assert.ok(Math.abs(hue(at(10, 10)) - 220) < 3, "the outside is still tinted");
});

test("validate names the field; check warns when a select matches nothing", () => {
  const project = P.blank();
  project.images = { a: "data:image/png;base64,AA==" };
  P.addLayer(project, "shirt", { kind: "image", src: "img:a", recolour: [{ mode: "tint" }, { mode: "shift", hue: 400 }, { mode: "fade" }, { mode: "shift", select: { color: "red" } }] });
  const paths = P.validate(project).map(e => e.path);
  for (const want of ["recolour[0].to", "recolour[1].hue", "recolour[2].mode", "recolour[3].select.color"]) assert.ok(paths.some(p => p.endsWith(want)), want);
  const ok = P.blank();
  ok.images = project.images;
  P.addLayer(ok, "shirt", { kind: "image", src: "img:a", recolour: [{ mode: "shift", hue: 30, select: { color: "#0000ff", hue: 20 } }] });
  assert.deepEqual(P.validate(ok), []);
  const run = img => checks.run(ok, null, { a: img }).filter(r => r.code === "recolour-no-match");
  assert.equal(run(row([[153, 102, 51, 255]])).length, 1);
  assert.equal(run(row([[40, 80, 200, 255]])).length, 0);
});

test("select by closeness in colour: every shade of the cloth changes, a leather strap of the same hue does not", () => {
  // Khaki cloth in three shades, then a rich brown leather pixel of nearly the same hue.
  const px = [[152, 136, 120], [110, 98, 86], [200, 186, 170], [90, 58, 36]];
  const image = { width: 4, height: 1, data: new Uint8ClampedArray(px.flatMap(c => [...c, 255])) };
  const out = RCG.recolour.apply(image, [{ mode: "tint", to: "#5b6236", select: { color: "#988878", chroma: 8 } }]).data;
  for (let i = 0; i < 3; i++) assert.ok(out[i * 4 + 1] > out[i * 4 + 2] + 10, `cloth shade ${i} turned olive`);
  assert.deepEqual([...out.subarray(12, 15)], [90, 58, 36]);   // the leather stays as it was
  const bad = []; RCG.recolour.validate({ sheets: { shirt: [{ id: "a", kind: "image", recolour: [{ mode: "shift", select: { color: "#988878", chroma: 0 } }] }], pants: [], tshirt: [] } }, (p, m) => bad.push(p));
  assert.ok(bad.some(p => /select\.chroma/.test(p)));
});
