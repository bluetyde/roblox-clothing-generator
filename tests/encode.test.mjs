// Run from the project folder: node --test tests/encode.test.mjs
// The browser half of the WebP check (real decoders) is tests/browser/webp-check.html.
import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";

for (const file of ["zip", "png", "webp"]) await import(`../js/${file}.js`);
const { png, webp } = globalThis.RCG;

// ---- helpers ----
function noise(w, h, alpha = true) {
  const out = new Uint8Array(w * h * 4);
  let s = 12345;
  for (let i = 0; i < out.length; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    out[i] = s >>> 24;
    if (!alpha && i % 4 === 3) out[i] = 255;
  }
  return out;
}

/** A flat-colour box (two colours, a darker stripe) rotated by `angle`, on a plain background. */
function boxFrame(w, h, angle, bg = [200, 220, 240, 255]) {
  const out = new Uint8Array(w * h * 4), c = Math.cos(angle), s = Math.sin(angle);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x - w / 2) * c + (y - h / 2) * s, v = -(x - w / 2) * s + (y - h / 2) * c;
      let px = bg;
      if (Math.abs(u) < w * 0.22 && Math.abs(v) < h * 0.34) px = v < -h * 0.12 ? [230, 60, 40, 255] : u > 0 ? [40, 90, 200, 255] : [250, 200, 30, 255];
      out.set(px, (y * w + x) * 4);
    }
  }
  return out;
}

// ---- a small VP8L decoder, enough for what the encoder writes (subtract green, colour cache, one prefix group) ----
const PLANE = "0,1,1,0,1,1,-1,1,0,2,2,0,1,2,-1,2,2,1,-2,1,2,2,-2,2,0,3,3,0,1,3,-1,3,3,1,-3,1,2,3,-2,3,3,2,-3,2,0,4,4,0,1,4,-1,4,4,1,-4,1,3,3,-3,3,2,4,-2,4,4,2,-4,2,0,5,3,4,-3,4,4,3,-4,3,5,0,1,5,-1,5,5,1,-5,1,2,5,-2,5,5,2,-5,2,4,4,-4,4,3,5,-3,5,5,3,-5,3,0,6,6,0,1,6,-1,6,6,1,-6,1,2,6,-2,6,6,2,-6,2,4,5,-4,5,5,4,-5,4,3,6,-3,6,6,3,-6,3,0,7,7,0,1,7,-1,7,5,5,-5,5,7,1,-7,1,4,6,-4,6,6,4,-6,4,2,7,-2,7,7,2,-7,2,3,7,-3,7,7,3,-7,3,5,6,-5,6,6,5,-6,5,8,0,4,7,-4,7,7,4,-7,4,8,1,8,2,6,6,-6,6,8,3,5,7,-5,7,7,5,-7,5,8,4,6,7,-6,7,7,6,-7,6,8,5,7,7,-7,7,8,6,8,7".split(",").map(Number);

