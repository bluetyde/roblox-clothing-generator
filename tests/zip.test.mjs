// Run from the project folder: node --test tests/zip.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync, inflateRawSync, crc32 } from "node:zlib";

await import("../js/zip.js");
const { zip } = globalThis.RCG;
const inflateRaw = (bytes, max) => inflateRawSync(bytes, { maxOutputLength: Math.max(1, max) });

// A zip built by hand, field by field (not with the code under test): method 0 and 8, a UTF-8 name, a directory.
function build() {
  const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const files = [
    { name: "docs/", data: Buffer.alloc(0), method: 0, utf8: false },
    { name: "docs/a.txt", data: Buffer.from("stored text, 24 bytes."), method: 0, utf8: false },
    { name: "caf\u00e9/b.bin", data: Buffer.alloc(3000, 7), method: 8, utf8: true },
  ];
  const body = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8"), packed = f.method === 8 ? deflateRawSync(f.data) : f.data, flags = f.utf8 ? 0x800 : 0;
    const common = [...u16(20), ...u16(flags), ...u16(f.method), ...u16(0), ...u16(33), ...u32(crc32(f.data)), ...u32(packed.length), ...u32(f.data.length), ...u16(name.length), ...u16(0)];
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4, ...common]), name, packed]);
    central.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, ...u16(20), ...common.slice(0, 26), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name]));
    body.push(local);
    offset += local.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(dir.length), ...u32(offset), 0, 0]);
  return { bytes: Buffer.concat([...body, dir, end]), files };
}

test("a hand-built zip lists its files and unpacks them with the CRC checked", async () => {
  const { bytes, files } = build();
  const source = zip.fromBytes(new Uint8Array(bytes));
  const entries = await zip.list(source);
  assert.deepEqual(entries.map(e => [e.name, e.size, e.method]), [["docs/a.txt", 22, 0], ["caf\u00e9/b.bin", 3000, 8]]);   // the directory entry is skipped
  assert.equal(entries[0].crc, crc32(files[1].data));
  assert.deepEqual(Buffer.from(await zip.extract(source, entries[0], { inflateRaw })), files[1].data);
  assert.deepEqual(Buffer.from(await zip.extract(source, entries[1], { inflateRaw })), files[2].data);
  assert.ok(entries[1].compressedSize < 100);
  await assert.rejects(zip.extract(source, entries[1], { inflateRaw, maxBytes: 2999 }), /over the limit/);

  // One flipped byte inside the stored text: the unpacked bytes no longer match the CRC.
  const bad = new Uint8Array(bytes);
  bad[bytes.indexOf("stored text") + 3] ^= 1;
  const badSource = zip.fromBytes(bad), badEntries = await zip.list(badSource);
  await assert.rejects(zip.extract(badSource, badEntries[0], { inflateRaw }), zip.ZipError);
  await assert.rejects(zip.extract(badSource, badEntries[0], { inflateRaw }), /CRC-32/);
});
