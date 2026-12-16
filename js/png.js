// PNG writer and reader (8-bit, non-interlaced). Deflate and inflate are passed in (Node: zlib), so this file
// needs no DOM and no Node modules; without a deflate function the writer stores uncompressed blocks.
(function (RCG) {
  "use strict";

  const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

  function adler32(bytes) {
    let a = 1, b = 0;
    for (let i = 0; i < bytes.length; i++) {
      a = (a + bytes[i]) % 65521;
      b = (b + a) % 65521;
    }
    return ((b << 16) | a) >>> 0;
  }

  /** zlib stream made of stored (uncompressed) deflate blocks. */
  function storedZlib(data) {
    const blocks = Math.max(1, Math.ceil(data.length / 65535));
    const out = new Uint8Array(2 + data.length + blocks * 5 + 4);
    out[0] = 0x78; out[1] = 0x01;
    let at = 2;
    for (let k = 0; k < blocks; k++) {
      const start = k * 65535, size = Math.min(65535, data.length - start);
      out[at++] = k === blocks - 1 ? 1 : 0;
      out[at++] = size & 255; out[at++] = size >> 8;
      out[at++] = ~size & 255; out[at++] = (~size >> 8) & 255;
      out.set(data.subarray(start, start + size), at);
      at += size;
    }
    const sum = adler32(data);
    out[at++] = sum >>> 24; out[at++] = (sum >>> 16) & 255; out[at++] = (sum >>> 8) & 255; out[at++] = sum & 255;
    return out;
  }

  function paeth(a, b, c) {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  }

  // Predicted byte for filter type 0 none, 1 sub, 2 up, 3 average, 4 paeth (4 bytes per pixel).
  function predict(type, cur, up, i) {
    const left = i >= 4 ? cur[i - 4] : 0, above = up ? up[i] : 0, corner = up && i >= 4 ? up[i - 4] : 0;
    return type === 1 ? left : type === 2 ? above : type === 3 ? (left + above) >> 1 : type === 4 ? paeth(left, above, corner) : 0;
  }

  function chunk(type, data) {
    const crc32 = RCG.crc32;
    if (!crc32) throw new Error("png: load js/zip.js first (it provides RCG.crc32)");
    const out = new Uint8Array(12 + data.length), body = new Uint8Array(4 + data.length);
    body.set([...type].map(c => c.charCodeAt(0)), 0);
    body.set(data, 4);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(body, 4);
    view.setUint32(8 + data.length, crc32(body));
    return out;
  }

  /** rgba: width*height*4 bytes -> PNG bytes (colour type 6, 8-bit). */
  function encode(rgba, width, height, { deflate } = {}) {
    const row = width * 4;
    if (rgba.length < row * height) throw new Error("png: pixel data too short");
    const raw = new Uint8Array((row + 1) * height), tries = [0, 1, 2, 4];
    for (let y = 0; y < height; y++) {
      const cur = rgba.subarray(y * row, (y + 1) * row), up = y ? rgba.subarray((y - 1) * row, y * row) : null;
      let bestType = 0, bestCost = Infinity;
      for (const type of tries) {
        let cost = 0;
        for (let i = 0; i < row && cost < bestCost; i++) {
          const v = (cur[i] - predict(type, cur, up, i)) & 255;
          cost += v < 128 ? v : 256 - v;
        }
        if (cost < bestCost) { bestCost = cost; bestType = type; }
      }
      raw[y * (row + 1)] = bestType;
      for (let i = 0; i < row; i++) raw[y * (row + 1) + 1 + i] = (cur[i] - predict(bestType, cur, up, i)) & 255;
    }
    const idat = deflate ? Uint8Array.from(deflate(raw)) : storedZlib(raw);
    const ihdr = new Uint8Array(13), view = new DataView(ihdr.buffer);
    view.setUint32(0, width); view.setUint32(4, height);
    ihdr.set([8, 6, 0, 0, 0], 8);
    const parts = [Uint8Array.from(SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  /** PNG bytes -> { width, height, data: RGBA }. inflate: zlib stream -> bytes (Node: zlib.inflateSync). */
  function decode(bytes, { inflate } = {}) {
    if (typeof inflate !== "function") throw new Error("png: decode needs an inflate function");
    if (SIGNATURE.some((v, i) => bytes[i] !== v)) throw new Error("png: not a PNG file");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let width = 0, height = 0, depth = 0, colour = -1, palette = null, trns = null;
    const idat = [];
    for (let at = 8; at + 8 <= bytes.length;) {
      const size = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      const body = bytes.subarray(at + 8, at + 8 + size);
      if (body.length < size) throw new Error("png: truncated file");
      if (type === "IHDR") {
        width = view.getUint32(at + 8); height = view.getUint32(at + 12);
        depth = body[8]; colour = body[9];
        if (body[12] !== 0) throw new Error("png: interlaced images are not supported");
      } else if (type === "PLTE") palette = body;
      else if (type === "tRNS") trns = body;
      else if (type === "IDAT") idat.push(body);
      else if (type === "IEND") break;
      at += 12 + size;
    }
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour];
    if (!channels) throw new Error(`png: colour type ${colour} is not supported`);
    // 8 bits per sample for every colour type; 1, 2 or 4 bits (packed, several pixels per byte) for grey and palette.
    const packed = depth === 1 || depth === 2 || depth === 4;
    if (!(depth === 8 || (packed && (colour === 0 || colour === 3)))) throw new Error(`png: bit depth ${depth} is not supported for colour type ${colour}`);
    if (colour === 3 && !palette) throw new Error("png: palette image without PLTE");
    const joined = new Uint8Array(idat.reduce((s, p) => s + p.length, 0));
    let off = 0;
    for (const p of idat) { joined.set(p, off); off += p.length; }
    const bpp = packed ? 1 : channels, line = Math.ceil((width * channels * depth) / 8);
    const raw = inflate(joined);
    if (raw.length < (line + 1) * height) throw new Error("png: image data too short");
    const lines = new Uint8Array(line * height);
    for (let y = 0; y < height; y++) {
      const type = raw[y * (line + 1)];
      if (type > 4) throw new Error(`png: bad filter type ${type}`);
      for (let i = 0; i < line; i++) {
        const x = raw[y * (line + 1) + 1 + i], o = y * line + i;
        const left = i >= bpp ? lines[o - bpp] : 0, above = y ? lines[o - line] : 0, corner = y && i >= bpp ? lines[o - line - bpp] : 0;
        const p = type === 1 ? left : type === 2 ? above : type === 3 ? (left + above) >> 1 : type === 4 ? paeth(left, above, corner) : 0;
        lines[o] = (x + p) & 255;
      }
    }
    // Packed rows are spread to one byte per pixel (the raw sample value), so the code below sees 8-bit samples.
    let rows = lines;
    if (packed) {
      rows = new Uint8Array(width * height);
      const mask = (1 << depth) - 1;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const bit = x * depth;
        rows[y * width + x] = (lines[y * line + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask;
      }
    }
    const greyScale = packed ? 255 / ((1 << depth) - 1) : 1;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0, n = width * height; i < n; i++) {
      const s = i * channels, d = i * 4;
      if (colour === 6) data.set(rows.subarray(s, s + 4), d);
      else if (colour === 2) {
        data[d] = rows[s]; data[d + 1] = rows[s + 1]; data[d + 2] = rows[s + 2];
        data[d + 3] = trns && trns.length >= 6 && trns[1] === rows[s] && trns[3] === rows[s + 1] && trns[5] === rows[s + 2] ? 0 : 255;
      } else if (colour === 0) {
        data[d] = data[d + 1] = data[d + 2] = Math.round(rows[s] * greyScale);
        data[d + 3] = trns && trns.length >= 2 && trns[1] === rows[s] ? 0 : 255;
      } else if (colour === 4) {
        data[d] = data[d + 1] = data[d + 2] = rows[s]; data[d + 3] = rows[s + 1];
      } else {
        const k = rows[s];
        if (k * 3 + 2 >= palette.length) throw new Error("png: palette index out of range");
        data[d] = palette[k * 3]; data[d + 1] = palette[k * 3 + 1]; data[d + 2] = palette[k * 3 + 2];
        data[d + 3] = trns && k < trns.length ? trns[k] : 255;
      }
    }
    return { width, height, data };
  }

  RCG.png = { encode, decode };
})(globalThis.RCG || (globalThis.RCG = {}));