function decodeVP8L(data) {
  let bit = 0;
  const read = n => { let v = 0; for (let i = 0; i < n; i++, bit++) v |= ((data[bit >> 3] >> (bit & 7)) & 1) << i; return v >>> 0; };
  assert.equal(read(8), 0x2f);
  const width = read(14) + 1, height = read(14) + 1, alpha = read(1);
  assert.equal(read(3), 0);
  let subGreen = false;
  while (read(1)) { assert.equal(read(2), 2, "only subtract green is expected"); subGreen = true; }
  const cb = read(1) ? read(4) : 0;
  assert.equal(read(1), 0, "one prefix group");
  const readCode = size => {
    const lens = new Uint8Array(size);
    if (read(1)) {
      const n = read(1) + 1, s0 = read(read(1) ? 8 : 1);
      lens[s0] = 1;
      if (n === 2) lens[read(8)] = 1;
    } else {
      const order = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], l7 = new Uint8Array(19);
      const num = read(4) + 4;
      for (let i = 0; i < num; i++) l7[order[i]] = read(3);
      const meta = makeDecoder(l7);
      let max = size;
      if (read(1)) max = 2 + read(2 + 2 * read(3));
      let prev = 8;
      for (let i = 0; i < size && max-- > 0;) {
        const s = meta();
        if (s < 16) { lens[i++] = s; if (s) prev = s; }
        else {
          const [value, count] = s === 16 ? [prev, 3 + read(2)] : s === 17 ? [0, 3 + read(3)] : [0, 11 + read(7)];
          for (let k = 0; k < count; k++) lens[i++] = value;
        }
      }
    }
    return makeDecoder(lens);
  };
  function makeDecoder(lens) {
    const count = new Int32Array(16), syms = [];
    for (const l of lens) count[l]++;
    count[0] = 0;
    for (let l = 1; l < 16; l++) for (let s = 0; s < lens.length; s++) if (lens[s] === l) syms.push(s);
    if (syms.length === 1) return () => syms[0];
    return () => {
      let code = 0, first = 0, index = 0;
      for (let l = 1; l < 16; l++) {
        code |= read(1);
        if (code - count[l] < first) return syms[index + code - first];
        index += count[l]; first += count[l]; first <<= 1; code <<= 1;
      }
      throw new Error("bad prefix code");
    };
  }
  const G = readCode(280 + (cb ? 1 << cb : 0)), R = readCode(256), B = readCode(256), A = readCode(256), D = readCode(40);
  const value = p => { if (p < 4) return p + 1; const e = (p - 2) >> 1; return ((2 + (p & 1)) << e) + read(e) + 1; };
  const px = new Uint32Array(width * height), cache = new Uint32Array(cb ? 1 << cb : 0);
  const put = (i, v) => { px[i] = v; if (cb) cache[Math.imul(v, 0x1e35a7bd) >>> (32 - cb)] = v; };
  for (let i = 0; i < px.length;) {
    const g = G();
    if (g < 256) { const r = R(), b = B(), a = A(); put(i++, ((a << 24) | (r << 16) | (g << 8) | b) >>> 0); }
    else if (g < 280) {
      const len = value(g - 256), code = value(D());
      let dist = code > 120 ? code - 120 : Math.max(1, PLANE[2 * code - 2] + PLANE[2 * code - 1] * width);
      assert.ok(dist <= i && i + len <= px.length, "backward reference in range");
      for (let k = 0; k < len; k++, i++) put(i, px[i - dist]);
    } else put(i++, cache[g - 280]);
  }
  const rgba = new Uint8Array(width * height * 4);
  px.forEach((v, i) => {
    const g = (v >>> 8) & 255;
    rgba[i * 4] = ((v >>> 16) + (subGreen ? g : 0)) & 255; rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = (v + (subGreen ? g : 0)) & 255; rgba[i * 4 + 3] = v >>> 24;
  });
  return { width, height, alpha, rgba };
}

/** Reads the RIFF structure strictly; returns the chunks and the decoded frames composited on the canvas. */
function readWebp(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const tag = at => String.fromCharCode(...bytes.subarray(at, at + 4));
  assert.equal(tag(0), "RIFF"); assert.equal(tag(8), "WEBP");
  assert.equal(view.getUint32(4, true), bytes.length - 8, "RIFF size");
  const chunks = [];
  for (let at = 12; at < bytes.length;) {
    const size = view.getUint32(at + 4, true);
    chunks.push({ type: tag(at), at: at + 8, size });
    at += 8 + size + (size & 1);
    assert.ok(at <= bytes.length, "chunk inside file");
  }
  return { chunks, view };
}

function decodeAnimation(bytes) {
  const { chunks, view } = readWebp(bytes);
  assert.deepEqual(chunks.slice(0, 2).map(c => c.type), ["VP8X", "ANIM"]);
  const x = chunks[0].at, flags = bytes[x];
  assert.ok(flags & 0x02, "animation flag");
  const W = (bytes[x + 4] | (bytes[x + 5] << 8) | (bytes[x + 6] << 16)) + 1, H = (bytes[x + 7] | (bytes[x + 8] << 8) | (bytes[x + 9] << 16)) + 1;
  const canvas = new Uint8Array(W * H * 4), out = [];
  for (const c of chunks.slice(2)) {
    assert.equal(c.type, "ANMF");
    const u24 = o => bytes[c.at + o] | (bytes[c.at + o + 1] << 8) | (bytes[c.at + o + 2] << 16);
    const fx = u24(0) * 2, fy = u24(3) * 2, fw = u24(6) + 1, fh = u24(9) + 1;
    assert.equal(bytes[c.at + 15], 2, "no blending, no disposal");
    assert.equal(String.fromCharCode(...bytes.subarray(c.at + 16, c.at + 20)), "VP8L");
    const size = view.getUint32(c.at + 20, true);
    assert.equal(c.size, 16 + 8 + size + (size & 1), "ANMF holds exactly one VP8L chunk");
    const img = decodeVP8L(bytes.subarray(c.at + 24, c.at + 24 + size));
    assert.deepEqual([img.width, img.height], [fw, fh]);
    assert.ok(fx + fw <= W && fy + fh <= H);
    for (let y = 0; y < fh; y++) canvas.set(img.rgba.subarray(y * fw * 4, (y + 1) * fw * 4), ((fy + y) * W + fx) * 4);
    out.push(canvas.slice());
  }
  return { W, H, flags, frames: out, chunks };
}

