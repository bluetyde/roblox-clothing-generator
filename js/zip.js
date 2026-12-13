// A minimal .zip writer (stored, not compressed: PNGs don't shrink anyway). No DOM here.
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

  RCG.zip = zip;
  RCG.crc32 = crc32;
})(globalThis.RCG || (globalThis.RCG = {}));
