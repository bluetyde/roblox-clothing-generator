// Lossless WebP (VP8L, RFC 9649) writer: still images and animations. Pure JS, no DOM, no Node modules.
// Uses: subtract-green transform, canonical length-limited Huffman codes, LZ77 with a hash chain
// (and 2D "plane" distance codes), and an optional colour cache. Animated frames are cropped to the
// changed rectangle and stored without blending, so playback reproduces the input frames exactly.
(function (RCG) {
  "use strict";

  // Distance code -> neighbour offset (xi, yi) pairs, RFC 9649 figure 20.
  const PLANE = "0,1,1,0,1,1,-1,1,0,2,2,0,1,2,-1,2,2,1,-2,1,2,2,-2,2,0,3,3,0,1,3,-1,3,3,1,-3,1,2,3,-2,3,3,2,-3,2,0,4,4,0,1,4,-1,4,4,1,-4,1,3,3,-3,3,2,4,-2,4,4,2,-4,2,0,5,3,4,-3,4,4,3,-4,3,5,0,1,5,-1,5,5,1,-5,1,2,5,-2,5,5,2,-5,2,4,4,-4,4,3,5,-3,5,5,3,-5,3,0,6,6,0,1,6,-1,6,6,1,-6,1,2,6,-2,6,6,2,-6,2,4,5,-4,5,5,4,-5,4,3,6,-3,6,6,3,-6,3,0,7,7,0,1,7,-1,7,5,5,-5,5,7,1,-7,1,4,6,-4,6,6,4,-6,4,2,7,-2,7,7,2,-7,2,3,7,-3,7,7,3,-7,3,5,6,-5,6,6,5,-6,5,8,0,4,7,-4,7,7,4,-7,4,8,1,8,2,6,6,-6,6,8,3,5,7,-5,7,7,5,-7,5,8,4,6,7,-6,7,7,6,-7,6,8,5,7,7,-7,7,8,6,8,7".split(",").map(Number);
  const CODE_LENGTH_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  const MAX_MATCH = 4096, HASH_BITS = 16, MAX_CHAIN = 32, GOOD_ENOUGH = 256;

  // ---- bit writer (LSB first) ----
  function bitWriter(capacity) {
    let buf = new Uint8Array(capacity), pos = 0, acc = 0, n = 0;
    return {
      put(v, bits) { // bits <= 24
        acc |= v << n;
        n += bits;
        while (n >= 8) {
          if (pos === buf.length) { const bigger = new Uint8Array(buf.length * 2); bigger.set(buf); buf = bigger; }
          buf[pos++] = acc & 255;
          acc >>>= 8;
          n -= 8;
        }
      },
      finish() {
        if (n > 0) this.put(0, 8 - n);
        return buf.subarray(0, pos);
      },
    };
  }

  // ---- Huffman ----
  /** Code lengths for the given symbol counts, none longer than limit. Unused symbols get 0. */
  function buildLengths(counts, size, limit) {
    const lens = new Uint8Array(size), syms = [];
    for (let i = 0; i < size; i++) if (counts[i] > 0) syms.push(i);
    if (syms.length === 0) return lens;
    if (syms.length === 1) { lens[syms[0]] = 1; return lens; }
    const m = syms.length;
    for (let min = 1; ; min *= 2) {
      const weight = new Float64Array(2 * m - 1), parent = new Int32Array(2 * m - 1);
      const order = syms.slice().sort((a, b) => Math.max(counts[a], min) - Math.max(counts[b], min) || a - b);
      for (let i = 0; i < m; i++) weight[i] = Math.max(counts[order[i]], min);
      let leaf = 0, node = m, next = m;
      const pick = () => (leaf < m && (node >= next || weight[leaf] <= weight[node]) ? leaf++ : node++);
      while (next < 2 * m - 1) {
        const a = pick(), b = pick();
        weight[next] = weight[a] + weight[b];
        parent[a] = parent[b] = next++;
      }
      const depth = new Uint8Array(2 * m - 1);
      let deepest = 0;
      for (let k = 2 * m - 3; k >= 0; k--) {
        depth[k] = depth[parent[k]] + 1;
        if (k < m && depth[k] > deepest) deepest = depth[k];
      }
      if (deepest <= limit) {
        for (let i = 0; i < m; i++) lens[order[i]] = depth[i];
        return lens;
      }
    }
  }

  /** Canonical codes, bit-reversed so they can be written LSB-first. */
  function canonical(lens) {
    const count = new Int32Array(17), next = new Int32Array(17), codes = new Uint16Array(lens.length);
    for (const l of lens) count[l]++;
    count[0] = 0;
    for (let l = 1, c = 0; l <= 16; l++) { c = (c + count[l - 1]) << 1; next[l] = c; }
    for (let s = 0; s < lens.length; s++) {
      const l = lens[s];
      if (!l) continue;
      let c = next[l]++, r = 0;
      for (let i = 0; i < l; i++) { r = (r << 1) | (c & 1); c >>= 1; }
      codes[s] = r;
    }
    return codes;
  }

  /** A prefix code for a histogram. A lone symbol costs zero bits per use. */
  function makeTable(counts, size) {
    const lens = buildLengths(counts, size, 15);
    let used = 0;
    for (let i = 0; i < size; i++) if (lens[i]) used++;
    return { size, lens, used, wl: used === 1 ? new Uint8Array(size) : lens, codes: canonical(lens) };
  }

  function writeTable(bw, t) {
    const syms = [];
    for (let i = 0; i < t.size; i++) if (t.lens[i]) syms.push(i);
    if (syms.length <= 2 && (syms.length === 0 || syms[syms.length - 1] < 256)) {
      bw.put(1, 1);
      if (syms.length === 0) { bw.put(0, 3); return; } // one symbol, 1 bit, symbol 0
      bw.put(syms.length - 1, 1);
      if (syms[0] < 2) { bw.put(0, 1); bw.put(syms[0], 1); } else { bw.put(1, 1); bw.put(syms[0], 8); }
      if (syms.length === 2) bw.put(syms[1], 8);
      return;
    }
    bw.put(0, 1);
    const tok = []; // [symbol, extra bit count, extra value]
    for (let i = 0; i < t.size;) {
      const v = t.lens[i];
      let run = 1;
      while (i + run < t.size && t.lens[i + run] === v) run++;
      let rem = run;
      if (v === 0) {
        while (rem >= 11) { const k = Math.min(rem, 138); tok.push([18, 7, k - 11]); rem -= k; }
        if (rem >= 3) { tok.push([17, 3, rem - 3]); rem = 0; }
        while (rem-- > 0) tok.push([0, 0, 0]);
      } else {
        tok.push([v, 0, 0]);
        rem--;
        while (rem >= 3) { const k = Math.min(rem, 6); tok.push([16, 2, k - 3]); rem -= k; }
        while (rem-- > 0) tok.push([v, 0, 0]);
      }
      i += run;
    }
    const hist = new Uint32Array(19);
    for (const [s] of tok) hist[s]++;
    const cl = makeTable(hist, 19), lens7 = buildLengths(hist, 19, 7);
    const wl = cl.used === 1 ? new Uint8Array(19) : lens7, codes = canonical(lens7);
    let num = 19;
    while (num > 4 && !lens7[CODE_LENGTH_ORDER[num - 1]]) num--;
    bw.put(num - 4, 4);
    for (let k = 0; k < num; k++) bw.put(lens7[CODE_LENGTH_ORDER[k]], 3);
    bw.put(0, 1); // read one length per symbol
    for (const [s, eb, ev] of tok) {
      if (wl[s]) bw.put(codes[s], wl[s]);
      if (eb) bw.put(ev, eb);
    }
  }

  // ---- LZ77 ----
  // Prefix coding of a value >= 1 (lengths and distance codes): returns the prefix code, sets EB/EV.
  let EB = 0, EV = 0;
  function prefix(v) {
    const d = v - 1;
    if (d < 4) { EB = 0; EV = 0; return d; }
    const hi = 31 - Math.clz32(d), second = (d >> (hi - 1)) & 1;
    EB = hi - 1;
    EV = d & ((1 << EB) - 1);
    return 2 * hi + second;
  }

  function matchLength(px, j, i, max) {
    let k = 0;
    while (k < max && px[j + k] === px[i + k]) k++;
    return k;
  }

  /** Greedy matching. Literal tokens have len 0; match tokens carry the final distance code. */
  function tokenize(px, w, h) {
    const n = w * h, head = new Int32Array(1 << HASH_BITS).fill(-1), prev = new Int32Array(n);
    const tokLen = new Uint16Array(n), tokDist = new Int32Array(n);
    const planeOf = new Map();
    for (let k = 0; k < 120; k++) {
      const dist = Math.max(1, PLANE[2 * k] + PLANE[2 * k + 1] * w);
      if (!planeOf.has(dist)) planeOf.set(dist, k + 1);
    }
    const hashAt = p => (Math.imul(px[p], 0x9e3779b1) ^ Math.imul(px[p + 1], 0x85ebca6b) ^ Math.imul(px[p + 2], 0xc2b2ae35)) >>> (32 - HASH_BITS);
    let nt = 0, i = 0;
    while (i < n) {
      let bestLen = 0, bestDist = 0;
      const max = Math.min(MAX_MATCH, n - i);
      if (max >= 3) {
        if (i >= 1 && px[i - 1] === px[i]) { bestLen = matchLength(px, i - 1, i, max); bestDist = 1; }
        if (i >= w && w > 1 && bestLen < max && px[i - w] === px[i]) {
          const len = matchLength(px, i - w, i, max);
          if (len > bestLen) { bestLen = len; bestDist = w; }
        }
        if (bestLen < GOOD_ENOUGH) {
          let j = head[hashAt(i)];
          for (let depth = 0; j >= 0 && depth < MAX_CHAIN; depth++, j = prev[j]) {
            if (px[j + bestLen] !== px[i + bestLen] && bestLen < max) continue;
            const len = matchLength(px, j, i, max);
            if (len > bestLen) { bestLen = len; bestDist = i - j; if (len >= GOOD_ENOUGH) break; }
          }
        }
        if (bestLen < 3 || (bestLen < 4 && bestDist > 2048)) bestLen = 0;
      }
      const step = bestLen || 1;
      if (bestLen) {
        tokLen[nt] = bestLen;
        tokDist[nt] = planeOf.get(bestDist) || bestDist + 120;
      }
      nt++;
      for (let p = i, end = i + step; p < end; p++) {
        if (p + 2 < n) { const hh = hashAt(p); prev[p] = head[hh]; head[hh] = p; }
      }
      i += step;
    }
    return { len: tokLen, dist: tokDist, nt };
  }

  const cacheKey = (v, shift) => Math.imul(v, 0x1e35a7bd) >>> shift;

  function histograms(px, tk, cb) {
    const g = new Uint32Array(280 + (cb ? 1 << cb : 0)), r = new Uint32Array(256), b = new Uint32Array(256), a = new Uint32Array(256), d = new Uint32Array(40);
    const cache = cb ? new Int32Array(1 << cb) : null, shift = 32 - cb;
    let extra = 0, p = 0;
    for (let t = 0; t < tk.nt; t++) {
      const L = tk.len[t];
      if (L === 0) {
        const v = px[p++];
        if (cb) {
          const k = cacheKey(v, shift);
          if (cache[k] === v) { g[280 + k]++; continue; }
          cache[k] = v;
        }
        g[(v >>> 8) & 255]++; r[(v >>> 16) & 255]++; b[v & 255]++; a[v >>> 24]++;
      } else {
        g[256 + prefix(L)]++; extra += EB;
        d[prefix(tk.dist[t])]++; extra += EB;
        if (cb) for (let q = p; q < p + L; q++) cache[cacheKey(px[q], shift)] = px[q];
        p += L;
      }
    }
    return { g, r, b, a, d, extra };
  }

  const costOf = (t, counts) => {
    let bits = t.used * 5;
    for (let i = 0; i < counts.length; i++) bits += counts[i] * t.wl[i];
    return bits;
  };

  function plan(px, tk, cb) {
    const hs = histograms(px, tk, cb);
    const tables = [makeTable(hs.g, hs.g.length), makeTable(hs.r, 256), makeTable(hs.b, 256), makeTable(hs.a, 256), makeTable(hs.d, 40)];
    const bits = hs.extra + costOf(tables[0], hs.g) + costOf(tables[1], hs.r) + costOf(tables[2], hs.b) + costOf(tables[3], hs.a) + costOf(tables[4], hs.d);
    return { cb, tables, bits };
  }

  // ---- one VP8L bitstream for the w x h rectangle at (x0, y0) of an RGBA canvas (stride in pixels) ----
  function vp8l(rgba, stride, x0, y0, w, h) {
    if (!(w >= 1 && h >= 1 && w <= 16384 && h <= 16384)) throw new Error("webp: size must be 1..16384");
    const n = w * h, px = new Int32Array(n);
    let alphaUsed = 0;
    for (let y = 0, o = 0; y < h; y++) {
      let s = ((y0 + y) * stride + x0) * 4;
      for (let x = 0; x < w; x++, s += 4, o++) {
        const g = rgba[s + 1], a = rgba[s + 3];
        if (a !== 255) alphaUsed = 1;
        px[o] = (a << 24) | (((rgba[s] - g) & 255) << 16) | (g << 8) | ((rgba[s + 2] - g) & 255); // subtract green
      }
    }
    const tk = tokenize(px, w, h);
    let best = null;
    for (const cb of [0, 6, 10]) {
      const c = plan(px, tk, cb);
      if (!best || c.bits < best.bits) best = c;
    }
    const cb = best.cb, tables = best.tables;
    const bw = bitWriter(Math.max(1024, n >> 2));
    bw.put(0x2f, 8);
    bw.put(w - 1, 14); bw.put(h - 1, 14); bw.put(alphaUsed, 1); bw.put(0, 3);
    bw.put(1, 1); bw.put(2, 2); // transform: subtract green
    bw.put(0, 1);               // no more transforms
    if (cb) { bw.put(1, 1); bw.put(cb, 4); } else bw.put(0, 1);
    bw.put(0, 1);               // a single prefix group
    for (const t of tables) writeTable(bw, t);
    const [G, R, B, A, D] = tables, cache = cb ? new Int32Array(1 << cb) : null, shift = 32 - cb;
    let p = 0;
    for (let t = 0; t < tk.nt; t++) {
      const L = tk.len[t];
      if (L === 0) {
        const v = px[p++];
        if (cb) {
          const k = cacheKey(v, shift);
          if (cache[k] === v) { const s = 280 + k; if (G.wl[s]) bw.put(G.codes[s], G.wl[s]); continue; }
          cache[k] = v;
        }
        let s = (v >>> 8) & 255;
        if (G.wl[s]) bw.put(G.codes[s], G.wl[s]);
        s = (v >>> 16) & 255; if (R.wl[s]) bw.put(R.codes[s], R.wl[s]);
        s = v & 255; if (B.wl[s]) bw.put(B.codes[s], B.wl[s]);
        s = v >>> 24; if (A.wl[s]) bw.put(A.codes[s], A.wl[s]);
      } else {
        let s = 256 + prefix(L);
        if (G.wl[s]) bw.put(G.codes[s], G.wl[s]);
        if (EB) bw.put(EV, EB);
        s = prefix(tk.dist[t]);
        if (D.wl[s]) bw.put(D.codes[s], D.wl[s]);
        if (EB) bw.put(EV, EB);
        if (cb) for (let q = p; q < p + L; q++) cache[cacheKey(px[q], shift)] = px[q];
        p += L;
      }
    }
    return { data: bw.finish(), alpha: alphaUsed };
  }

  // ---- RIFF ----
  const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const u24 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255];
  const tag = (s) => [...s].map(c => c.charCodeAt(0));
  function chunk(name, payload) {
    const pad = payload.length & 1, out = new Uint8Array(8 + payload.length + pad);
    out.set(tag(name), 0); out.set(u32(payload.length), 4); out.set(payload, 8);
    return out;
  }
  function concat(parts) {
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  function riff(body) {
    return concat([new Uint8Array([...tag("RIFF"), ...u32(4 + body.reduce((s, p) => s + p.length, 0)), ...tag("WEBP")]), ...body]);
  }

  /** rgba: Uint8Array/Uint8ClampedArray of width*height*4 -> still lossless WebP bytes. */
  function encode(rgba, width, height) {
    if (rgba.length < width * height * 4) throw new Error("webp: pixel data too short");
    return riff([chunk("VP8L", vp8l(rgba, width, 0, 0, width, height).data)]);
  }

  /** frames: array of RGBA buffers, all width*height*4. Returns an animated lossless WebP. */
  function animate(frames, width, height, { durationMs = 83, loop = 0, background = [0, 0, 0, 0] } = {}) {
    if (!frames.length) throw new Error("webp: no frames");
    const len = width * height;
    const asWords = f => {
      if (f.length < len * 4) throw new Error("webp: frame data too short");
      return f.byteOffset % 4 === 0 ? new Uint32Array(f.buffer, f.byteOffset, len) : new Uint32Array(Uint8Array.from(f.subarray(0, len * 4)).buffer);
    };
    const parts = [], anyAlpha = frames.some(f => { for (let i = 3; i < len * 4; i += 4) if (f[i] !== 255) return true; return false; });
    let before = null;
    for (let k = 0; k < frames.length; k++) {
      const now = asWords(frames[k]);
      let x0 = 0, y0 = 0, x1 = width - 1, y1 = height - 1;
      if (before) {
        x0 = width; y0 = height; x1 = -1; y1 = -1;
        for (let y = 0, o = 0; y < height; y++) {
          for (let x = 0; x < width; x++, o++) {
            if (now[o] !== before[o]) {
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
              if (y < y0) y0 = y;
              y1 = y;
            }
          }
        }
        if (x1 < 0) { x0 = x1 = y0 = y1 = 0; } // identical frame: a 1x1 rewrite of one pixel
        x0 &= ~1; y0 &= ~1; // frame offsets are stored halved
      }
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      const frame = vp8l(frames[k], width, x0, y0, w, h);
      const head = new Uint8Array([...u24(x0 / 2), ...u24(y0 / 2), ...u24(w - 1), ...u24(h - 1), ...u24(durationMs), 2]); // no blend, no dispose
      parts.push(chunk("ANMF", concat([head, chunk("VP8L", frame.data)])));
      before = now;
    }
    const vp8x = new Uint8Array([0x02 | (anyAlpha ? 0x10 : 0), 0, 0, 0, ...u24(width - 1), ...u24(height - 1)]);
    const anim = new Uint8Array([background[2], background[1], background[0], background[3], loop & 255, (loop >> 8) & 255]);
    return riff([chunk("VP8X", vp8x), chunk("ANIM", anim), ...parts]);
  }

  RCG.webp = { encode, animate };
})(globalThis.RCG || (globalThis.RCG = {}));