// ---- PNG ----
test("PNG: encode then decode returns the same bytes, with zlib and with stored blocks", () => {
  const w = 37, h = 29, rgba = noise(w, h);
  for (let i = 0; i < 40 * 4; i++) rgba[i] = i % 7; // a smooth stretch so other filters get used
  for (const deflate of [zlib.deflateSync, undefined]) {
    const bytes = png.encode(rgba, w, h, { deflate });
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const back = png.decode(bytes, { inflate: zlib.inflateSync });
    assert.deepEqual([back.width, back.height], [w, h]);
    assert.deepEqual(back.data, rgba);
  }
  const big = noise(300, 300), stored = png.encode(big, 300, 300); // > 65535 bytes: several stored blocks
  assert.deepEqual(png.decode(stored, { inflate: zlib.inflateSync }).data, big);
  assert.throws(() => png.decode(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]), { inflate: zlib.inflateSync }), /not a PNG/);
});

// ---- WebP ----
test("WebP still: structure is valid and our own decode gives back every byte", () => {
  const cases = [[1, 1, noise(1, 1)], [585, 559, boxFrame(585, 559, 0.4)], [67, 41, noise(67, 41)], [40, 30, noise(40, 30, false)]];
  const half = new Uint8Array(64 * 64 * 4); // flat shape with transparent surroundings (RGB kept under alpha 0)
  for (let i = 0; i < 64 * 64; i++) half.set(i % 64 < 32 ? [10, 20, 30, 0] : [255, 128, 0, 255], i * 4);
  cases.push([64, 64, half]);
  for (const [w, h, rgba] of cases) {
    const bytes = webp.encode(rgba, w, h);
    const { chunks } = readWebp(bytes);
    assert.deepEqual(chunks.map(c => c.type), ["VP8L"]);
    const img = decodeVP8L(bytes.subarray(chunks[0].at, chunks[0].at + chunks[0].size));
    assert.deepEqual([img.width, img.height], [w, h]);
    assert.deepEqual(img.rgba, rgba, `${w}x${h}`);
  }
});

test("WebP animation: VP8X flags, frame count, and playback reproduces the input frames", () => {
  const frames = [];
  for (let k = 0; k < 6; k++) frames.push(boxFrame(129, 97, k * 0.3));
  frames.push(frames[5].slice()); // an identical frame
  const bytes = webp.animate(frames, 129, 97, { durationMs: 100, loop: 3 });
  const a = decodeAnimation(bytes);
  assert.deepEqual([a.W, a.H], [129, 97]);
  assert.equal(a.flags & 0x12, 0x02, "animation flag set, alpha flag clear for opaque frames");
  assert.equal(a.frames.length, frames.length);
  a.frames.forEach((f, i) => assert.deepEqual(f, frames[i], `frame ${i}`));
  const anim = a.chunks[1];
  assert.equal(bytes[anim.at + 4] | (bytes[anim.at + 5] << 8), 3, "loop count");
  assert.equal(bytes[a.chunks[2].at + 12], 100, "duration");
  const withAlpha = webp.animate([noise(8, 8), noise(8, 8)], 8, 8);
  assert.ok(decodeAnimation(withAlpha).flags & 0x10, "alpha flag set");
});

test("WebP targets: 512x512 flat still under 60 KB; 36 frames under 2 MB and 10 s", () => {
  const still = webp.encode(boxFrame(512, 512, 0.5), 512, 512);
  console.log(`still: ${still.length} bytes`);
  assert.ok(still.length < 60 * 1024);
  const frames = Array.from({ length: 36 }, (_, k) => boxFrame(512, 512, (k * 2 * Math.PI) / 36));
  const t0 = performance.now(), bytes = webp.animate(frames, 512, 512), ms = performance.now() - t0;
  console.log(`36 frames: ${bytes.length} bytes, ${ms.toFixed(0)} ms`);
  assert.ok(bytes.length < 2 * 1024 * 1024);
  assert.ok(ms < 10000);
  const a = decodeAnimation(bytes);
  assert.equal(a.frames.length, 36);
  for (const i of [0, 17, 35]) assert.deepEqual(a.frames[i], frames[i], `frame ${i}`);
});

