#!/usr/bin/env node
// Command-line tool for the Roblox Clothing Creator: list garments, check an outfit file, render it.
// The same core files as the page make the pixels (js/*.js, no DOM). Run `node tools/rcg.mjs help`.
//
// Exit codes: 0 done, 1 invalid outfit or bad input (message on stderr), 2 internal error or bad usage.
import { readFileSync, writeFileSync, mkdirSync, openSync, readSync, closeSync, fstatSync } from "node:fs";
import { deflateSync, inflateSync, inflateRawSync, gunzipSync } from "node:zlib";
import { join, resolve, basename } from "node:path";
import { drawText } from "./font.mjs";

for (const file of ["template", "fabric", "details", "items", "outfit", "codes", "parttools", "recolour", "keyfills", "project", "compose", "stylecheck", "piece", "checks", "rigs", "raster", "zip", "png", "webp", "pdn"])
  await import(new URL(`../js/${file}.js`, import.meta.url));
const RCG = globalThis.RCG;
const { project: P, compose, checks, raster, rigs, png, webp, items, outfit: O, template, codes, pdn } = RCG;

const USAGE = `usage:
  node tools/rcg.mjs list
  node tools/rcg.mjs check  <outfit.rcg.json> [--strict] [--rig r6|r15]
  node tools/rcg.mjs render <outfit.rcg.json> --out <dir> [--sheets] [--views] [--turntable]
        [--rig r6|r15] [--frames N] [--size S] [--pitch DEG] [--bg "#rrggbb"|transparent]
  node tools/rcg.mjs codes  <picture.png>
  node tools/rcg.mjs import <file.pdn> --sheet shirt|pants [--into <outfit.rcg.json>] --out <new.rcg.json>
  node tools/rcg.mjs pack list    <file.zip> [--filter text]
  node tools/rcg.mjs pack extract <file.zip> <entry> --out <file>

  --strict     (check) exit 1 when the export checks find a warning.
  --sheets     shirt.png, pants.png (585x559) and tshirt.png (512x512)
  --views      views.png: 8 labelled views on a 4x2 grid
  --turntable  spin.webp: looping animation (default 36 frames, 512x512, 12 fps)
  With none of the three, --sheets and --views are made.
  --rig        render: default r15. check: default the outfit's rig.  --size: width of one view / turntable frame (views 256, turntable 512).
  --pitch      tilt in degrees for the 3/4 views (default 30) and the turntable (default 0).
  --bg         default #dfe3e8.  "transparent" keeps the background clear.
  codes        prints a starter colour code sheet for a picture (its colours, each set to keep).
  import       adds every layer of a layered Paint.NET file (585x559) as a picture layer on the shirt or
               pants sheet of --into (default: a blank outfit) and writes the result to --out.
  pack list    prints each file of a .zip asset pack: unpacked size, packed size, method, CRC-32, name (tab separated).
               --filter keeps names that contain the text (any case). Only the file list is read, so a big zip is quick.
  pack extract writes one entry (the exact name from pack list) to --out, after checking its CRC-32. Limit 64 MiB.`;

class Fail extends Error { constructor(message, code = 1) { super(message); this.code = code; } }

// ---- Reading an outfit ---------------------------------------------------------------------------------

// "sheets.shirt[2].item" -> 'sheets.shirt[2].item (layer L90)'
function describe(error, raw) {
  const m = /^sheets\.(\w+)\[(\d+)\]/.exec(error.path);
  const id = m && raw?.sheets?.[m[1]]?.[+m[2]]?.id;
  return `${error.path || "(file)"}${typeof id === "string" ? ` (layer ${id})` : ""}: ${error.message}`;
}

function load(file) {
  if (!file) throw new Fail(`missing outfit file\n${USAGE}`, 2);
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) { throw new Fail(`cannot read ${file}: ${e.code || e.message}`); }
  try { return P.fromJSON(text); } catch (e) {
    if (!(e instanceof P.ProjectError)) throw e;
    let raw = null;
    try { raw = JSON.parse(text); } catch { /* not JSON: the error says so */ }
    throw new Fail(`${file} is not a valid outfit:\n` + e.errors.map(x => "  " + describe(x, raw)).join("\n"));
  }
}

