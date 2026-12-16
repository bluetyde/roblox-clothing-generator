// Run from the project folder: node --test tests/cli.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

for (const file of ["zip", "png"]) await import(`../js/${file}.js`);
const { png } = globalThis.RCG;
const CLI = fileURLToPath(new URL("../tools/rcg.mjs", import.meta.url));
const EXAMPLE = fileURLToPath(new URL("../examples/street-hoodie.rcg.json", import.meta.url));
const golden = JSON.parse(readFileSync(new URL("./golden/cli.json", import.meta.url), "utf8"));

const run = args => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
const tmp = mkdtempSync(join(tmpdir(), "rcg-cli-"));
test.after(() => rmSync(tmp, { recursive: true, force: true }));

test("views.png of an example outfit on the R6 rig is the recorded picture", () => {
  const out = join(tmp, "views");
  const r = run(["render", EXAMPLE, "--out", out, "--views", "--rig", "r6"]);
  assert.equal(r.status, 0, r.stderr);
  const image = png.decode(new Uint8Array(readFileSync(join(out, "views.png"))), { inflate: inflateSync });
  assert.deepEqual([image.width, image.height], [golden.views.width, golden.views.height]);
  // Hash the decoded pixels, not the file: the file bytes depend on zlib's version.
  assert.equal(createHash("sha256").update(image.data).digest("hex"), golden.views.pixelsSha256);
});

test("a broken outfit exits 1 and says which layer and field", () => {
  const broken = join(tmp, "broken.rcg.json");
  const outfit = JSON.parse(readFileSync(EXAMPLE, "utf8"));
  outfit.sheets.shirt[0].item = "hoody";
  writeFileSync(broken, JSON.stringify(outfit));
  const r = run(["check", broken]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /sheets\.shirt\[0\]\.item \(layer L\d+\): unknown garment "hoody"/);
});

test("spin.webp is a looping animation of 36 frames under 2 MB", () => {
  const out = join(tmp, "spin");
  const r = run(["render", EXAMPLE, "--out", out, "--turntable", "--rig", "r6"]);
  assert.equal(r.status, 0, r.stderr);
  const bytes = readFileSync(join(out, "spin.webp"));
  assert.ok(bytes.length < 2 * 1024 * 1024, `${bytes.length} bytes`);
  assert.equal(bytes.toString("latin1", 0, 4), "RIFF");
  assert.equal(bytes.toString("latin1", 8, 12), "WEBP");
  let frames = 0, loop = null, flags = null;
  const durations = new Set();
  for (let at = 12; at + 8 <= bytes.length;) {
    const name = bytes.toString("latin1", at, at + 4), size = bytes.readUInt32LE(at + 4);
    if (name === "VP8X") flags = bytes[at + 8];
    if (name === "ANIM") loop = bytes.readUInt16LE(at + 8 + 4);
    if (name === "ANMF") { frames++; durations.add(bytes.readUIntLE(at + 8 + 12, 3)); }
    at += 8 + size + (size & 1);
  }
  assert.equal(frames, 36);
  assert.equal(flags & 0x02, 0x02, "animation flag");
  assert.equal(loop, 0, "loop count 0 = forever");
  assert.deepEqual([...durations], [83], "12 fps");
});

test("check --strict exits 1 on an outfit with a warning; plain check exits 0", () => {
  const blank = join(tmp, "blank.rcg.json");
  const outfit = JSON.parse(readFileSync(EXAMPLE, "utf8"));
  outfit.sheets = { shirt: [], pants: [], tshirt: [] };
  writeFileSync(blank, JSON.stringify(outfit));
  const plain = run(["check", blank]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stderr, /warning: Nothing is drawn on the shirt picture/);
  assert.equal(run(["check", blank, "--strict"]).status, 1);
});
