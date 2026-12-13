// Run from the project folder: node --test tests/unit.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

for (const file of ["template", "fabric", "items", "outfit", "preview", "zip"]) await import(`../js/${file}.js`);
const { template, outfit: O, items, makeKit, zip, crc32 } = globalThis.RCG;
const { W, H, RECTS, SURFACES, paint } = template;

test("the 18 template faces sit on the 585x559 sheet without overlapping", () => {
  const rects = [RECTS.torso, RECTS.rarm, RECTS.larm].flatMap(Object.values);
  assert.equal(rects.length, 18);
  assert.deepEqual(RECTS.torso.front, [231, 74, 128, 128]);
  for (const [i, [x, y, w, h]] of rects.entries()) {
    assert.ok(x >= 0 && y >= 0 && x + w <= W && y + h <= H);
    for (const [x2, y2, w2, h2] of rects.slice(i + 1)) assert.ok(x + w <= x2 || x2 + w2 <= x || y + h <= y2 || y2 + h2 <= y);
  }
});

test("neighbouring side faces meet on the body, so patterns carry across", () => {
  for (const f of [...SURFACES.shirt, ...SURFACES.pants].filter(s => s.side)) {
    const next = { front: "left", left: "back", back: "right", right: "front" }[f.face];
    const g = [...SURFACES.shirt, ...SURFACES.pants].find(s => s.part === f.part && s.face === next);
    const width = f.rect[2];
    assert.deepEqual(f.o.map((v, i) => v + f.u[i] * width), g.o, `${f.part} ${f.face} -> ${next}`);
  }
});

test("every garment paints something, only on its own garment's faces", () => {
  for (const item of items.filter(i => i.shade)) {
    const kit = makeKit(O.defaults(item), true);
    const data = paint(new Uint8ClampedArray(W * H * 4), item.garment, p => item.shade(p, kit), { samples: 1, parts: item.parts });
    const faces = SURFACES[item.garment].map(f => f.rect);
    let painted = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (!data[i]) continue;
      painted++;
      const x = ((i - 3) / 4) % W, y = Math.floor((i - 3) / 4 / W);
      assert.ok(faces.some(([fx, fy, w, h]) => x >= fx && x < fx + w && y >= fy && y < fy + h), `${item.id} at ${x},${y}`);
    }
    assert.ok(painted > 100, `${item.id} painted ${painted} pixels`);
  }
});

test("socks go under trousers, shoes over them; one-at-a-time sections swap", () => {
  const state = O.create();
  for (const id of ["kneesocks", "shorts"]) O.toggle(state, O.byId.get(id), true);
  assert.ok(!state.on.pants.has("jeans"));
  assert.deepEqual(O.stack(state, "pants").map(e => e.item.id), ["kneesocks", "shorts", "sneakers", "belt"]);
});

test("graphics go over a jacket unless tucked under it", () => {
  const state = O.create();
  O.toggle(state, O.byId.get("text"), true);
  const order = () => O.stack(state, "shirt").map(e => e.item.id);
  assert.deepEqual(order(), ["tee", "zipjacket", "text"]);
  O.setParam(state, O.byId.get("text"), "layer", "Under jacket");
  assert.deepEqual(order(), ["tee", "text", "zipjacket"]);
});

test("a saved outfit comes back, and junk in it is dropped", () => {
  const state = O.create();
  O.setParam(state, O.byId.get("tee"), "color", "#ff0000");
  const again = O.restore(JSON.parse(JSON.stringify(O.serialize(state))));
  assert.equal(O.params(again, O.byId.get("tee")).color, "#ff0000");
  const junk = O.restore({ skin: "red", on: { shirt: ["jeans", "nope", "tee"] }, params: { tee: { color: "url(x)" }, emblem: { shape: "?" } } });
  assert.deepEqual([...junk.on.shirt], ["tee"]);
  assert.deepEqual(junk.params, {});
  assert.equal(junk.skin, O.create().skin);
});

test("zip entries carry the right checksum and sizes", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const data = new TextEncoder().encode("hello");
  const bytes = Buffer.concat(zip([{ name: "a.txt", data }]));
  assert.equal(bytes.readUInt32LE(0), 0x04034b50);
  assert.equal(bytes.readUInt32LE(14), crc32(data));
  assert.equal(bytes.readUInt32LE(bytes.length - 22), 0x06054b50);
  assert.equal(bytes.readUInt16LE(bytes.length - 12), 1);
});