// Say what the headless renderer cannot draw: garments painted with a canvas (text, number, emblem).
// Every layer kind is drawn in Node.
function warnings(project) {
  const out = [];
  for (const sheet of P.SHEETS) project.sheets[sheet].forEach(layer => {
    if (layer.hidden || layer.kind !== "garment") return;
    const item = O.byId.get(layer.item);
    if (item?.draw) out.push(`layer ${layer.id} (${layer.item}, ${sheet}) is drawn with a canvas and is skipped in Node`);
  });
  return out;
}

// Decode the project's PNG pictures. jpeg and webp pictures can't be read without a DOM: warn and leave them out.
function decodeImages(project, warn) {
  const images = {};
  for (const [key, url] of Object.entries(project.images || {})) {
    if (!url.startsWith("data:image/png;base64,")) { warn(`image "${key}" is not a PNG and is skipped in Node`); continue; }
    try { images[key] = png.decode(new Uint8Array(Buffer.from(url.slice(url.indexOf(",") + 1), "base64")), { inflate: inflateSync }); }
    catch (e) { throw new Fail(`images.${key}: cannot read the PNG (${e.message})`); }
  }
  return images;
}

// Run the export checks on the finished sheets and print them on stderr. Returns the results.
function exportChecks(project, sheets, images) {
  const results = checks.run(project, sheets, images);
  for (const r of results) process.stderr.write(`${{ info: "note", warn: "warning" }[r.level] || r.level}: ${r.message}\n`);
  return results;
}

// ---- Commands ------------------------------------------------------------------------------------------

function list() {
  const sections = {};
  for (const g of O.GARMENTS) sections[g] = O.bottomUp(g).map(s => ({ id: s.id, name: s.name, oneAtATime: s.one }));
  const garments = items.map(item => {
    const defaults = O.defaults(item);
    const params = { color: { type: "color", default: defaults.color, label: item.labels[0] }, color2: { type: "color", default: defaults.color2, label: item.labels[1] } };
    if (item.patterns) params.pattern = { type: "choice", choices: RCG.fabric.PATTERNS, default: defaults.pattern };
    for (const o of item.options || [])
      params[o.key] = o.choices ? { type: "choice", choices: o.choices, default: o.value, label: o.label } : { type: "text", maxLength: 16, default: o.value, label: o.label };
    return { id: item.id, name: item.name, sheet: item.garment, section: item.section, params, drawnInNode: !item.draw };
  });
  const kinds = P.KINDS.map(k => ({ kind: k, drawn: true }));
  const details = RCG.details.catalog.map(({ id, kind, name, sheets, params }) => ({ id, kind, name, sheets, params }));
  const anchors = { shirt: P.anchorsOf("shirt"), pants: P.anchorsOf("pants") };
  const colourCodes = {
    about: "An image layer may have codes: \"<sheetId>\". The id names a sheet in the outfit's top-level codeSheets. Each code colour of the picture is replaced as the sheet says. `node tools/rcg.mjs codes <picture.png>` prints a starter sheet.",
    outfitField: { codeSheets: { "<sheetId>": { name: "text, 60 characters or fewer", tolerance: "whole number 0 to 32 (default 0): how far a colour may be from a code colour, on each of red, green and blue", others: "keep (default) or hide: what happens to colours no code matches", codes: [{ color: "#rrggbb", to: "black | white | #rrggbb | hide | keep", opacity: "0 to 1 (default 1)" }] } } },
    rules: "A pixel with alpha 0 stays clear. Otherwise the first code within tolerance wins. black, white and #rrggbb give that colour with alpha = round(opacity * pixel alpha). hide makes the pixel clear. keep leaves it. No match: others decides.",
    keyFills: "An image layer may have keyFills: [{ color: \"#rrggbb\", fill: \"#rrggbb\", tolerance: 0-255 (default: the code sheet tolerance, or 0), shade: true|false, texture: \"img:<key>\", textureBlend, textureOpacity }]. Each key colour of the picture becomes its own fill, before the code sheet.",
    file: { format: "rcg-code-sheet", version: 1, name: "...", tolerance: 0, others: "keep", codes: ["..."] },
  };
  const recolour = {
    about: "An image layer may have recolour: [step, ...] (up to 8, in order), run before the code sheet and base colour. Alpha and code colours never change.",
    step: { mode: "shift | tint", select: "optional { color: #rrggbb, hue: 0-180 degrees (default 30), minSat: 0-1 (default 0.15) }", hue: "-180 to 180 (shift)", saturation: "-1 to 1 (shift)", lightness: "-1 to 1 (shift)", to: "#rrggbb (tint, required)", keepDark: "0-1 (default 0.12): darker pixels stay", keepGrey: "0-1 (default 0 shift, 0.06 tint): less saturated pixels stay" },
  };
  return { format: P.FORMAT, version: P.VERSION, rigs: ["r6", "r15"], sheets: P.SHEETS, sections, garments, layerKinds: kinds, details, blends: P.BLENDS, patterns: RCG.fabric.PATTERNS, fonts: P.FONTS, anchors, colourCodes, recolour };
}

