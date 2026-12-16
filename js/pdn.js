// Reader for layered Paint.NET files (.pdn, the format of Paint.NET 4 and 5). No DOM here, and no Node modules:
// the caller passes in the gunzip function (Node: zlib.gunzipSync; a page: DecompressionStream("gzip")).
//
//   const doc = await RCG.pdn.read(bytes, { gunzip });          // { width, height, layers }, bottom layer first
//   const { images, layers, warnings } = RCG.pdn.toLayers(doc, "shirt", encodePng);
//
// A .pdn file is the text "PDN3", a small XML header, the marker 0x00 0x01, a .NET binary-serialised object
// graph (the document and its layers), and then each layer's pixels in separate gzip chunks. The reader checks
// every one of those parts and throws a clear error when the file is not what it expects. It only reads.
(function (RCG) {
  "use strict";

  class PdnError extends Error {}
  const fail = text => { throw new PdnError(text); };

  // Paint.NET's blend operations that the page also has, by name.
  const BLENDS = { Normal: "normal", Multiply: "multiply", Screen: "screen", Overlay: "overlay" };
  const SHEET_W = 585, SHEET_H = 559;

  const NULLS = Symbol("nulls");

  // ---- Reading ---------------------------------------------------------------------------------------------

  /** Read a .pdn file. Resolves { width, height, layers: [{ name, visible, opacity 0-255, blend, width, height, rgba }] }, bottom layer first. */
  async function read(bytes, { gunzip } = {}) {
    if (typeof gunzip !== "function") throw new Error("pdn: read needs a gunzip function");
    try { return await parse(bytes, gunzip); } catch (e) {
      if (e instanceof RangeError) fail("This file ends too early or is damaged, so it cannot be read as a Paint.NET file.");
      throw e;
    }
  }

  async function parse(d, gunzip) {
    if (d.length < 12 || d[0] !== 0x50 || d[1] !== 0x44 || d[2] !== 0x4e || d[3] !== 0x33) fail('This is not a Paint.NET file: it does not start with "PDN3".');
    const view = new DataView(d.buffer, d.byteOffset, d.length), utf8 = new TextDecoder("utf-8");
    const headerLength = d[4] | (d[5] << 8) | (d[6] << 16);
    let p = 7 + headerLength;
    if (p + 2 > d.length) fail("This file ends inside its header, so it cannot be read as a Paint.NET file.");
    if (d[p] === 0x1f && d[p + 1] === 0x8b) fail("This file uses the old whole-file gzip format of Paint.NET 3. Open it in a newer Paint.NET (4 or 5) and save it again.");
    if (d[p] !== 0 || d[p + 1] !== 1) fail(`This Paint.NET file has an unknown format marker (${d[p]}, ${d[p + 1]}). Open it in a newer Paint.NET and save it again.`);
    p += 2;

    // ---- the serialised object graph (NRBF) ----
    const u8 = () => d[p++], i32 = () => { const v = view.getInt32(p, true); p += 4; return v; };
    const lps = () => { let n = 0, s = 0, b; do { b = d[p++]; n |= (b & 127) << s; s += 7; } while (b & 128); const v = utf8.decode(d.subarray(p, p + n)); p += n; return v; };
    const prim = t => {
      switch (t) {
        case 1: return !!d[p++];
        case 2: return d[p++];
        case 3: { const b = d[p], n = b < 0x80 ? 1 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4, v = utf8.decode(d.subarray(p, p + n)); p += n; return v; }
        case 5: return lps();
        case 6: { const v = view.getFloat64(p, true); p += 8; return v; }
        case 7: { const v = view.getInt16(p, true); p += 2; return v; }
        case 8: return i32();
        case 9: case 12: case 13: case 16: { const v = view.getBigInt64(p, true); p += 8; return Number(v); }
        case 10: { const v = view.getInt8(p); p += 1; return v; }
        case 11: { const v = view.getFloat32(p, true); p += 4; return v; }
        case 14: { const v = view.getUint16(p, true); p += 2; return v; }
        case 15: { const v = view.getUint32(p, true); p += 4; return v; }
        case 18: return lps();
        default: return fail(`This Paint.NET file holds a kind of value this reader does not know (type ${t}).`);
      }
    };
    const objs = new Map(), metas = new Map(), blockOrder = [];
    const classInfo = () => { const id = i32(), name = lps(), n = i32(), members = []; for (let k = 0; k < n; k++) members.push(lps()); return { id, name, members }; };
    const typeInfo = n => {
      const bt = []; for (let k = 0; k < n; k++) bt.push(u8());
      const extra = bt.map(t => t === 0 || t === 7 ? u8() : t === 3 ? lps() : t === 4 ? (lps(), i32()) : null);
      return { bt, extra };
    };
    const readValues = meta => {
      const obj = { cls: meta.name, m: {} };
      meta.members.forEach((name, k) => { obj.m[name] = meta.types && meta.types.bt[k] === 0 ? prim(meta.types.extra[k]) : record(); });
      return obj;
    };
    const classRecord = (meta, id) => {
      metas.set(meta.id, meta);
      if (/MemoryBlock$/.test(meta.name)) blockOrder.push(id);
      objs.set(id, readValues(meta));
      return { ref: id };
    };
    const arrayElems = (n, readOne) => {
      const out = [];
      while (out.length < n) { const v = readOne(); if (v && v[NULLS]) { for (let k = 0; k < v[NULLS]; k++) out.push(null); } else out.push(v); }
      return out;
    };
    function record() {
      const t = u8();
      switch (t) {
        case 1: { const id = i32(), meta = metas.get(i32()); if (!meta) fail("This Paint.NET file refers to a class it never defines, so it is damaged."); return classRecord(meta, id); }
        case 2: { const ci = classInfo(); return classRecord(ci, ci.id); }
        case 3: { const ci = classInfo(); i32(); return classRecord(ci, ci.id); }
        case 4: { const ci = classInfo(); ci.types = typeInfo(ci.members.length); return classRecord(ci, ci.id); }
        case 5: { const ci = classInfo(); ci.types = typeInfo(ci.members.length); i32(); return classRecord(ci, ci.id); }
        case 6: { const id = i32(), s = lps(); objs.set(id, s); return { ref: id }; }
        case 7: {
          const id = i32(), at = u8(), rank = i32(), lens = [];
          for (let k = 0; k < rank; k++) lens.push(i32());
          if (at >= 3) for (let k = 0; k < rank; k++) i32();
          const tt = u8(), ex = tt === 0 || tt === 7 ? u8() : tt === 3 ? lps() : tt === 4 ? (lps(), i32()) : null;
          const n = lens.reduce((a, b) => a * b, 1);
          objs.set(id, tt === 0 ? Array.from({ length: n }, () => prim(ex)) : arrayElems(n, record));
          return { ref: id };
        }
        case 8: return prim(u8());
        case 9: return { ref: i32() };
        case 10: return null;
        case 11: return { end: true };
        case 12: { i32(); lps(); return record(); }
        case 13: return { [NULLS]: u8() };
        case 14: return { [NULLS]: i32() };
        case 15: {
          const id = i32(), n = i32(), pt = u8();
          let arr;
          if (pt === 2) { arr = d.subarray(p, p + n); p += n; } else arr = Array.from({ length: n }, () => prim(pt));
          objs.set(id, arr);
          return { ref: id };
        }
        case 16: case 17: { const id = i32(), n = i32(); objs.set(id, arrayElems(n, record)); return { ref: id }; }
        default: return fail(`This Paint.NET file holds a record this reader does not know (type ${t}). Open it in Paint.NET and save it again.`);
      }
    }
    if (u8() !== 0) fail("This Paint.NET file's document data does not start where expected, so it is damaged or from an unknown version.");
    const rootId = i32();
    p += 12;
    for (;;) { const r = record(); if (r && r.end) break; }

    // ---- the pixel blocks: one gzip-chunked block of bytes per layer surface, in the order they were declared ----
    const blocks = new Map();
    for (const id of blockOrder) {
      const mb = objs.get(id), length = Number(mb.m.length64 ?? mb.m.length);
      if (mb.m.hasParent) continue;
      const format = d[p++], chunk = view.getUint32(p, false);
      p += 4;
      if (format > 1) fail(`This Paint.NET file stores its pixels in an unknown way (code ${format}).`);
      if (!(chunk > 0) || !(length >= 0)) fail("This Paint.NET file has a damaged pixel block.");
      const buffer = new Uint8Array(length), count = Math.ceil(length / chunk);
      for (let k = 0; k < count; k++) {
        const num = view.getUint32(p, false), size = view.getUint32(p + 4, false);
        p += 8;
        if (p + size > d.length) fail("This Paint.NET file ends inside a pixel block, so it is cut short.");
        const raw = d.subarray(p, p + size);
        p += size;
        const part = format === 0 ? await gunzip(raw) : raw;
        if (num * chunk + part.length > length) fail("This Paint.NET file has a pixel chunk that does not fit its block, so it is damaged.");
        buffer.set(part, num * chunk);
      }
      blocks.set(id, buffer);
    }
    if (p !== d.length) fail(`This Paint.NET file has ${p > d.length ? "pixel data past its end" : `${d.length - p} unexpected bytes after its pixel data`}, so it was not read. It may be damaged or from a newer version.`);

    // ---- the layers ----
    const deref = v => (v && v.ref !== undefined ? objs.get(v.ref) : v);
    const doc = objs.get(rootId);
    if (!doc || !doc.m || typeof doc.m.width !== "number" || typeof doc.m.height !== "number") fail("This Paint.NET file has no document size, so it is damaged or from an unknown version.");
    const width = doc.m.width, height = doc.m.height, list = deref(doc.m.layers);
    if (!list || !list.m || !list.m["ArrayList+_items"]) fail("This Paint.NET file has no layer list, so it is damaged or from an unknown version.");
    const items = deref(list.m["ArrayList+_items"]).slice(0, list.m["ArrayList+_size"]);
    const layers = [];
    for (const ref of items) {
      const L = deref(ref), props = L && deref(L.m["Layer+properties"]), surf = L && deref(L.m.surface);
      if (!props || !surf) fail("A layer of this Paint.NET file has no properties or pixels, so the file is damaged or from an unknown version.");
      const mbRef = Object.values(surf.m).find(v => v && v.ref !== undefined && blocks.has(v.ref));
      if (!mbRef) fail(`The layer "${deref(props.m.name)}" has no pixel data.`);
      const px = blocks.get(mbRef.ref), stride = surf.m.stride;
      if (!(stride >= width * 4) || px.length < stride * height) fail(`The layer "${deref(props.m.name)}" has less pixel data than its size needs.`);
      const bp = deref(L.m.properties), op = bp && deref(bp.m.blendOp);
      const rgba = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const s = y * stride + x * 4, t = (y * width + x) * 4;   // Paint.NET stores blue, green, red, alpha
        rgba[t] = px[s + 2]; rgba[t + 1] = px[s + 1]; rgba[t + 2] = px[s]; rgba[t + 3] = px[s + 3];
      }
      blocks.delete(mbRef.ref);
      layers.push({
        name: String(deref(props.m.name) ?? ""), visible: !!props.m.visible, opacity: props.m.opacity, blend: op ? op.cls.replace(/^.*\+/, "").replace(/BlendOp$/, "") : "?",
        width, height, rgba,
      });
    }
    return { width, height, layers };
  }

  // ---- Cropping --------------------------------------------------------------------------------------------

  /** The part of a layer that has any alpha: { left, top, width, height, rgba }, or null when the layer is empty. */
  function crop(layer, width = layer.width, height = layer.height) {
    const { rgba } = layer;
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!rgba[(y * width + x) * 4 + 3]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
    if (x1 < 0) return null;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) out.set(rgba.subarray(((y0 + y) * width + x0) * 4, ((y0 + y) * width + x0 + w) * 4), y * w * 4);
    return { left: x0, top: y0, width: w, height: h, rgba: out };
  }

  // ---- Into project layers ---------------------------------------------------------------------------------

  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function base64(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[n & 63] : "=");
    }
    return out;
  }

  // A short ASCII name for a layer: letters and digits joined by hyphens, never one that is already taken.
  function slug(name, taken) {
    const base = (String(name).normalize("NFKD").replace(/[^\x20-\x7e]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30).replace(/-+$/, "")) || "layer";
    let key = base, n = 2;
    while (taken.has(key)) key = `${base}-${n++}`;
    taken.add(key);
    return key;
  }

  /**
   * Turn a read document into project pieces: { images: { key: dataURL }, layers: [...], warnings: [text] }.
   * Each layer that has pixels becomes a picture layer on the whole sheet, placed so it covers exactly the pixels
   * it had in the file (one picture pixel on one sheet pixel). `encodePng(rgba, width, height)` returns PNG bytes
   * or a "data:image/png;base64,..." string. `opts.taken` lists image keys the project already uses.
   */
  function toLayers(doc, sheet, encodePng, opts = {}) {
    if (sheet !== "shirt" && sheet !== "pants") throw new PdnError(`The sheet must be "shirt" or "pants", not ${JSON.stringify(sheet)}.`);
    if (typeof encodePng !== "function") throw new Error("pdn: toLayers needs an encodePng function");
    if (doc.width !== SHEET_W || doc.height !== SHEET_H)
      throw new PdnError(`This file is ${doc.width} by ${doc.height} pixels. A Roblox clothing template is ${SHEET_W} by ${SHEET_H}, so its layers would not line up with the body. Change the canvas size to ${SHEET_W} by ${SHEET_H} in Paint.NET, or use a file made from the template.`);
    const taken = new Set(opts.taken instanceof Set ? opts.taken : Object.keys(opts.taken || {}));
    const images = {}, layers = [], warnings = [];
    let empty = 0;
    for (const layer of doc.layers) {
      const part = crop(layer, doc.width, doc.height);
      if (!part) { empty++; continue; }
      const blend = BLENDS[layer.blend];
      if (!blend) warnings.push(`Layer "${layer.name}" uses the blend mode "${layer.blend}", which is not supported here. It is drawn with normal blending, so it may look different.`);
      const key = slug(layer.name, taken), png = encodePng(part.rgba, part.width, part.height);
      images[key] = typeof png === "string" ? png : "data:image/png;base64," + base64(png);
      // k = scale * 585 / longer side = 1: one picture pixel is one sheet pixel. x, y are the picture's centre as fractions of the sheet.
      const out = {
        kind: "image", src: `img:${key}`, anchor: "sheet", x: (part.left + part.width / 2) / SHEET_W, y: (part.top + part.height / 2) / SHEET_H,
        scale: Math.max(part.width, part.height) / SHEET_W,
      };
      if (layer.name) out.name = layer.name.slice(0, 60);
      out.hidden = !layer.visible;
      out.opacity = layer.opacity / 255;
      out.blend = blend || "normal";
      layers.push(out);
    }
    if (empty) warnings.push(`${empty} empty layer${empty === 1 ? " was" : "s were"} left out.`);
    return { images, layers, warnings };
  }

  // ---- Header only -----------------------------------------------------------------------------------------

  const UNB64 = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) UNB64[B64.charCodeAt(i)] = i;
  function unbase64(text) {
    const chars = text.replace(/[^A-Za-z0-9+/]/g, ""), out = new Uint8Array(Math.floor((chars.length * 3) / 4));
    let at = 0;
    for (let i = 0; i < chars.length; i += 4) {
      const n = (UNB64[chars.charCodeAt(i)] << 18) | (UNB64[chars.charCodeAt(i + 1)] << 12) | ((UNB64[chars.charCodeAt(i + 2)] || 0) << 6) | (UNB64[chars.charCodeAt(i + 3)] || 0);
      if (at < out.length) out[at++] = (n >> 16) & 255;
      if (at < out.length) out[at++] = (n >> 8) & 255;
      if (at < out.length) out[at++] = n & 255;
    }
    return out;
  }

  /**
   * Read only the small XML header of a .pdn file: { width, height, layers, thumbnail } where thumbnail is the PNG
   * bytes of the preview Paint.NET stores in the header, or null. Needs no gunzip and does not read the layers.
   */
  function header(bytes) {
    const d = bytes;
    if (d.length < 8 || d[0] !== 0x50 || d[1] !== 0x44 || d[2] !== 0x4e || d[3] !== 0x33) fail('This is not a Paint.NET file: it does not start with "PDN3".');
    const length = d[4] | (d[5] << 8) | (d[6] << 16);
    if (7 + length > d.length) fail("This file ends inside its header, so it cannot be read as a Paint.NET file.");
    const xml = new TextDecoder("utf-8").decode(d.subarray(7, 7 + length));
    const number = name => { const m = new RegExp(`<pdnImage[^>]*\\s${name}="(\\d+)"`).exec(xml); return m ? +m[1] : null; };
    const thumb = /<thumb\s+png="([^"]*)"/.exec(xml);
    return { width: number("width"), height: number("height"), layers: number("layers"), thumbnail: thumb && thumb[1] ? unbase64(thumb[1]) : null };
  }

  RCG.pdn = { PdnError, BLENDS, read, crop, toLayers, header };
})(globalThis.RCG || (globalThis.RCG = {}));
