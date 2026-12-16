// Run from the project folder: node --test tests/codes.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync, inflateSync } from "node:zlib";

for (const file of ["template", "fabric", "details", "items", "outfit", "codes", "project", "compose", "zip", "png", "pdn"]) await import(`../js/${file}.js`);
const { project: P, compose, codes, png, pdn } = globalThis.RCG;
const W = 585, H = 559;

// A picture as { width, height, data } from rows of [r, g, b, a] pixels.
const picture = (width, height, pixels) => ({ width, height, data: Uint8ClampedArray.from(pixels.flat()) });
const at = (data, x, y) => [...data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];

test("code colours become black, white or kept, by tolerance and by what others does", () => {
  // A 585x559 opaque grey (128) picture is the base. The coded picture is 5x1 and sits at left 10, top 20, one picture pixel per sheet pixel.
  const grey = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(128) };
  for (let i = 3; i < grey.data.length; i += 4) grey.data[i] = 255;
  const coded = picture(5, 1, [
    [255, 0, 0, 255],   // A: code colour, black at 40%
    [0, 255, 0, 255],   // B: code colour, white at 20%
    [254, 0, 2, 255],   // near-miss of A: 1 and 2 away on two channels
    [0, 0, 255, 255],   // not in the sheet
    [255, 0, 0, 0],     // A's colour but alpha 0: stays clear
  ]);
  const compose1 = (tolerance, others) => {
    const sheet = { name: "t", tolerance, others, codes: [{ color: "#ff0000", to: "black", opacity: 0.4 }, { color: "#00ff00", to: "white", opacity: 0.2 }] };
    const project = P.blank();
    project.images = { base: "data:image/png;base64,AA==", dots: "data:image/png;base64,AA==" };
    project.codeSheets = { s1: sheet };
    P.addLayer(project, "shirt", { kind: "image", src: "img:base", anchor: "sheet", x: 0.5, y: 0.5, scale: 1 });
    P.addLayer(project, "shirt", { kind: "image", src: "img:dots", anchor: "sheet", codes: "s1", scale: 5 / W, x: (10 + 2.5) / W, y: (20 + 0.5) / H });
    assert.deepEqual(P.validate(project), []);
    assert.deepEqual(codes.unmapped(coded, sheet).map(c => c.color).sort(), tolerance ? ["#0000ff"] : ["#0000ff", "#fe0002"]);
    return compose.create().render(project, { base: grey, dots: coded }).shirt;
  };
  // Over grey 128 with source alpha a/255: result = s * a/255 + 128 * (1 - a/255).
  //   A: black alpha round(0.4 * 255) = 102 -> 0 * 0.4 + 128 * 0.6 = 76.8 -> 77
  //   B: white alpha round(0.2 * 255) = 51  -> 255 * 0.2 + 128 * 0.8 = 51 + 102.4 = 153.4 -> 153
  //   near-miss, tolerance 2: matches A -> 77.  Tolerance 0: no match; keep -> (254, 0, 2) unchanged, hide -> clear -> grey 128.
  //   unmapped blue: keep -> (0, 0, 255); hide -> grey 128.   alpha 0 pixel: always clear -> grey 128.
  const grey128 = [128, 128, 128, 255], row = (...px) => px.map(p => (p.length === 3 ? [...p, 255] : p));
  const expect = {
    "0 keep": row([77, 77, 77], [153, 153, 153], [254, 0, 2], [0, 0, 255], grey128),
    "0 hide": row([77, 77, 77], [153, 153, 153], grey128, grey128, grey128),
    "2 keep": row([77, 77, 77], [153, 153, 153], [77, 77, 77], [0, 0, 255], grey128),
    "2 hide": row([77, 77, 77], [153, 153, 153], [77, 77, 77], grey128, grey128),
  };
  for (const [name, want] of Object.entries(expect)) {
    const [tolerance, others] = name.split(" "), sheet = compose1(+tolerance, others);
    assert.deepEqual([0, 1, 2, 3, 4].map(i => at(sheet, 10 + i, 20)), want, name);
    assert.deepEqual([at(sheet, 9, 20), at(sheet, 15, 20), at(sheet, 12, 19), at(sheet, 12, 21)], Array(4).fill(grey128), `${name}: next to the picture`);
  }
});