function parseColor(text) {
  if (text === "transparent") return null;
  if (!/^#[0-9a-f]{6}$/i.test(text)) throw new Fail(`--bg must be "#rrggbb" or transparent, not ${JSON.stringify(text)}`, 2);
  const n = parseInt(text.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
}

function numberFlag(flags, name, fallback, { min, max, integer }) {
  if (flags[name] === undefined) return fallback;
  const v = Number(flags[name]);
  if (!Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) throw new Fail(`--${name} must be ${integer ? "a whole number" : "a number"} from ${min} to ${max}`, 2);
  return v;
}

const writePng = (path, rgba, w, h) => writeFileSync(path, png.encode(rgba, w, h, { deflate: deflateSync }));

const LABEL_FILL = [20, 22, 28];

function viewsSheet(frames, size, bg) {
  const cols = 4, rows = 2, W = cols * size, H = rows * size;
  const data = new Uint8ClampedArray(W * H * 4);
  frames.forEach(({ name, frame }, i) => {
    const cx = (i % cols) * size, cy = Math.floor(i / cols) * size;
    for (let y = 0; y < size; y++) data.set(frame.data.subarray(y * size * 4, (y + 1) * size * 4), ((cy + y) * W + cx) * 4);
    const scale = Math.max(2, Math.round(size / 128)), pad = scale * 3;
    drawText(data, W, H, name, cx + pad, cy + size - pad - 7 * scale, scale, LABEL_FILL);
  });
  // Thin cell borders so the grid reads when the background is clear.
  const line = [150, 155, 165, 255];
  for (let i = 1; i < cols; i++) for (let y = 0; y < H; y++) data.set(line, (y * W + i * size) * 4);
  for (let j = 1; j < rows; j++) for (let x = 0; x < W; x++) data.set(line, (j * size * W + x) * 4);
  return { data, width: W, height: H };
}

function render(file, flags) {
  if (!flags.out) throw new Fail(`render needs --out <dir>\n${USAGE}`, 2);
  const rigName = flags.rig ?? "r15";
  if (!rigs[rigName] || !["r6", "r15"].includes(rigName)) throw new Fail(`--rig must be r6 or r15, not ${JSON.stringify(rigName)}`, 2);
  const wantSheets = !!flags.sheets, wantViews = !!flags.views, wantSpin = !!flags.turntable;
  const any = wantSheets || wantViews || wantSpin;
  const doSheets = wantSheets || !any, doViews = wantViews || !any;
  const bg = flags.bg === undefined ? [223, 227, 232, 255] : parseColor(flags.bg);
  const pitchGiven = flags.pitch !== undefined;
  const pitch = numberFlag(flags, "pitch", 30, { min: -89, max: 89 });
  const frameCount = numberFlag(flags, "frames", 36, { min: 1, max: 360, integer: true });

  const project = load(file);
  const warned = [];
  const warn = text => { warned.push(text); process.stderr.write(`warning: ${text}\n`); };
  warnings(project).forEach(warn);
  const images = decodeImages(project, warn);
  const sheets = compose.render(project, images);
  exportChecks(project, sheets, images);

  const out = resolve(flags.out);
  mkdirSync(out, { recursive: true });
  const written = [];
  const save = (name, write) => { const p = join(out, name); write(p); written.push(p); };

  if (doSheets) {
    save("shirt.png", p => writePng(p, sheets.shirt, template.W, template.H));
    save("pants.png", p => writePng(p, sheets.pants, template.W, template.H));
    save("tshirt.png", p => writePng(p, sheets.tshirt, compose.TSHIRT, compose.TSHIRT));
  }

  const worn = { shirt: { width: template.W, height: template.H, data: sheets.shirt }, pants: { width: template.W, height: template.H, data: sheets.pants } };
  const base = { rig: rigs[rigName], sheets: worn, skin: project.skin, background: bg };

  if (doViews) {
    const size = numberFlag(flags, "size", 256, { min: 64, max: 2048, integer: true });
    const opts = { ...base, width: size, height: size };
    const frames = pitchGiven
      ? raster.VIEWS.map(([name, yaw, p]) => ({ name, frame: raster.render({ ...opts, yaw, pitch: p ? (pitch * Math.PI) / 180 : 0 }) }))
      : raster.views(opts);
    const v = viewsSheet(frames, size, bg);
    save("views.png", p => writePng(p, v.data, v.width, v.height));
  }

  if (wantSpin) {
    const size = numberFlag(flags, "size", 512, { min: 64, max: 2048, integer: true });
    const tilt = pitchGiven ? (pitch * Math.PI) / 180 : 0;
    const frames = [];
    for (let k = 0; k < frameCount; k++) frames.push(raster.render({ ...base, width: size, height: size, yaw: (k * 2 * Math.PI) / frameCount, pitch: tilt }).data);
    const bytes = webp.animate(frames, size, size, { durationMs: Math.round(1000 / 12), loop: 0, background: [0, 0, 0, 0] });
    save("spin.webp", p => writeFileSync(p, bytes));
  }
  return written;
}

// A starter colour code sheet for a picture: its most common colours, each set to keep.
function codesCommand(file) {
  if (!file) throw new Fail(`missing picture file\n${USAGE}`, 2);
  let bytes;
  try { bytes = readFileSync(file); } catch (e) { throw new Fail(`cannot read ${file}: ${e.code || e.message}`); }
  let image;
  try { image = png.decode(new Uint8Array(bytes), { inflate: inflateSync }); } catch (e) { throw new Fail(`${file} is not a PNG this tool can read (${e.message})`); }
  const pal = codes.palette(image);
  if (pal.total > 64) process.stderr.write(`note: this picture has ${pal.total} colours, so it is probably not colour coded. Only the 64 most common are listed.\n`);
  return { format: "rcg-code-sheet", version: 1, name: basename(file).replace(/\.[^.]+$/, "").slice(0, 60), tolerance: 0, others: "keep",
    codes: pal.colors.map(c => ({ color: c.color, to: "keep", opacity: 1 })) };
}

// Add the layers of a layered Paint.NET file to an outfit (or a blank one) and write it.
async function importCommand(file, flags) {
  if (!file) throw new Fail(`missing .pdn file\n${USAGE}`, 2);
  if (flags.sheet !== "shirt" && flags.sheet !== "pants") throw new Fail(`import needs --sheet shirt or --sheet pants\n${USAGE}`, 2);
  if (!flags.out) throw new Fail(`import needs --out <new.rcg.json>\n${USAGE}`, 2);
  let bytes;
  try { bytes = readFileSync(file); } catch (e) { throw new Fail(`cannot read ${file}: ${e.code || e.message}`); }
  const project = flags.into ? load(flags.into) : P.blank();
  let result;
  try {
    const doc = await pdn.read(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), { gunzip: gunzipSync });
    result = pdn.toLayers(doc, flags.sheet, (rgba, w, h) => png.encode(rgba, w, h, { deflate: deflateSync }), { taken: project.images });
  } catch (e) {
    if (e instanceof pdn.PdnError || e?.code?.startsWith?.("Z_")) throw new Fail(`${file}: ${e.message}`);
    throw e;
  }
  Object.assign(project.images, result.images);
  for (const layer of result.layers) P.addLayer(project, flags.sheet, layer);
  const errors = P.validate(project);
  if (errors.length) throw new Fail(`the result is not a valid outfit:\n` + errors.slice(0, 5).map(x => "  " + describe(x, project)).join("\n"), 2);
  mkdirSync(resolve(flags.out, ".."), { recursive: true });
  writeFileSync(flags.out, P.toJSON(project));
  result.warnings.forEach(w => process.stderr.write(`warning: ${w}\n`));
  const hidden = result.layers.filter(l => l.hidden).length;
  return `imported ${result.layers.length} layers into ${flags.sheet} (${hidden} hidden), wrote ${flags.out}`;
}

// A .zip asset pack, read from the disk a slice at a time (a 2 GB zip is never loaded whole).
function zipSource(file) {
  let fd;
  try { fd = openSync(file, "r"); } catch (e) { throw new Fail(`cannot read ${file}: ${e.code || e.message}`); }
  return {
    size: fstatSync(fd).size,
    readAt: async (offset, length) => {
      const buffer = Buffer.alloc(length);
      let got = 0;
      while (got < length) { const n = readSync(fd, buffer, got, length - got, offset + got); if (!n) break; got += n; }
      return new Uint8Array(buffer.buffer, buffer.byteOffset, got);
    },
    close: () => closeSync(fd),
  };
}
const inflateRaw = (bytes, max) => inflateRawSync(bytes, { maxOutputLength: Math.max(1, max) });

async function packCommand(args, flags) {
  const [sub, file, entryName] = args;
  if (sub !== "list" && sub !== "extract") throw new Fail(`pack needs list or extract\n${USAGE}`, 2);
  if (!file) throw new Fail(`missing .zip file\n${USAGE}`, 2);
  const source = zipSource(file);
  try {
    const entries = await RCG.zip.list(source);
    if (sub === "list") {
      const needle = flags.filter ? String(flags.filter).toLowerCase() : "";
      const shown = entries.filter(e => !needle || e.name.toLowerCase().includes(needle));
      const names = { 0: "stored", 8: "deflate" };
      const lines = shown.map(e => [e.size, e.compressedSize, names[e.method] || `method${e.method}${e.encrypted ? "+encrypted" : ""}`, e.crc.toString(16).padStart(8, "0"), e.name].join("\t"));
      process.stderr.write(`${shown.length} of ${entries.length} files\n`);
      return lines.join("\n");
    }
    if (!entryName) throw new Fail(`pack extract needs the entry name\n${USAGE}`, 2);
    if (!flags.out) throw new Fail(`pack extract needs --out <file>\n${USAGE}`, 2);
    const entry = entries.find(e => e.name === entryName);
    if (!entry) throw new Fail(`${file} has no entry named ${JSON.stringify(entryName)} (use pack list to see the names)`);
    const bytes = await RCG.zip.extract(source, entry, { inflateRaw });
    mkdirSync(resolve(flags.out, ".."), { recursive: true });
    writeFileSync(flags.out, bytes);
    return `wrote ${flags.out} (${bytes.length} bytes, CRC-32 ok)`;
  } catch (e) {
    if (e instanceof RCG.zip.ZipError) throw new Fail(`${file}: ${e.message}`);
    throw e;
  } finally { source.close(); }
}

// ---- Main ----------------------------------------------------------------------------------------------

const BOOLEAN = new Set(["sheets", "views", "turntable", "strict"]);
function parseArgs(argv) {
  const positional = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { positional.push(a); continue; }
    const name = a.slice(2);
    if (BOOLEAN.has(name)) flags[name] = true;
    else if (["out", "rig", "frames", "size", "pitch", "bg", "sheet", "into", "filter"].includes(name)) {
      if (i + 1 >= argv.length) throw new Fail(`--${name} needs a value`, 2);
      flags[name] = argv[++i];
    } else throw new Fail(`unknown option ${a}\n${USAGE}`, 2);
  }
  return { positional, flags };
}

