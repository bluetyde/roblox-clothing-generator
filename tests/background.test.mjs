// Run from the project folder: node --test tests/background.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";

for (const file of ["template", "fabric", "items", "outfit", "codes", "project", "compose", "piece", "checks", "font", "background", "zip", "png"]) await import(`../js/${file}.js`);
const { project: P, compose, checks, template, codes, png } = globalThis.RCG;
const { W, H, RECTS } = template;

// Made-up pictures: a solid colour, the size of the template or smaller.
const solid = (w, h, rgb) => { const data = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i); return { width: w, height: h, data }; };
const PIC = "data:image/png;base64,AAAA";

test("our background replaces the area outside the faces, keeps the faces and writes the credits", () => {
  const project = P.blank(), images = { a: solid(W, H, [200, 30, 30]) };
  project.images.a = PIC;
  P.addLayer(project, "shirt", { id: "L1", kind: "image", src: "img:a", anchor: "sheet" });
  const before = compose.render(project, images);
  const plain = P.clone(project);
  plain.background = { mode: "makers" };
  assert.deepEqual(compose.render(plain, images).shirt, before.shirt);   // no background: the old picture
  project.background = { mode: "own", color: "#112233" };
  project.credits = { a: "Made up by Tester" };
  assert.deepEqual(P.validate(project), []);
  const own = compose.render(project, images).shirt, face = codes.faceMask("shirt");
  const at = (x, y) => [...own.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
  assert.deepEqual(at(0, 0), [0x11, 0x22, 0x33, 255]);
  const [fx, fy] = RECTS.torso.front;
  assert.deepEqual(at(fx + 5, fy + 5), [...before.shirt.slice(((fy + 5) * W + fx + 5) * 4, ((fy + 5) * W + fx + 5) * 4 + 4)]);
  let ink = 0;
  for (let p = 0; p < W * H; p++) if (!face[p] && own[p * 4] === 255 && own[p * 4 + 1] === 255 && own[p * 4 + 2] === 255) ink++;
  assert.ok(ink > 50, `text pixels: ${ink}`);
});

test("checks name an uncredited layer and a single picture that covers the clothing", () => {
  const project = P.blank(), images = { a: solid(W, H, [200, 30, 30]), c: solid(8, 8, [30, 30, 200]) };
  Object.assign(project.images, { a: PIC, c: PIC });
  P.addLayer(project, "shirt", { id: "L1", kind: "image", src: "img:a", anchor: "sheet", link: "g1" });
  P.addLayer(project, "pants", { id: "L2", kind: "image", src: "img:a", anchor: "sheet", link: "g1" });
  P.addLayer(project, "shirt", { id: "L3", kind: "image", name: "small logo", src: "img:c", anchor: "torso.front", scale: 0.2 });
  project.background = { mode: "own" };
  project.credits = { a: "Made up by Tester" };
  assert.deepEqual(P.validate(project), []);
  const results = checks.run(project, compose.render(project, images), images);
  assert.deepEqual(results.filter(r => r.code === "credit-missing").map(r => r.layer), ["L3"]);
  assert.match(results.find(r => r.code === "credit-missing").message, /L3 'small logo' has no credit/);
  assert.deepEqual(results.filter(r => r.code === "one-piece").map(r => r.layer), ["L1"]);
  assert.equal(results.some(r => r.code === "outside-template"), false);
});

test("a picture background makes uniform blocks outside the faces and leaves the faces alone", () => {
  const photo = { width: 100, height: 80, data: new Uint8ClampedArray(100 * 80 * 4) };
  for (let i = 0; i < 100 * 80; i++) photo.data.set([(i % 100) * 2, Math.floor(i / 100) * 3, (i * 7) % 256, 255], i * 4);
  const project = P.blank(), images = { a: solid(W, H, [200, 30, 30]), p: photo };
  Object.assign(project.images, { a: PIC, p: PIC });
  P.addLayer(project, "shirt", { id: "L1", kind: "image", src: "img:a", anchor: "sheet" });
  project.background = { mode: "own", color: "#112233" };
  const plain = compose.render(project, images).shirt;
  project.background = { mode: "own", color: "#112233", pixel: 8, focus: [0.2, 0.2] };
  assert.deepEqual(compose.render(project, images).shirt, plain);   // no image: only the colour
  project.background.image = "img:p";
  assert.deepEqual(P.validate(project), []);
  const own = compose.render(project, images).shirt, px = (x, y) => [...own.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
  const block = (bx, by) => { const seen = new Set(); for (let y = by; y < by + 8; y++) for (let x = bx; x < bx + 8; x++) seen.add(px(x, y).join()); return seen; };
  assert.equal(block(504, 496).size, 1);   // free corner at the bottom right: one colour per 8x8 block
  assert.notDeepEqual([...block(504, 496)], [...block(512, 496)]);
  const [fx, fy] = RECTS.torso.front;
  assert.deepEqual(px(fx + 5, fy + 5), [...plain.slice(((fy + 5) * W + fx + 5) * 4, ((fy + 5) * W + fx + 5) * 4 + 4)]);
});

test("a PNG of a template-size picture stays under the worst-case bound and Roblox's 20 MB", () => {
  const noise = new Uint8Array(W * H * 4);
  let seed = 12345;
  for (let i = 0; i < noise.length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; noise[i] = seed >>> 24; }
  const bound = png.worstCaseSize(W, H);
  for (const bytes of [png.encode(noise, W, H), png.encode(noise, W, H, { deflate: deflateSync })]) assert.ok(bytes.length <= bound && bytes.length < png.ROBLOX_LIMIT, `${bytes.length} vs ${bound}`);
});
