// The project file (.rcg.json), version 1: what is worn, as ordered layers per sheet. No DOM here.
//
// A project is plain data: { format, version, rig, skin, shading, sheets: { shirt, pants, tshirt }, images }.
// Each sheet is a list of layers, bottom to top. Pictures live in `images` as data URLs.
(function (RCG) {
  "use strict";
  const O = RCG.outfit, { PATTERNS } = RCG.fabric, { RECTS, PARTS } = RCG.template;

  const FORMAT = "roblox-clothing-creator", VERSION = 1;
  const SHEETS = ["shirt", "pants", "tshirt"];
  const RIGS = ["r6", "r15"];
  // `garment` and `image` are drawn today. The rest are reserved: they validate, and compose skips them.
  const KINDS = ["garment", "image", "fill", "detail", "text", "paint", "shade"];
  const BLENDS = ["normal", "multiply", "screen", "overlay"];
  const isHex = v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const copy = value => JSON.parse(JSON.stringify(value));

  // ---- Building ------------------------------------------------------------------------------------------

  function newId(project) {
    let top = 0;
    for (const sheet of SHEETS) for (const l of project.sheets[sheet] || []) top = Math.max(top, +/^L(\d+)$/.exec(l.id || "")?.[1] || 0);
    return `L${top + 1}`;
  }

  const garmentLayer = (project, itemId, params = {}) => ({ id: newId(project), kind: "garment", item: itemId, params: copy(params) });

  /** An empty project: no layers, default skin. */
  function blank() {
    return { format: FORMAT, version: VERSION, rig: "r6", skin: "#d9a47e", shading: true, sheets: { shirt: [], pants: [], tshirt: [] }, images: {} };
  }

  /** A new project wearing the default outfit. */
  function create() {
    return fromState(O.create(), blank());
  }

  // Put what an outfit state wears (in drawing order) into the garment layers of `project`.
  function fromState(state, project = blank()) {
    project.skin = state.skin;
    project.shading = state.shading;
    for (const garment of O.GARMENTS)
      replaceGarments(project, garment, O.stack(state, garment).filter(e => e.item).map(e => ({ item: e.item, params: state.params[e.item.id] || {} })));
    return project;
  }

  // ---- Layer order ---------------------------------------------------------------------------------------
  // Garments sort by section (shirt: base, top, jacket, graphic, accessory). A graphic tucked under the
  // jacket sits half a step before it. Other layers (pictures) have a "level": how many sections lie under them.

  function rankOf(layer) {
    const item = O.byId.get(layer.item);
    if (!item) return 0;
    const sections = O.bottomUp(item.garment), at = id => sections.findIndex(s => s.id === id);
    const tucked = item.section === "graphic" && (layer.params?.layer ?? O.defaults(item).layer) === "Under jacket";
    return tucked ? at("outer") - 0.5 : at(item.section);
  }

  // For each layer: its rank (garments) or level minus one half (everything else).
  function ranks(layers) {
    let level = 0;
    return layers.map(l => {
      if (l.kind !== "garment") return level - 0.5;
      const r = rankOf(l);
      level = Math.max(level, Math.floor(r) + 1);
      return r;
    });
  }

  function levelOf(layers, layer) {
    const r = ranks(layers)[layers.indexOf(layer)];
    return r + 0.5;
  }

  // Where a garment of rank r goes: before the first layer that belongs above it, else on top.
  function garmentSlot(layers, r) {
    const at = ranks(layers).findIndex(x => x > r);
    return at < 0 ? layers.length : at;
  }

  // Where a non-garment layer of the given level goes: after the garments under it and the layers already at that level.
  function levelSlot(layers, level) {
    const rs = ranks(layers);
    const at = layers.findIndex((l, i) => (l.kind === "garment" ? Math.ceil(rs[i]) >= level : rs[i] > level - 0.5));
    return at < 0 ? layers.length : at;
  }

  function setLevel(project, sheet, layer, level) {
    const layers = project.sheets[sheet];
    layers.splice(layers.indexOf(layer), 1);
    layers.splice(levelSlot(layers, level), 0, layer);
  }

  /** Add a non-garment layer (a picture) at the top. */
  function addLayer(project, sheet, layer) {
    layer.id ||= newId(project);
    project.sheets[sheet].push(layer);
    return layer;
  }

  const garmentLayers = (project, sheet) => project.sheets[sheet].filter(l => l.kind === "garment");
  const find = (project, sheet, itemId) => project.sheets[sheet].find(l => l.kind === "garment" && l.item === itemId);

  /** Wear or take off one built-in item. Returns the layer when worn. */
  function wear(project, item, on, params = {}) {
    const layers = project.sheets[item.garment], section = O.SECTIONS[item.garment].find(s => s.id === item.section);
    if (!on) {
      const at = layers.findIndex(l => l.kind === "garment" && l.item === item.id);
      return void (at >= 0 && layers.splice(at, 1));
    }
    if (find(project, item.garment, item.id)) return find(project, item.garment, item.id);
    if (section.one) project.sheets[item.garment] = layers.filter(l => !(l.kind === "garment" && O.byId.get(l.item)?.section === item.section));
    const target = project.sheets[item.garment], layer = garmentLayer(project, item.id, params);
    target.splice(garmentSlot(target, rankOf(layer)), 0, layer);
    return layer;
  }

  /** Change one value of a worn item. A graphic that moves above or under the jacket changes place. */
  function setParam(project, layer, key, value) {
    (layer.params ||= {})[key] = value;
    if (key !== "layer") return;
    const sheet = O.byId.get(layer.item).garment, layers = project.sheets[sheet];
    layers.splice(layers.indexOf(layer), 1);
    layers.splice(garmentSlot(layers, rankOf(layer)), 0, layer);
  }

  /** The values a worn item paints with: its defaults, then what the layer changes. */
  const paramsOf = layer => ({ ...O.defaults(O.byId.get(layer.item)), ...layer.params });

  /** Swap all garment layers of one sheet for `entries` ([{ item, params }], bottom to top); pictures keep their level. */
  function replaceGarments(project, sheet, entries) {
    const layers = project.sheets[sheet], keep = layers.filter(l => l.kind !== "garment").map(l => ({ l, level: levelOf(layers, l) }));
    const next = [];
    project.sheets[sheet] = next;
    for (const { item, params } of entries) next.push(garmentLayer(project, item.id, params));
    for (const { l, level } of keep) next.splice(levelSlot(next, level), 0, l);
  }

  // ---- Validation ----------------------------------------------------------------------------------------

  const anchorsOf = sheet => ["sheet", ...(PARTS[sheet] || PARTS.shirt).flatMap(part => Object.keys(RECTS[part]).map(face => `${part}.${face}`))];

  /** Everything wrong with a project, as [{ path, message }]. An empty list means it is good. */
  function validate(project) {
    const errors = [], bad = (path, message) => errors.push({ path, message });
    if (!project || typeof project !== "object" || Array.isArray(project)) return [{ path: "", message: "the project must be an object" }];
    if (project.format !== FORMAT) bad("format", `must be "${FORMAT}"`);
    if (project.version !== VERSION) bad("version", project.version > VERSION ? `version ${project.version} is newer than this page understands (${VERSION})` : `must be ${VERSION}`);
    if (!RIGS.includes(project.rig)) bad("rig", `unknown rig ${JSON.stringify(project.rig)}; use ${RIGS.join(" or ")}`);
    if (!isHex(project.skin)) bad("skin", "must be a colour like #d9a47e");
    if (project.shading !== undefined && typeof project.shading !== "boolean") bad("shading", "must be true or false");
    const images = project.images ?? {};
    if (typeof images !== "object" || Array.isArray(images)) bad("images", "must be an object of data URLs");
    else for (const [key, url] of Object.entries(images))
      if (typeof url !== "string" || !/^data:image\/(png|jpeg|webp);base64,/.test(url)) bad(`images.${key}`, "must be a png, jpeg or webp data URL");
    if (!project.sheets || typeof project.sheets !== "object") return bad("sheets", "must list the layers of shirt, pants and tshirt"), errors;

    const ids = new Set();
    for (const sheet of SHEETS) {
      const layers = project.sheets[sheet];
      if (!Array.isArray(layers)) { bad(`sheets.${sheet}`, "must be a list of layers"); continue; }
      layers.forEach((layer, i) => {
        const at = `sheets.${sheet}[${i}]`;
        if (!layer || typeof layer !== "object") return bad(at, "a layer must be an object");
        if (typeof layer.id !== "string" || !layer.id) bad(`${at}.id`, "needs a text id");
        else if (ids.has(layer.id)) bad(`${at}.id`, `id "${layer.id}" is used twice`);
        else ids.add(layer.id);
        if (!KINDS.includes(layer.kind)) return bad(`${at}.kind`, `unknown kind ${JSON.stringify(layer.kind)}; use ${KINDS.join(", ")}`);
        if (layer.hidden !== undefined && typeof layer.hidden !== "boolean") bad(`${at}.hidden`, "must be true or false");
        if (layer.opacity !== undefined && !(isNum(layer.opacity) && layer.opacity >= 0 && layer.opacity <= 1)) bad(`${at}.opacity`, "must be a number from 0 to 1");
        if (layer.blend !== undefined && !BLENDS.includes(layer.blend)) bad(`${at}.blend`, `unknown blend ${JSON.stringify(layer.blend)}; use ${BLENDS.join(", ")}`);
        if (layer.kind === "garment") checkGarment(layer, sheet, at, bad);
        if (layer.kind === "image") checkImage(layer, sheet, at, bad, images);
      });
    }
    return errors;
  }

  function checkGarment(layer, sheet, at, bad) {
    const item = O.byId.get(layer.item);
    if (!item) return bad(`${at}.item`, `unknown garment ${JSON.stringify(layer.item)}`);
    if (sheet === "tshirt" ? item.garment !== "shirt" : item.garment !== sheet) bad(`${at}.item`, `"${item.id}" is a ${item.garment} garment and cannot go on the ${sheet} sheet`);
    const params = layer.params ?? {};
    if (typeof params !== "object" || Array.isArray(params)) return bad(`${at}.params`, "must be an object");
    const options = new Map((item.options || []).map(o => [o.key, o]));
    for (const [key, v] of Object.entries(params)) {
      const p = `${at}.params.${key}`;
      if (key === "color" || key === "color2") { if (!isHex(v)) bad(p, "must be a colour like #2d4a6b"); }
      else if (key === "pattern") { if (!PATTERNS.includes(v)) bad(p, `unknown pattern ${JSON.stringify(v)}; use ${PATTERNS.join(", ")}`); }
      else if (!options.has(key)) bad(p, `"${item.id}" has no setting "${key}"`);
      else if (typeof v !== "string" || v.length > 16 || (options.get(key).choices && !options.get(key).choices.includes(v)))
        bad(p, options.get(key).choices ? `must be one of ${options.get(key).choices.join(", ")}` : "must be text of 16 characters or fewer");
    }
  }

  function checkImage(layer, sheet, at, bad, images) {
    const key = typeof layer.src === "string" && /^img:(.+)$/.exec(layer.src)?.[1];
    if (!key) bad(`${at}.src`, 'must look like "img:name"');
    else if (!Object.hasOwn(images, key)) bad(`${at}.src`, `no picture named "${key}" in images`);
    const anchors = anchorsOf(sheet === "tshirt" ? "shirt" : sheet);
    if (layer.anchor !== undefined && !anchors.includes(layer.anchor)) bad(`${at}.anchor`, `unknown anchor ${JSON.stringify(layer.anchor)}; use ${anchors.join(", ")}`);
    for (const k of ["x", "y", "rot"]) if (layer[k] !== undefined && !isNum(layer[k])) bad(`${at}.${k}`, "must be a number");
    if (layer.scale !== undefined && !(isNum(layer.scale) && layer.scale > 0)) bad(`${at}.scale`, "must be a number above 0");
    if (layer.mirror !== undefined && typeof layer.mirror !== "boolean") bad(`${at}.mirror`, "must be true or false");
  }

  // ---- Files and old saves -------------------------------------------------------------------------------

  const toJSON = project => JSON.stringify(project, null, 1) + "\n";

  class ProjectError extends Error {
    constructor(errors) {
      super(errors.slice(0, 3).map(e => (e.path ? `${e.path}: ` : "") + e.message).join("; ") + (errors.length > 3 ? ` (and ${errors.length - 3} more)` : ""));
      this.errors = errors;
    }
  }

  /** Read a project from text. An old saved outfit is migrated. Throws ProjectError when it isn't good. */
  function fromJSON(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new ProjectError([{ path: "", message: "this is not a JSON file" }]); }
    if (data && typeof data === "object" && data.format === undefined && (data.on || data.params)) data = migrate(data);
    const errors = validate(data);
    if (errors.length) throw new ProjectError(errors);
    return data;
  }

  /** Turn today's saved outfit (the old localStorage format) into a version 1 project. A project passes through. */
  function migrate(saved) {
    if (saved && typeof saved === "object" && saved.format === FORMAT) return saved;
    return fromState(O.restore(saved));
  }

  const clone = copy;

  RCG.project = {
    FORMAT, VERSION, SHEETS, KINDS, BLENDS, ProjectError,
    blank, create, validate, migrate, toJSON, fromJSON, clone, fromState,
    newId, wear, setParam, paramsOf, find, garmentLayers, addLayer, levelOf, setLevel, replaceGarments, anchorsOf,
  };
})(globalThis.RCG || (globalThis.RCG = {}));