try {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [command, file] = positional;
  if (command === "list") process.stdout.write(JSON.stringify(list(), null, 1) + "\n");
  else if (command === "check") {
    const project = load(file);
    if (flags.rig !== undefined) {   // check as if worn on this body (the R15 cut-row checks need r15)
      if (!["r6", "r15"].includes(flags.rig)) throw new Fail(`--rig must be r6 or r15, not ${JSON.stringify(flags.rig)}`, 2);
      project.rig = flags.rig;
    }
    warnings(project).forEach(w => process.stderr.write(`warning: ${w}\n`));
    const images = decodeImages(project, w => process.stderr.write(`warning: ${w}\n`));
    const results = exportChecks(project, compose.render(project, images), images);
    process.stdout.write(`ok: ${file} (${P.SHEETS.map(s => `${s} ${project.sheets[s].length}`).join(", ")} layers)\n`);
    if (results.some(r => r.level === "error" || (flags.strict && r.level === "warn"))) process.exit(1);
  } else if (command === "render") process.stdout.write(render(file, flags).join("\n") + "\n");
  else if (command === "codes") process.stdout.write(JSON.stringify(codesCommand(file), null, 1) + "\n");
  else if (command === "import") process.stdout.write(await importCommand(file, flags) + "\n");
  else if (command === "pack") process.stdout.write((await packCommand(positional.slice(1), flags)) + "\n");
  else if (!command || command === "help" || command === "--help") process.stdout.write(USAGE + "\n");
  else throw new Fail(`unknown command ${JSON.stringify(command)}\n${USAGE}`, 2);
} catch (e) {
  if (e instanceof Fail) { process.stderr.write(e.message + "\n"); process.exit(e.code); }
  process.stderr.write(`internal error: ${e?.stack || e}\n`);
  process.exit(2);
}
