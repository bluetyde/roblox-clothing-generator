#!/usr/bin/env node
// Command-line tool for the Roblox Clothing Creator: list garments, check an outfit file, render it.
// The same core files as the page make the pixels (js/*.js, no DOM). Run `node tools/rcg.mjs help`.
//
// Exit codes: 0 done, 1 invalid outfit or bad input (message on stderr), 2 internal error or bad usage.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { join, resolve } from "node:path";
import { drawText } from "./font.mjs";

for (const file of ["template", "fabric", "items", "outfit", "project", "compose", "checks", "rigs", "raster", "zip", "png", "webp"])
  await import(new URL(`../js/${file}.js`, import.meta.url));
const RCG = globalThis.RCG;
const { project: P, compose, checks, raster, rigs, png, webp, items, outfit: O, template } = RCG;

const USAGE = `usage:
  node tools/rcg.mjs list
  node tools/rcg.mjs check  <outfit.rcg.json> [--strict]
  node tools/rcg.mjs render <outfit.rcg.json> --out <dir> [--sheets] [--views] [--turntable]
        [--rig r6|r15] [--frames N] [--size S] [--pitch DEG] [--bg "#rrggbb"|transparent]

  --strict     (check) exit 1 when the export checks find a warning.
  --sheets     shirt.png, pants.png (585x559) and tshirt.png (512x512)
  --views      views.png: 8 labelled views on a 4x2 grid
  --turntable  spin.webp: looping animation (default 36 frames, 512x512, 12 fps)
  With none of the three, --sheets and --views are made.
  --rig        default r15.  --size: width of one view / turntable frame (views 256, turntable 512).
  --pitch      tilt in degrees for the 3/4 views (default 30) and the turntable (default 0).
  --bg         default #dfe3e8.  "transparent" keeps the background clear.`;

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

// Say what the headless renderer cannot draw. Garments painted with a canvas (text, number, emblem) and
// layer kinds that are reserved for later are left out.
function warnings(project) {
  const out = [];
  for (const sheet of P.SHEETS) project.sheets[sheet].forEach(layer => {
    if (layer.hidden) return;
    if (layer.kind === "garment") {
      const item = O.byId.get(layer.item);
      if (item?.draw) out.push(`layer ${layer.id} (${layer.item}, ${sheet}) is drawn with a canvas and is skipped in Node`);
    } else if (layer.kind !== "image") out.push(`layer ${layer.id} (kind "${layer.kind}", ${sheet}) is not drawn yet and is skipped`);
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
  const kinds = P.KINDS.map(k => ({ kind: k, drawn: k === "garment" || k === "image" }));
  const anchors = { shirt: P.anchorsOf("shirt"), pants: P.anchorsOf("pants") };
  return { format: P.FORMAT, version: P.VERSION, rigs: ["r6", "r15"], sheets: P.SHEETS, sections, garments, layerKinds: kinds, blends: P.BLENDS, patterns: RCG.fabric.PATTERNS, anchors };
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

// ---- Main ----------------------------------------------------------------------------------------------

const BOOLEAN = new Set(["sheets", "views", "turntable", "strict"]);
function parseArgs(argv) {
  const positional = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { positional.push(a); continue; }
    const name = a.slice(2);
    if (BOOLEAN.has(name)) flags[name] = true;
    else if (["out", "rig", "frames", "size", "pitch", "bg"].includes(name)) {
      if (i + 1 >= argv.length) throw new Fail(`--${name} needs a value`, 2);
      flags[name] = argv[++i];
    } else throw new Fail(`unknown option ${a}\n${USAGE}`, 2);
  }
  return { positional, flags };
}

try {
  const { positional: [command, file], flags } = parseArgs(process.argv.slice(2));
  if (command === "list") process.stdout.write(JSON.stringify(list(), null, 1) + "\n");
  else if (command === "check") {
    const project = load(file);
    warnings(project).forEach(w => process.stderr.write(`warning: ${w}\n`));
    const images = decodeImages(project, w => process.stderr.write(`warning: ${w}\n`));
    const results = exportChecks(project, compose.render(project, images), images);
    process.stdout.write(`ok: ${file} (${P.SHEETS.map(s => `${s} ${project.sheets[s].length}`).join(", ")} layers)\n`);
    if (results.some(r => r.level === "error" || (flags.strict && r.level === "warn"))) process.exit(1);
  } else if (command === "render") process.stdout.write(render(file, flags).join("\n") + "\n");
  else if (!command || command === "help" || command === "--help") process.stdout.write(USAGE + "\n");
  else throw new Fail(`unknown command ${JSON.stringify(command)}\n${USAGE}`, 2);
} catch (e) {
  if (e instanceof Fail) { process.stderr.write(e.message + "\n"); process.exit(e.code); }
  process.stderr.write(`internal error: ${e?.stack || e}\n`);
  process.exit(2);
}
