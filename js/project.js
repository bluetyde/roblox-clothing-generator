// The project file (.rcg.json), version 1: what is worn, as ordered layers per sheet. No DOM here.
//
// A project is plain data: { format, version, rig, skin, shading, sheets: { shirt, pants, tshirt }, images, codeSheets? }.
// Each sheet is a list of layers, bottom to top. Pictures live in `images` as data URLs. `codeSheets` is optional:
// colour code sheets by id (js/codes.js), which an image layer picks with `codes: "<id>"`. Also optional: `background`
// { mode: "makers" | "own", color, title, image: "img:<key>", pixel: 1-32, focus: [x, y] } and `credits` { "<image key>": text } (js/background.js).
(function (RCG) {
  "use strict";
  const O = RCG.outfit, { PATTERNS } = RCG.fabric, { RECTS, PARTS } = RCG.template;

  const FORMAT = "roblox-clothing-creator", VERSION = 1;
  const SHEETS = ["shirt", "pants", "tshirt"];
  const RIGS = ["r6", "r15"];
  // Every kind is drawn by compose; `detail` and `shade` come from js/details.js (checked by it too, when loaded).
  const KINDS = ["garment", "image", "fill", "detail", "text", "paint", "shade"];
  const FONTS = ["pixel", "bold", "wide"];
  const TOOLS = ["brush", "eraser", "line", "fill"];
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

  // Where a layer can sit: the whole sheet, one face ("torso.front"), or the strip around a part ("torso.wrap").
  const anchorsOf = sheet => ["sheet", ...(PARTS[sheet] || PARTS.shirt).flatMap(part => [...Object.keys(RECTS[part]), "wrap"].map(face => `${part}.${face}`))];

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
    checkBackground(project, images, bad);
    if (!project.sheets || typeof project.sheets !== "object") return bad("sheets", "must list the layers of shirt, pants and tshirt"), errors;
    if (RCG.codes) RCG.codes.validate(project, bad);
    if (RCG.keyFills) RCG.keyFills.validate(project, bad);
    if (RCG.recolour) RCG.recolour.validate(project, bad);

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
        if (layer.locked !== undefined && typeof layer.locked !== "boolean") bad(`${at}.locked`, "must be true or false");
        if (layer.clip !== undefined && typeof layer.clip !== "boolean") bad(`${at}.clip`, "must be true or false");
        if (layer.name !== undefined && !(typeof layer.name === "string" && layer.name.length <= 60)) bad(`${at}.name`, "must be text of 60 characters or fewer");
        if (layer.sym !== undefined && typeof layer.sym !== "boolean") bad(`${at}.sym`, "must be true or false");
        if (layer.link !== undefined && layer.kind !== "image") bad(`${at}.link`, "only a picture layer can be linked");
        if (layer.kind === "garment") checkGarment(layer, sheet, at, bad);
        if (layer.kind === "image") checkImage(layer, sheet, at, bad, images);
        if ((layer.kind === "detail" || layer.kind === "shade") && RCG.details) RCG.details.validate(layer, at, bad);
        if (layer.kind === "text") checkText(layer, sheet, at, bad);
        if (layer.kind === "fill") checkFill(layer, sheet, at, bad);
        if (layer.kind === "paint") checkPaint(layer, sheet, at, bad);
      });
    }
    return errors;
  }

  // `background` and `credits` (both optional): our own area outside the template's squares, and who made each picture.
  function checkBackground(project, images, bad) {
    const bg = project.background, credits = project.credits;
    if (bg !== undefined) {
      if (!bg || typeof bg !== "object" || Array.isArray(bg)) bad("background", 'must be an object like { "mode": "own" }');
      else {
        if (!["makers", "own"].includes(bg.mode)) bad("background.mode", 'must be "makers" or "own"');
        if (bg.color !== undefined && !isHex(bg.color)) bad("background.color", "must be a colour like #2f3237");
        if (bg.title !== undefined && !(typeof bg.title === "string" && bg.title.length <= 40)) bad("background.title", "must be text of 40 characters or fewer");
        if (bg.image !== undefined) {
          const key = typeof bg.image === "string" && /^img:(.+)$/.exec(bg.image)?.[1];
          if (!key) bad("background.image", 'must look like "img:name"');
          else if (typeof images !== "object" || images === null || !Object.hasOwn(images, key)) bad("background.image", `no picture named "${key}" in images`);
        }
        if (bg.pixel !== undefined && !(Number.isInteger(bg.pixel) && bg.pixel >= 1 && bg.pixel <= 32)) bad("background.pixel", "must be a whole number from 1 to 32");
        if (bg.focus !== undefined && !(Array.isArray(bg.focus) && bg.focus.length === 2 && bg.focus.every(v => isNum(v) && v >= 0 && v <= 1))) bad("background.focus", "must be [x, y], each from 0 to 1");
      }
    }
    if (credits !== undefined) {
      if (!credits || typeof credits !== "object" || Array.isArray(credits)) bad("credits", "must be an object of credit text by picture name");
      else for (const [key, text] of Object.entries(credits)) {
        if (typeof images !== "object" || images === null || !Object.hasOwn(images, key)) bad(`credits.${key}`, `no picture named "${key}" in images`);
        if (typeof text !== "string" || text.length > 80) bad(`credits.${key}`, "must be text of 80 characters or fewer");
      }
    }
  }

  /** Drop credits of pictures that are no longer in the project (a picture was removed). */
  function pruneCredits(project) {
    if (!project.credits) return;
    for (const key of Object.keys(project.credits)) if (!Object.hasOwn(project.images || {}, key) || !project.credits[key]) delete project.credits[key];
    if (!Object.keys(project.credits).length) delete project.credits;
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
    if (layer.link !== undefined && !(typeof layer.link === "string" && layer.link.length >= 1 && layer.link.length <= 40 && /^[A-Za-z0-9 _.-]+$/.test(layer.link)))
      bad(`${at}.link`, "must be 1 to 40 characters: letters, digits, space, _ . or -");
    if (RCG.parttools) RCG.parttools.validate(layer, sheet, at, bad);
  }

  const partsOf = sheet => PARTS[sheet === "tshirt" ? "shirt" : sheet];

  function checkPlace(layer, sheet, at, bad) {
    const anchors = anchorsOf(sheet === "tshirt" ? "shirt" : sheet);
    if (layer.anchor !== undefined && !anchors.includes(layer.anchor)) bad(`${at}.anchor`, `unknown anchor ${JSON.stringify(layer.anchor)}; use ${anchors.join(", ")}`);
    for (const k of ["x", "y", "rot"]) if (layer[k] !== undefined && !isNum(layer[k])) bad(`${at}.${k}`, "must be a number");
    if (layer.mirror !== undefined && typeof layer.mirror !== "boolean") bad(`${at}.mirror`, "must be true or false");
  }

  function checkText(layer, sheet, at, bad) {
    if (typeof layer.text !== "string" || !layer.text.length || layer.text.length > 40) bad(`${at}.text`, "must be 1 to 40 characters");
    if (layer.font !== undefined && !FONTS.includes(layer.font)) bad(`${at}.font`, `unknown font ${JSON.stringify(layer.font)}; use ${FONTS.join(", ")}`);
    if (layer.size !== undefined && !(isNum(layer.size) && layer.size >= 4 && layer.size <= 128)) bad(`${at}.size`, "must be a number from 4 to 128");
    for (const k of ["color", "outlineColor", "shadowColor"]) if (layer[k] !== undefined && !isHex(layer[k])) bad(`${at}.${k}`, "must be a colour like #2d4a6b");
    for (const k of ["outline", "shadow"]) if (layer[k] !== undefined && !(isNum(layer[k]) && layer[k] >= 0 && layer[k] <= 8)) bad(`${at}.${k}`, "must be a number from 0 to 8");
    checkPlace(layer, sheet, at, bad);
  }

  function checkFill(layer, sheet, at, bad) {
    const parts = partsOf(sheet), known = [...parts, ...parts.flatMap(part => Object.keys(RECTS[part]).map(face => `${part}.${face}`))];
    // A fill with no regions or no colour yet is allowed (it paints nothing); what is given must be right.
    if (layer.regions !== undefined && !Array.isArray(layer.regions)) bad(`${at}.regions`, "must list the regions to fill, such as torso or rarm.front");
    else (layer.regions || []).forEach((r, i) => { if (!known.includes(r)) bad(`${at}.regions[${i}]`, `unknown region ${JSON.stringify(r)}; use ${known.join(", ")}`); });
    if (layer.color !== undefined && !isHex(layer.color)) bad(`${at}.color`, "must be a colour like #2d4a6b");
    if (layer.color2 !== undefined && !isHex(layer.color2)) bad(`${at}.color2`, "must be a colour like #2d4a6b");
    if (layer.pattern !== undefined && !PATTERNS.includes(layer.pattern)) bad(`${at}.pattern`, `unknown pattern ${JSON.stringify(layer.pattern)}; use ${PATTERNS.join(", ")}`);
    const band = layer.band;
    if (band !== undefined && !(Array.isArray(band) && band.length === 2 && band.every(isNum) && band[0] >= 0 && band[1] <= 1 && band[0] < band[1])) bad(`${at}.band`, "must be [top, bottom] as fractions of the part's height, such as [0.8, 1]");
  }

  function checkPaint(layer, sheet, at, bad) {
    if (!Array.isArray(layer.strokes)) return bad(`${at}.strokes`, "must be a list of strokes");
    const parts = partsOf(sheet);
    layer.strokes.forEach((st, i) => {
      const here = `${at}.strokes[${i}]`;
      if (!st || typeof st !== "object") return bad(here, "a stroke must be an object");
      if (!TOOLS.includes(st.tool)) bad(`${here}.tool`, `unknown tool ${JSON.stringify(st.tool)}; use ${TOOLS.join(", ")}`);
      if (!parts.includes(st.part)) bad(`${here}.part`, `unknown part ${JSON.stringify(st.part)}; use ${parts.join(", ")}`);
      if (st.tool !== "eraser" && !isHex(st.color)) bad(`${here}.color`, "must be a colour like #2d4a6b");
      if (st.size !== undefined && !(isNum(st.size) && st.size > 0 && st.size <= 128)) bad(`${here}.size`, "must be a number from 0 to 128");
      if (st.tol !== undefined && !(isNum(st.tol) && st.tol >= 0 && st.tol <= 255)) bad(`${here}.tol`, "must be a number from 0 to 255");
      const want = st.tool === "line" ? 2 : st.tool === "fill" ? 1 : 0;
      if (!Array.isArray(st.pts) || !st.pts.length || (want && st.pts.length !== want) || !st.pts.every(q => Array.isArray(q) && q.length === 2 && q.every(isNum)))
        bad(`${here}.pts`, want ? `must be ${want} point${want > 1 ? "s" : ""} as [s, d]` : "must be a list of points as [s, d]");
    });
  }

  // ---- Linked halves -------------------------------------------------------------------------------------
  // A long garment (a duster, a coat) is two pictures: its shirt half and its pants half. Picture layers with the
  // same `link` are halves of one garment, and share the settings in LINKED so the two halves cannot drift apart.
  // Codes, key fills, part tools and placement stay with each picture.

  const LINKED = ["base", "texture", "textureBlend", "textureOpacity", "recolour", "opacity", "blend", "hidden"];
  const allLayers = project => SHEETS.flatMap(sheet => project.sheets[sheet] || []);

  /** The other layers that have the same link as `layer`. */
  const linkedLayers = (project, layer) => layer.link === undefined ? [] : allLayers(project).filter(l => l !== layer && l.link === layer.link);

  /** Copy every LINKED setting of `layer` to its partners. A setting `layer` does not have is removed from them. */
  function syncLink(project, layer) {
    for (const other of linkedLayers(project, layer))
      for (const key of LINKED) { if (layer[key] === undefined) delete other[key]; else other[key] = copy(layer[key]); }
  }

  /** Make `a` and `b` halves of one garment: they share a's link (else b's, else a new one) and a's settings. */
  function linkLayers(project, a, b) {
    if (a.link === undefined) {
      if (b.link !== undefined) a.link = b.link;
      else {
        const used = new Set(allLayers(project).map(l => l.link));
        let n = 1;
        while (used.has(`g${n}`)) n++;
        a.link = `g${n}`;
      }
    }
    b.link = a.link;
    syncLink(project, a);
  }

  /** Take `layer` out of its link. A partner left alone loses the link too. */
  function unlink(project, layer) {
    const rest = linkedLayers(project, layer);
    delete layer.link;
    if (rest.length === 1) delete rest[0].link;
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
    FORMAT, VERSION, SHEETS, KINDS, BLENDS, FONTS, TOOLS, ProjectError,
    blank, create, validate, migrate, toJSON, pruneCredits, fromJSON, clone, fromState,
    LINKED, linkedLayers, syncLink, linkLayers, unlink,
    newId, wear, setParam, paramsOf, find, garmentLayers, addLayer, levelOf, setLevel, replaceGarments, anchorsOf,
  };
})(globalThis.RCG || (globalThis.RCG = {}));
