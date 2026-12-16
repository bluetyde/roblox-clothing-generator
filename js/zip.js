// A minimal .zip writer (stored, not compressed: PNGs don't shrink anyway) and a .zip reader. No DOM here.
//
// Reading works on a random-access source, so a 2 GB file is never loaded whole:
//   const source = RCG.zip.fromBlob(file);                     // or RCG.zip.fromBytes(u8), or { size, readAt(offset, length) }
//   const entries = await RCG.zip.list(source);                // reads the central directory only
//   const bytes = await RCG.zip.extract(source, entries[0], { inflateRaw });   // one entry, CRC-32 checked
// inflateRaw(bytes, maxBytes) -> bytes (or a promise): Node zlib.inflateRawSync(b, { maxOutputLength }),
// a page RCG.zip.streamInflate. It must not return more than maxBytes. Zip64, encrypted entries, methods other
// than stored (0) and deflate (8), and entries over 64 MiB give a ZipError with a clear message.
(function (RCG) {
  "use strict";

  const TABLE = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let c = 0xffffffff;
    for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // Little-endian fields given as [value, byte count] pairs.
  function record(fields) {
    const out = new Uint8Array(fields.reduce((n, f) => n + f[1], 0));
    let at = 0;
    for (const [value, size] of fields) for (let i = 0; i < size; i++) out[at++] = (value >>> (8 * i)) & 255;
    return out;
  }

  /** files: [{ name, data: Uint8Array }] -> the .zip as a list of byte chunks (ready for a Blob). */
  function zip(files) {
    const body = [], directory = [];
    let offset = 0;
    for (const { name, data } of files) {
      const path = new TextEncoder().encode(name), crc = crc32(data);
      // version, UTF-8 names, stored, time, date (1980-01-01), crc, sizes, name length, extra length
      const shared = [[20, 2], [0x0800, 2], [0, 2], [0, 2], [33, 2], [crc, 4], [data.length, 4], [data.length, 4], [path.length, 2], [0, 2]];
      const local = record([[0x04034b50, 4], ...shared]);
      body.push(local, path, data);
      directory.push(record([[0x02014b50, 4], [20, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), path);
      offset += local.length + path.length + data.length;
    }
    const size = directory.reduce((n, c) => n + c.length, 0);
    const end = record([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2]]);
    return [...body, ...directory, end];
  }

  // ---- Reading ---------------------------------------------------------------------------------------------

  class ZipError extends Error {}
  const fail = text => { throw new ZipError(text); };
  const MAX_ENTRY = 64 * 1024 * 1024;
  const MAX_DIRECTORY = 256 * 1024 * 1024;
  const METHODS = { 0: "stored", 8: "deflate" };

  // Code page 437 for bytes 128 to 255 (names without the UTF-8 flag are in it, by the zip standard).
  const CP437 = [
    0xc7, 0xfc, 0xe9, 0xe2, 0xe4, 0xe0, 0xe5, 0xe7, 0xea, 0xeb, 0xe8, 0xef, 0xee, 0xec, 0xc4, 0xc5,
    0xc9, 0xe6, 0xc6, 0xf4, 0xf6, 0xf2, 0xfb, 0xf9, 0xff, 0xd6, 0xdc, 0xa2, 0xa3, 0xa5, 0x20a7, 0x192,
    0xe1, 0xed, 0xf3, 0xfa, 0xf1, 0xd1, 0xaa, 0xba, 0xbf, 0x2310, 0xac, 0xbd, 0xbc, 0xa1, 0xab, 0xbb,
    0x2591, 0x2592, 0x2593, 0x2502, 0x2524, 0x2561, 0x2562, 0x2556, 0x2555, 0x2563, 0x2551, 0x2557, 0x255d, 0x255c, 0x255b, 0x2510,
    0x2514, 0x2534, 0x252c, 0x251c, 0x2500, 0x253c, 0x255e, 0x255f, 0x255a, 0x2554, 0x2569, 0x2566, 0x2560, 0x2550, 0x256c, 0x2567,
    0x2568, 0x2564, 0x2565, 0x2559, 0x2558, 0x2552, 0x2553, 0x256b, 0x256a, 0x2518, 0x250c, 0x2588, 0x2584, 0x258c, 0x2590, 0x2580,
    0x3b1, 0xdf, 0x393, 0x3c0, 0x3a3, 0x3c3, 0xb5, 0x3c4, 0x3a6, 0x398, 0x3a9, 0x3b4, 0x221e, 0x3c6, 0x3b5, 0x2229,
    0x2261, 0xb1, 0x2265, 0x2264, 0x2320, 0x2321, 0xf7, 0x2248, 0xb0, 0x2219, 0xb7, 0x221a, 0x207f, 0xb2, 0x25a0, 0xa0,
  ];
  function decodeName(bytes, utf8) {
    if (utf8) return new TextDecoder("utf-8").decode(bytes);
    let out = "";
    for (const b of bytes) out += String.fromCharCode(b < 128 ? b : CP437[b - 128]);
    return out;
  }

  /** A source over a byte array. */
  const fromBytes = bytes => ({ size: bytes.length, readAt: async (offset, length) => bytes.subarray(offset, offset + length) });
  /** A source over a Blob or File: only the slices asked for are read. */
  const fromBlob = blob => ({ size: blob.size, readAt: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()) });

  async function readExact(source, offset, length, what) {
    const bytes = await source.readAt(offset, length);
    if (bytes.length < length) fail(`This file ends too early (reading ${what}), so it is cut short or damaged.`);
    return bytes;
  }

  /**
   * The files of a .zip, from its central directory only (directory entries are left out):
   * [{ name, size, compressedSize, method, crc, offset, flags, encrypted, zip64 }]. `size` is the unpacked size.
   */
  async function list(source) {
    const size = source.size;
    if (!(size >= 22)) fail("This file is too small to be a .zip file.");
    const tailLength = Math.min(size, 22 + 65535), tail = await readExact(source, size - tailLength, tailLength, "the end of the file");
    const tv = new DataView(tail.buffer, tail.byteOffset, tail.length);
    let end = -1;
    for (let i = tailLength - 22; i >= 0; i--) {
      if (tv.getUint32(i, true) === 0x06054b50 && i + 22 + tv.getUint16(i + 20, true) <= tailLength) { end = i; break; }
    }
    if (end < 0) fail("This is not a .zip file: it has no end-of-directory record.");
    if (end >= 20 && tv.getUint32(end - 20, true) === 0x07064b50) fail("This .zip uses Zip64 (a very large archive), which is not supported.");
    const disk = tv.getUint16(end + 4, true), diskWithDirectory = tv.getUint16(end + 6, true);
    const count = tv.getUint16(end + 10, true), directorySize = tv.getUint32(end + 12, true), directoryOffset = tv.getUint32(end + 16, true);
    if (directorySize === 0xffffffff || directoryOffset === 0xffffffff) fail("This .zip uses Zip64 (a very large archive), which is not supported.");
    if (disk !== 0 || diskWithDirectory !== 0) fail("This .zip is one part of a split archive, which is not supported.");
    if (directorySize > MAX_DIRECTORY || directoryOffset + directorySize > size) fail("This .zip has a damaged directory (it points outside the file).");
    const dir = await readExact(source, directoryOffset, directorySize, "the file list"), dv = new DataView(dir.buffer, dir.byteOffset, dir.length);
    const entries = [];
    let at = 0;
    for (let k = 0; k < count; k++) {
      if (at + 46 > dir.length || dv.getUint32(at, true) !== 0x02014b50) fail("This .zip has a damaged file list.");
      const flags = dv.getUint16(at + 8, true), nameLength = dv.getUint16(at + 28, true), extraLength = dv.getUint16(at + 30, true), commentLength = dv.getUint16(at + 32, true);
      if (at + 46 + nameLength + extraLength + commentLength > dir.length) fail("This .zip has a damaged file list.");
      const name = decodeName(dir.subarray(at + 46, at + 46 + nameLength), !!(flags & 0x800));
      const entry = {
        name, size: dv.getUint32(at + 24, true), compressedSize: dv.getUint32(at + 20, true), method: dv.getUint16(at + 10, true),
        crc: dv.getUint32(at + 16, true), offset: dv.getUint32(at + 42, true), flags, encrypted: !!(flags & 0x41), zip64: false,
      };
      entry.zip64 = entry.size === 0xffffffff || entry.compressedSize === 0xffffffff || entry.offset === 0xffffffff;
      if (!name.endsWith("/")) entries.push(entry);
      at += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  }

  /**
   * The unpacked bytes of one entry from list(). Checks the CRC-32. `inflateRaw(bytes, maxBytes)` is needed for
   * deflated entries. An entry over `maxBytes` (default 64 MiB) is refused from its declared size, and unpacking stops
   * if the data runs past that size.
   */
  async function extract(source, entry, { inflateRaw, maxBytes = MAX_ENTRY } = {}) {
    const name = entry.name;
    if (entry.encrypted) fail(`"${name}" is encrypted (password protected), which is not supported.`);
    if (entry.zip64) fail(`"${name}" uses Zip64 (a very large file), which is not supported.`);
    if (!(entry.method in METHODS)) fail(`"${name}" uses compression method ${entry.method}, which is not supported (only stored and deflate are).`);
    if (entry.size > maxBytes) fail(`"${name}" is ${entry.size} bytes unpacked, over the limit of ${maxBytes} bytes.`);
    if (entry.compressedSize > maxBytes + 65536) fail(`"${name}" is ${entry.compressedSize} bytes packed, over the limit of ${maxBytes} bytes.`);
    const local = await readExact(source, entry.offset, 30, `the header of "${name}"`), lv = new DataView(local.buffer, local.byteOffset, local.length);
    if (lv.getUint32(0, true) !== 0x04034b50) fail(`The header of "${name}" is not where the file list says, so the .zip is damaged.`);
    const start = entry.offset + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
    if (start + entry.compressedSize > source.size) fail(`"${name}" runs past the end of the file, so the .zip is cut short or damaged.`);
    const packed = await readExact(source, start, entry.compressedSize, `"${name}"`);
    let out;
    if (entry.method === 0) {
      if (entry.compressedSize !== entry.size) fail(`"${name}" is stored but its two sizes differ, so the .zip is damaged.`);
      out = packed;
    } else {
      if (typeof inflateRaw !== "function") throw new Error("zip: extract needs an inflateRaw function for deflated entries");
      try { out = await inflateRaw(packed, entry.size); } catch (e) {
        if (e instanceof ZipError) throw e;
        if (e && e.code === "ERR_BUFFER_TOO_LARGE") fail(`"${name}" unpacks to more than the ${entry.size} bytes the .zip says, so it is damaged.`);
        fail(`"${name}" could not be unpacked (${e && e.message ? e.message : e}).`);
      }
    }
    if (out.length !== entry.size) fail(`"${name}" unpacked to ${out.length} bytes but the .zip says ${entry.size}, so it is damaged.`);
    if (crc32(out) !== entry.crc) fail(`"${name}" failed its CRC-32 check, so it is damaged.`);
    return out;
  }

  /** inflateRaw for a page (or Node 18+): DecompressionStream("deflate-raw"), stopped when the output passes maxBytes. */
  async function streamInflate(bytes, maxBytes) {
    if (typeof DecompressionStream !== "function") throw new ZipError("This browser cannot unpack .zip files. Use a recent Chrome, Edge, Firefox or Safari.");
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), parts = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) { reader.cancel().catch(() => {}); throw new ZipError(`An entry unpacks to more than the ${maxBytes} bytes the .zip says, so it is damaged.`); }
      parts.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  Object.assign(zip, { ZipError, MAX_ENTRY, fromBytes, fromBlob, list, extract, streamInflate });

  RCG.zip = zip;
  RCG.crc32 = crc32;
})(globalThis.RCG || (globalThis.RCG = {}));