test("PNG decode: packed 4-bit palette with tRNS, and 1-bit grey with the Sub filter", () => {
  // A PNG from parts: IHDR, optional PLTE/tRNS, one IDAT of the given filtered rows (already packed).
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length), td = Buffer.concat([Buffer.from(type, "latin1"), Buffer.from(body)]);
    out.writeUInt32BE(body.length, 0); td.copy(out, 4); out.writeUInt32BE(zlib.crc32(td) >>> 0, 8 + body.length);
    return out;
  };
  const make = (w, h, depth, colour, rows, extra = []) => {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = colour;
    return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), ...extra,
      chunk("IDAT", zlib.deflateSync(Buffer.from(rows.flat()))), chunk("IEND", [])]));
  };
  const px = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
  // 3x2, 4 bits: row 0 indices 0,1,2 -> bytes 0x01, 0x20; row 1 indices 2,1,0 -> 0x21, 0x00. Index 1 is half see-through.
  const pal = make(3, 2, 4, 3, [[0, 0x01, 0x20], [0, 0x21, 0x00]],
    [chunk("PLTE", [255, 0, 0, 0, 255, 0, 0, 0, 255]), chunk("tRNS", [255, 128])]);
  const a = png.decode(pal, { inflate: zlib.inflateSync });
  assert.deepEqual([px(a, 0, 0), px(a, 1, 0), px(a, 2, 0), px(a, 0, 1)], [[255, 0, 0, 255], [0, 255, 0, 128], [0, 0, 255, 255], [0, 0, 255, 255]]);
  // 10x1, 1 bit grey, Sub filter: wanted bits 1011000011 -> bytes 0b10110000, 0b11000000. Sub stores each byte
  // minus the byte before it (bpp is 1 byte for packed rows): 0xB0, 0xC0 - 0xB0 = 0x10.
  const grey = png.decode(make(10, 1, 1, 0, [[1, 0xb0, 0x10]]), { inflate: zlib.inflateSync });
  assert.deepEqual(Array.from({ length: 10 }, (_, x) => px(grey, x, 0)[0]), [255, 0, 255, 255, 0, 0, 0, 0, 255, 255]);
});

test("PNG decode: interlaced (Adam7) gives the same pixels as the plain file", () => {
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length), td = Buffer.concat([Buffer.from(type, "latin1"), Buffer.from(body)]);
    out.writeUInt32BE(body.length, 0); td.copy(out, 4); out.writeUInt32BE(zlib.crc32(td) >>> 0, 8 + body.length);
    return out;
  };
  // Pass table from the PNG specification: first x, first y, x step, y step.
  const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  // Interlaced file. rowOf(px list) gives one pass row's bytes before filtering; each pass row uses Sub (even rows)
  // or Up from the row above in the same pass (odd rows), so a decoder that mixes up passes or rows fails.
  const interlaced = (w, h, depth, colour, rowOf, bpp, extra = []) => {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = colour; ihdr[12] = 1;
    const out = [];
    for (const [x0, y0, dx, dy] of passes) {
      const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
      if (pw <= 0 || ph <= 0) continue;
      let prev = null;
      for (let y = 0; y < ph; y++) {
        const cur = rowOf(Array.from({ length: pw }, (_, x) => [x0 + x * dx, y0 + y * dy])), type = y % 2 ? 2 : 1;
        out.push(type, ...cur.map((v, i) => (v - (type === 1 ? (i >= bpp ? cur[i - bpp] : 0) : prev[i])) & 255));
        prev = cur;
      }
    }
    return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), ...extra,
      chunk("IDAT", zlib.deflateSync(Buffer.from(out))), chunk("IEND", [])]));
  };
  // 8-bit RGBA, 11x7: every pass has a part row or column.
  const w = 11, h = 7, rgba = noise(w, h);
  const file = interlaced(w, h, 8, 6, pts => pts.flatMap(([x, y]) => [...rgba.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]), 4);
  const plain = png.decode(png.encode(rgba, w, h, { deflate: zlib.deflateSync }), { inflate: zlib.inflateSync });
  const got = png.decode(file, { inflate: zlib.inflateSync });
  assert.equal(got.width, w); assert.equal(got.height, h);
  assert.deepEqual(got.data, plain.data);
  assert.deepEqual(got.data, rgba);
  // 4-bit palette, 5x3: pass rows of odd width end in a half-used byte.
  const index = (x, y) => (x + 2 * y) % 4, colours = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]];
  const pack = pts => { const b = new Array(Math.ceil(pts.length / 2)).fill(0); pts.forEach(([x, y], i) => { b[i >> 1] |= index(x, y) << (i % 2 ? 0 : 4); }); return b; };
  const pal = png.decode(interlaced(5, 3, 4, 3, pack, 1, [chunk("PLTE", colours.flat())]), { inflate: zlib.inflateSync });
  for (let y = 0; y < 3; y++) for (let x = 0; x < 5; x++)
    assert.deepEqual([...pal.data.subarray((y * 5 + x) * 4, (y * 5 + x) * 4 + 4)], [...colours[index(x, y)], 255], `pixel ${x},${y}`);
});