test("a layered file's layers land on the sheet pixel for pixel", async () => {
  // Scattered pixels, the corners and a half-see-through one, in two layers of a 585x559 document.
  const rgba = new Uint8ClampedArray(W * H * 4), put = (x, y, p) => rgba.set(p, (y * W + x) * 4);
  put(0, 0, [200, 10, 20, 255]); put(584, 558, [1, 2, 3, 255]); put(300, 100, [255, 255, 0, 255]);
  put(301, 100, [0, 128, 255, 100]); put(17, 400, [9, 9, 9, 255]); put(500, 5, [250, 249, 248, 7]);
  const second = new Uint8ClampedArray(W * H * 4);
  second.set([40, 50, 60, 255], (200 * W + 200) * 4);
  const doc = { width: W, height: H, layers: [
    { name: "Scatter", visible: true, opacity: 255, blend: "Normal", width: W, height: H, rgba },
    { name: "Scatter", visible: false, opacity: 255, blend: "Linear Burn", width: W, height: H, rgba: second },
    { name: "Empty", visible: true, opacity: 255, blend: "Normal", width: W, height: H, rgba: new Uint8ClampedArray(W * H * 4) },
  ] };
  const out = pdn.toLayers(doc, "shirt", (px, w, h) => png.encode(px, w, h, { deflate: deflateSync }));
  assert.deepEqual(out.layers.map(l => [l.hidden, l.blend]), [[false, "normal"], [true, "normal"]]);
  assert.equal(out.warnings.length, 2);   // the unknown blend, the empty layer
  assert.deepEqual(Object.keys(out.images), ["scatter", "scatter-2"]);
  const project = P.blank(), pictures = {};
  Object.assign(project.images, out.images);
  for (const l of out.layers) P.addLayer(project, "shirt", l);
  project.sheets.shirt[1].hidden = false;
  for (const [key, url] of Object.entries(out.images)) pictures[key] = png.decode(new Uint8Array(Buffer.from(url.split(",")[1], "base64")), { inflate: inflateSync });
  assert.deepEqual(P.validate(project), []);
  const shirt = compose.create().render(project, pictures).shirt;
  // The second layer adds one opaque pixel on top; everything else is the first layer, byte for byte.
  const want = Uint8ClampedArray.from(rgba);
  want.set([40, 50, 60, 255], (200 * W + 200) * 4);
  assert.ok(Buffer.from(shirt).equals(Buffer.from(want)));
});

test("a layer naming a missing colour code sheet is an error, and sheets survive a file", () => {
  const project = P.blank();
  project.images.a = "data:image/png;base64,AA==";
  P.addLayer(project, "shirt", { kind: "image", src: "img:a", anchor: "sheet", codes: "nope" });
  const errors = P.validate(project);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].path, "sheets.shirt[0].codes");
  assert.match(errors[0].message, /no colour code sheet "nope"/);
  project.codeSheets = { nope: { name: "x", tolerance: 1, others: "hide", codes: [{ color: "#ff0000", to: "#00ff00", opacity: 0.5 }] } };
  assert.deepEqual(P.validate(project), []);
  assert.deepEqual(P.fromJSON(P.toJSON(project)).codeSheets, project.codeSheets);
  assert.deepEqual(P.clone(project).codeSheets, project.codeSheets);
});

test("a base colour fills the inside of the template faces, except where a code hides", () => {
  // A 585x559 coded picture on the shirt sheet, base #808080 (128). Torso front is a face; the sheet's top-left pixel (0, 0) is not.
  // Code A (red) -> black 40%, code B (green) -> hide. Pixel positions: A (300, 150), clear (301, 150), B (302, 150) are inside a face,
  // clear (0, 0) is outside every face.
  //   A:     black alpha round(0.4 * 255) = 102, over 128 -> 0 * 0.4 + 128 * 0.6 = 76.8 -> 77, opaque    -> [77, 77, 77, 255]
  //   clear: alpha 0, nothing to composite                       -> plain base                         -> [128, 128, 128, 255]
  //   clear outside every face: no base                          -> stays clear                        -> [0, 0, 0, 0]
  //   B:     hidden by its code, stays clear; the red fill under it shows -> the fill's own pixel (shaded, so compared with a render of the fill alone)
  const mask = codes.faceMask("shirt");
  assert.equal(mask[150 * W + 300], 1);
  assert.equal(mask[0], 0);
  const data = new Uint8ClampedArray(W * H * 4), put = (x, y, p) => data.set(p, (y * W + x) * 4);
  put(300, 150, [255, 0, 0, 255]); put(302, 150, [0, 255, 0, 255]);
  const coded = { width: W, height: H, data };
  const project = P.blank();
  project.images = { coat: "data:image/png;base64,AA==" };
  project.codeSheets = { s1: { name: "t", tolerance: 0, others: "keep", codes: [{ color: "#ff0000", to: "black", opacity: 0.4 }, { color: "#00ff00", to: "hide", opacity: 1 }] } };
  P.addLayer(project, "shirt", { kind: "fill", regions: ["torso"], color: "#ff0000", pattern: "Solid" });
  P.addLayer(project, "shirt", { kind: "image", src: "img:coat", anchor: "sheet", codes: "s1", base: "#808080", x: 0.5, y: 0.5, scale: 1 });
  assert.deepEqual(P.validate(project), []);
  const out = compose.create().render(project, { coat: coded }).shirt;
  assert.deepEqual(at(out, 300, 150), [77, 77, 77, 255]);
  assert.deepEqual(at(out, 301, 150), [128, 128, 128, 255]);
  assert.deepEqual(at(out, 0, 0), [0, 0, 0, 0]);
  // The fill alone (no coat layer) is what must show at B.
  const fillOnly = P.blank();
  fillOnly.sheets.shirt = project.sheets.shirt.slice(0, 1);
  assert.deepEqual(at(out, 302, 150), at(compose.create().render(fillOnly, {}).shirt, 302, 150));
  assert.equal(at(out, 302, 150)[3], 255);
});

test("a fabric texture under the base colour: multiply at half opacity, tiled, under codes", () => {
  // Base #808080 (128). Texture 2x2 at the sheet's top-left, multiply, opacity 0.5; backdrop = 128 + (128 * t - 128) * 0.5 * texture alpha.
  //   tex(0,0) white      -> 128 (multiplying by 1 changes nothing)
  //   tex(1,0) black      -> 64
  //   tex(0,1) [255,128,64] -> r 128, g 128 + (64.25 - 128) / 2 = 96.1 -> 96, b 128 + (32.13 - 128) / 2 = 80.1 -> 80
  //   tex(1,1) alpha 0    -> no texture here -> 128
  // The picture's 4x4 patch sits at x 300..303, y 150..153 (inside torso front); 300 and 150 are even, so tex(x % 2, y % 2).
  const data = new Uint8ClampedArray(W * H * 4), put = (x, y, p) => data.set(p, (y * W + x) * 4);
  put(300, 152, [255, 0, 0, 255]);   // code A: black at 50%: alpha 128 over backdrop 128 -> 0 * 0.502 + 128 * 0.498 = 63.75 -> 64
  put(301, 152, [0, 255, 0, 255]);   // code B: hide -> stays clear
  put(302, 152, [0, 0, 255, 255]);   // no code, opaque -> unchanged
  const sheetPicture = { width: W, height: H, data };
  const texture = picture(2, 2, [[255, 255, 255, 255], [0, 0, 0, 255], [255, 128, 64, 255], [0, 0, 0, 0]]);
  const project = P.blank();
  project.images = { coat: "data:image/png;base64,AA==", cloth: "data:image/png;base64,AA==" };
  project.codeSheets = { s1: { name: "t", tolerance: 0, others: "keep", codes: [{ color: "#ff0000", to: "black", opacity: 0.5 }, { color: "#00ff00", to: "hide", opacity: 1 }] } };
  const layer = P.addLayer(project, "shirt", { kind: "image", src: "img:coat", anchor: "sheet", codes: "s1", base: "#808080", texture: "img:cloth", textureBlend: "multiply", textureOpacity: 0.5, x: 0.5, y: 0.5, scale: 1 });
  assert.deepEqual(P.validate(project), []);
  const pictures = { coat: sheetPicture, cloth: texture };
  const out = compose.create().render(project, pictures).shirt;
  assert.deepEqual(at(out, 300, 150), [128, 128, 128, 255]);
  assert.deepEqual(at(out, 301, 150), [64, 64, 64, 255]);
  assert.deepEqual(at(out, 300, 151), [128, 96, 80, 255]);
  assert.deepEqual(at(out, 301, 151), [128, 128, 128, 255]);
  assert.deepEqual(at(out, 300, 152), [64, 64, 64, 255]);      // under the half-transparent code overlay
  assert.deepEqual(at(out, 301, 152), [0, 0, 0, 0]);           // hidden stays clear
  assert.deepEqual(at(out, 302, 152), [0, 0, 255, 255]);       // opaque picture pixel unchanged
  // Tiling repeats: the pixel two to the right and two down match the first tile.
  assert.deepEqual(at(out, 302, 150), at(out, 300, 150));
  assert.deepEqual(at(out, 303, 150), at(out, 301, 150));
  assert.deepEqual(at(out, 302, 151), at(out, 300, 151));
  assert.deepEqual(at(out, 303, 153), at(out, 301, 151));
  assert.deepEqual(at(out, 0, 0), [0, 0, 0, 0]);               // outside every face: no base, no texture
  // Changing the opacity repaints (cache signature).
  layer.textureOpacity = 1;
  assert.deepEqual(at(compose.create().render(project, pictures).shirt, 301, 150), [0, 0, 0, 255]);
  // Overlay and normal use their own formulas: normal at opacity 1 shows the texture itself.
  layer.textureBlend = "normal";
  assert.deepEqual(at(compose.create().render(project, pictures).shirt, 300, 151), [255, 128, 64, 255]);
  layer.textureBlend = "overlay";   // base 0.502 is above 0.5: 1 - 2 * (1 - b) * (1 - t); t = 0 -> 1 - 2 * 0.498 = 0.004 -> 1
  assert.deepEqual(at(compose.create().render(project, pictures).shirt, 301, 150), [1, 1, 1, 255]);
  // Validation: unknown picture, unknown blend, opacity out of range.
  layer.texture = "img:nope"; layer.textureBlend = "burn"; layer.textureOpacity = 2;
  assert.equal(P.validate(project).length, 3);
});
