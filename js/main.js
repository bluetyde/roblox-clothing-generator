// Page controller: builds the wardrobe, edits the project, draws the previews and saves files.
(function (RCG) {
  "use strict";
  const { template, preview, makeKit, zip } = RCG;
  const O = RCG.outfit, P = RCG.project, C = RCG.compose;
  const { W, H, RECTS } = template;
  const SAVE_KEY = "roblox-clothing-generator";
  const SKINS = ["#f6cfa8", "#eab892", "#d9a47e", "#cc8e69", "#af7a58", "#7c5c46", "#564236", "#f5cd30", "#a1c48c", "#c9ccd3"];
  const $ = id => document.getElementById(id);
  const all = selector => document.querySelectorAll(selector);
  const newCanvas = (w = W, h = H) => Object.assign(document.createElement("canvas"), { width: w, height: h });
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(c => c != null));
    return node;
  };

  // ---- The project and its history ----------------------------------------------------------------------

  // What was last saved in this browser: a project, or an outfit from before projects existed.
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
      if (!saved) return P.create();
      const project = P.migrate(saved);
      return P.validate(project).length ? P.create() : project;
    } catch { return P.create(); }
  }

  let project = load();
  let history = RCG.history.create(project);
  // Interface choices that are not part of the project (kept per browser). "?preview=old" draws with the old canvas preview.
  const UI_KEY = "roblox-clothing-generator-ui";
  const oldPreview = new URLSearchParams(globalThis.location?.search).get("preview") === "old";
  const ui = (() => {
    try { const saved = JSON.parse(localStorage.getItem(UI_KEY)); return { rig: saved && saved.rig === "r15" ? "r15" : "r6" }; } catch { return { rig: "r6" }; }
  })();
  const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* private mode: fine */ } };
  const view = { kind: "model", yaw: 25, pitch: 0.16, guides: false, garment: "shirt" };
  const composite = { shirt: newCanvas(), pants: newCanvas() };
  const composer = C.create();
  const decoded = new Map();      // image key -> { url, image: { width, height, data } }
  const remembered = new Map();   // item id -> the colours it had when last taken off
  let sheets = null;              // the last composed { shirt, pants, tshirt }

  // The editor's panels and tools (editor-ui.js). Defined here, used by the drawing and wardrobe code below.
  const edit = RCG.editorUI.create({
    el, composer, get hooks() { return hooks; }, flat: $("flat"), model: $("model"),
    project: () => project, commit: group => commit(group), update: () => update(), say: text => say(text), save: (blob, name) => saveBlob(blob, name), garment: () => view.garment,
    pictures: () => pictures(), refresh: () => renderWardrobe(), redraw: () => drawView(),
    pickOpts() {
      const canvas = $("model");
      return view.kind === "model" ? { rig: RCG.rigs[ui.rig], width: canvas.width, height: canvas.height, yaw: (view.yaw * Math.PI) / 180, pitch: view.pitch } : null;
    },
    // A picture file added to the project's pictures without a layer (a texture); the key, or "" when it can't be read.
    async addPicture(file) {
      try {
        const url = await readUrl(file), image = await decodeUrl(url);
        if (!/^data:image\/(png|jpeg|webp);base64,/.test(url)) throw new Error("type");
        return putImage(url, image);
      } catch { say(`${file.name} couldn't be read.`); return ""; }
    },
    dropPicture(layer) {
      if (P.SHEETS.some(s => project.sheets[s].some(l => l.src === layer.src || l.texture === layer.src))) return;
      const key = layer.src.slice(4);
      delete project.images[key];
      decoded.delete(key);
    },
  });

  // Details and shading (details.js): the panel adds a layer to the garment on show, like the Add buttons.
  const detailsPanel = RCG.details ? RCG.details.panel($("details-panel"), {
    addLayer(layer) {
      const added = P.addLayer(project, view.garment, layer);
      edit.state.selected = added.id;
      renderWardrobe();
      commit();
      return added;
    },
    sheet: () => view.garment,
  }) : null;

  // Export checks (checks.js), run a moment after the sheets stop changing.
  let checksTimer = 0;
  function refreshChecks() {
    clearTimeout(checksTimer);
    checksTimer = setTimeout(() => {
      if (!RCG.checks || !sheets) return;
      const box = $("checks");
      box.replaceChildren();
      RCG.checks.panel(box, RCG.checks.run(project, sheets, pictures()));
    }, 300);
  }

  let saveTimer = 0, savedNote = false;
  function autosave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(SAVE_KEY, P.toJSON(project)); savedNote = false; return; } catch { /* too big, or storage blocked */ }
      try {
        // Pictures are the big part: keep the outfit without them rather than nothing.
        const small = P.clone(project);
        small.images = {};
        for (const sheet of P.SHEETS) small.sheets[sheet] = small.sheets[sheet].filter(l => l.kind !== "image");
        localStorage.setItem(SAVE_KEY, P.toJSON(small));
        // Said after whatever the page just said (such as "Imported 102 layers"), and only once until a save works again.
        if (!savedNote) say(`${$("message").textContent} Your pictures are too big to keep in this browser, so a reload would lose them. Use Save project to keep them.`.trim());
        savedNote = true;
      } catch { /* storage blocked: nothing kept */ }
    }, 400);
  }
  addEventListener("pagehide", () => { if (saveTimer) { clearTimeout(saveTimer); try { localStorage.setItem(SAVE_KEY, P.toJSON(project)); } catch { /* ignore */ } } });

  // A change was made to `project`: remember it for undo, repaint, and queue the autosave.
  // Changes with the same `group` in quick succession (dragging a colour picker) make one undo step.
  function commit(group = null) {
    history.push(project, group);
    updateHistoryButtons();
    update();
    autosave();
  }
  function updateHistoryButtons() {
    $("undo").disabled = !history.canUndo();
    $("redo").disabled = !history.canRedo();
  }
  async function step(snapshot) {
    if (!snapshot) return;
    project = snapshot;
    await syncImages();
    $("shading").checked = project.shading !== false;
    markSkin();
    renderWardrobe();
    updateHistoryButtons();
    update();
    autosave();
  }
  const undo = () => step(history.undo());
  const redo = () => step(history.redo());

  // ---- Pictures: kept as data URLs in the project, decoded to RGBA for compose --------------------------

  async function decodeUrl(url) {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = newCanvas(image.naturalWidth, image.naturalHeight), ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const { width, height, data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width, height, data };
  }

  // Decode any picture in the project that isn't decoded yet. A picture that won't open is dropped.
  async function syncImages() {
    for (const key of [...decoded.keys()]) if (!(key in project.images)) decoded.delete(key);
    const bad = [];
    for (const [key, url] of Object.entries(project.images)) {
      if (decoded.get(key)?.url === url) continue;
      try { decoded.set(key, { url, image: await decodeUrl(url) }); } catch { bad.push(key); }
    }
    for (const key of bad) {
      delete project.images[key];
      for (const sheet of P.SHEETS) project.sheets[sheet] = project.sheets[sheet].filter(l => !(l.kind === "image" && l.src === `img:${key}`));
    }
    if (bad.length) say(`${bad.length} picture${bad.length === 1 ? "" : "s"} in the file couldn't be read and ${bad.length === 1 ? "was" : "were"} left out.`);
  }
  const pictures = () => Object.fromEntries([...decoded].map(([key, { image }]) => [key, image]));

  // ---- Painting -----------------------------------------------------------------------------------------

  // Built-in text and emblems are drawn with the canvas; compose asks for them through this.
  const hooks = {
    draw(item, kit, geom) {
      const canvas = newCanvas(geom.width, geom.height), ctx = canvas.getContext("2d");
      ctx.setTransform(geom.scale, 0, 0, geom.scale, -geom.ox * geom.scale, -geom.oy * geom.scale);
      item.draw(ctx, kit);
      return ctx.getImageData(0, 0, geom.width, geom.height).data;
    },
  };

  let pending = 0;
  function update() {
    pending ||= setTimeout(render, 0);
  }
  function render() {
    clearTimeout(pending);
    pending = 0;
    P.pruneCredits(project);
    sheets = composer.render(project, pictures(), hooks);
    renderBackground();
    for (const garment of O.GARMENTS) composite[garment].getContext("2d").putImageData(new ImageData(sheets[garment], W, H), 0, 0);
    drawView();
    refreshChecks();
  }

  // "Outside the squares" (js/background.js): the setting, the colour and title, and one credit box per picture a layer uses.
  // The credit boxes are rebuilt only when the list of pictures changes, so typing is not interrupted.
  let creditsShape = "";
  function renderBackground() {
    const bg = project.background || {}, own = bg.mode === "own", B = RCG.background;
    $("bg-mode").value = own ? "own" : "makers";
    $("bg-own").hidden = !own;
    if (document.activeElement !== $("bg-color")) $("bg-color").value = B.colourOf(project);
    if (document.activeElement !== $("bg-title")) $("bg-title").value = bg.title || "";
    if (!own) return;
    const imageKey = B.imageKey(project), focus = B.focusOf(project), tall = (decoded.get(imageKey)?.image.height ?? 0) * W > (decoded.get(imageKey)?.image.width ?? 0) * H;
    $("bg-image").textContent = imageKey ? "Change picture" : "Picture";
    $("bg-image-remove").hidden = !imageKey;
    $("bg-picture-controls").hidden = !imageKey;
    $("bg-pixel").value = B.pixelOf(project);
    $("bg-pixel-value").textContent = B.pixelOf(project);
    $("bg-focus").value = Math.round(100 * focus[tall ? 1 : 0]);
    const labels = new Map();   // picture key -> the names of the layers that use it
    if (imageKey) labels.set(imageKey, ["Background picture"]);
    for (const sheet of P.SHEETS) for (const layer of project.sheets[sheet])
      for (const key of B.keysOf(layer)) (labels.get(key) || labels.set(key, []).get(key)).push(layer.name || key);
    const shape = JSON.stringify([...labels].map(([key, names]) => [key, [...new Set(names)].join(", ")]));
    const box = $("credits-list");
    if (shape !== creditsShape) {
      creditsShape = shape;
      box.replaceChildren();
      for (const [key, names] of labels) {
        const input = el("input", { type: "text", maxLength: 80, id: `credit-${key}`, placeholder: "Maker and source, up to 80 characters" });
        input.dataset.key = key;
        input.addEventListener("input", () => {
          if (input.value.trim()) (project.credits ||= {})[key] = input.value; else if (project.credits) delete project.credits[key];
          commit(`credit:${key}`);
        });
        box.append(el("label", { className: "check", textContent: `${[...new Set(names)].join(", ")} ` }, input));
      }
      if (!labels.size) box.append(el("p", { className: "note", textContent: "No pictures in this outfit yet." }));
    }
    for (const input of box.querySelectorAll("input")) {
      const want = project.credits?.[input.dataset.key] ?? "";
      if (document.activeElement !== input && input.value !== want) input.value = want;
    }
  }
  const setBackground = (key, value) => {
    const bg = { mode: "makers", ...project.background };
    if (value === "" || value === undefined) delete bg[key]; else bg[key] = value;
    project.background = bg;
  };
  // A picture for the background: scaled down (never up) so it just covers the template, and kept as a PNG.
  async function setBackgroundPicture(file) {
    const bitmap = await createImageBitmap(file);
    const s = Math.min(1, Math.max(W / bitmap.width, H / bitmap.height));
    const canvas = newCanvas(Math.max(1, Math.round(bitmap.width * s)), Math.max(1, Math.round(bitmap.height * s)));
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const old = RCG.background.imageKey(project);
    let n = 1;
    while (`background${n}` in project.images) n++;
    const key = `background${n}`;
    project.images[key] = canvas.toDataURL("image/png");
    setBackground("image", `img:${key}`);
    if (old) delete project.images[old];
    await syncImages();
    commit();
  }
  $("bg-image").addEventListener("click", () => $("bg-file").click());
  $("bg-file").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try { await setBackgroundPicture(file); } catch { say(`${file.name} couldn't be read.`); }
  });
  $("bg-image-remove").addEventListener("click", () => {
    const key = RCG.background.imageKey(project);
    setBackground("image", "");
    if (key && !P.SHEETS.some(s => project.sheets[s].some(l => l.src === `img:${key}` || l.texture === `img:${key}`))) delete project.images[key];
    commit();
  });
  $("bg-pixel").addEventListener("input", e => { setBackground("pixel", +e.target.value); commit("bg-pixel"); });
  $("bg-focus").addEventListener("input", e => {
    const f = [...RCG.background.focusOf(project)], img = decoded.get(RCG.background.imageKey(project))?.image;
    f[img && img.height * W > img.width * H ? 1 : 0] = +e.target.value / 100;
    setBackground("focus", f);
    commit("bg-focus");
  });
  $("bg-mode").addEventListener("change", e => { setBackground("mode", e.target.value); commit(); });
  $("bg-color").addEventListener("input", e => { setBackground("color", e.target.value); commit("bg-color"); });
  $("bg-title").addEventListener("input", e => { setBackground("title", e.target.value); commit("bg-title"); });

  const sheetsForRaster = () => ({ shirt: { width: W, height: H, data: sheets.shirt }, pants: { width: W, height: H, data: sheets.pants } });

  function drawView() {
    const model = view.kind === "model";
    $("model-box").hidden = !model;
    $("flat-box").hidden = model;
    $("angles").hidden = !model;
    $("rig-switch").hidden = !model;
    $("guides-label").hidden = model;
    if (model) {
      const canvas = $("model"), ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round((canvas.clientWidth || 400) * ratio), height = Math.round((canvas.clientHeight || 500) * ratio);
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      if (oldPreview) preview.draw(canvas, { yaw: (view.yaw * Math.PI) / 180, pitch: view.pitch, skin: project.skin, ...composite });
      else if (sheets) {
        const frame = RCG.raster.render({ rig: RCG.rigs[ui.rig], sheets: sheetsForRaster(), skin: project.skin, yaw: (view.yaw * Math.PI) / 180,
          pitch: view.pitch, width, height });
        canvas.getContext("2d").putImageData(new ImageData(frame.data, width, height), 0, 0);
      }
    } else {
      const ctx = $("flat").getContext("2d");
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(composite[view.garment], 0, 0);
      if (view.guides) drawGuides(ctx);
      edit.drawOverlay(ctx);
    }
  }

  function drawGuides(ctx) {
    const limbs = view.garment === "shirt" ? { "R arm": "rarm", "L arm": "larm" } : { "R leg": "rleg", "L leg": "lleg" };
    ctx.strokeStyle = "rgba(255,255,255,.75)";
    ctx.fillStyle = "#fff";
    ctx.font = "11px system-ui";
    ctx.textAlign = "center";
    for (const [name, part] of Object.entries({ Torso: "torso", ...limbs }))
      for (const [face, [x, y, w, h]] of Object.entries(RECTS[part])) {
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        ctx.fillText(name, x + w / 2, y + h / 2 - 3);
        ctx.fillText(face, x + w / 2, y + h / 2 + 10);
      }
  }

  // ---- Wardrobe -----------------------------------------------------------------------------------------

  // The colours and options an item uses: what it is worn with, what it had before, or its defaults.
  const valuesOf = item => {
    const layer = P.find(project, item.garment, item.id);
    return { ...O.defaults(item), ...(layer ? layer.params : remembered.get(item.id)) };
  };

  // A small front view of one item, painting only the faces it needs.
  function thumbnail(item, canvas) {
    const values = valuesOf(item), kit = makeKit(values, true);
    const sheet = newCanvas(), sctx = sheet.getContext("2d");
    if (item.draw) item.draw(sctx, kit);
    else {
      const image = sctx.createImageData(W, H);
      template.paint(image.data, item.garment, p => (p.face === "front" ? item.shade(p, kit) : null), { samples: 1, parts: item.parts });
      sctx.putImageData(image, 0, 0);
    }
    const shirt = item.garment === "shirt";
    // Front view laid out on a 256×256 sheet: arms beside the torso, legs under it.
    const body = shirt
      ? [["torso", 64, 0], ["rarm", -5, 0], ["larm", 197, 0]]
      : [["torso", 64, 0], ["rleg", 61, 130], ["lleg", 131, 130]];
    const crop = shirt ? [32, -32, 192, 192] : item.section === "shoes" ? [72, 144, 112, 112] : [40, 80, 176, 176];
    const ctx = canvas.getContext("2d"), k = canvas.width / crop[2];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(k, 0, 0, k, -crop[0] * k, -crop[1] * k);
    ctx.fillStyle = "#4b4f5e";
    for (const [part, x, y] of body) ctx.fillRect(x, y, RECTS[part].front[2], 128);
    for (const [part, x, y] of body) ctx.drawImage(sheet, ...RECTS[part].front, x, y, RECTS[part].front[2], 128);
  }

  function editor(item, layer, redrawThumb) {
    const values = P.paramsOf(layer), box = el("div", { className: "editor" });
    const row = (label, control) => {
      control.id = `${item.id}-${box.childElementCount}`;
      box.append(el("label", { textContent: label, htmlFor: control.id }), control);
    };
    const set = (key, value) => { P.setParam(project, layer, key, value); commit(`${layer.id}:${key}`); };
    const colour = (key, label) => {
      const input = el("input", { type: "color", value: values[key] });
      input.addEventListener("input", () => set(key, input.value));
      input.addEventListener("change", redrawThumb);
      row(label, input);
    };
    const choice = (key, label, choices) => {
      const select = el("select", {}, ...choices.map(c => el("option", { textContent: c, value: c })));
      select.value = values[key];
      select.addEventListener("change", () => { set(key, select.value); redrawThumb(); });
      row(label, select);
    };
    for (const o of item.options || []) {
      if (o.choices) choice(o.key, o.label, o.choices);
      else {
        const input = el("input", { type: "text", value: values[o.key], maxLength: 16 });
        input.addEventListener("input", () => set(o.key, input.value));
        input.addEventListener("change", redrawThumb);
        row(o.label, input);
      }
    }
    colour("color", item.labels[0]);
    colour("color2", item.labels[1]);
    if (item.patterns) choice("pattern", "Pattern", RCG.fabric.PATTERNS);
    return box;
  }

  const openSections = new Map();
  function renderWardrobe() {
    const garment = view.garment;
    all("[data-garment]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.garment === garment)));
    const focus = document.activeElement?.id;
    $("sections").replaceChildren(...O.SECTIONS[garment].map(section => {
      const items = RCG.items.filter(i => i.garment === garment && i.section === section.id);
      const worn = items.filter(i => P.find(project, garment, i.id));
      const cards = items.map(item => {
        const layer = P.find(project, garment, item.id), on = !!layer;
        const thumb = el("canvas", { width: 112, height: 112 });
        thumbnail(item, thumb);
        const input = el("input", { type: "checkbox", checked: on, id: `wear-${item.id}` });
        input.addEventListener("change", () => {
          if (input.checked) {
            // Taking over a one-at-a-time section: remember what the other item had.
            if (section.one) for (const l of P.garmentLayers(project, garment)) if (O.byId.get(l.item)?.section === section.id) remembered.set(l.item, l.params);
            P.wear(project, item, true, remembered.get(item.id));
          } else {
            remembered.set(item.id, layer.params);
            P.wear(project, item, false);
          }
          renderWardrobe();
          commit();
        });
        const card = el("div", { className: on ? "item on" : "item" }, el("label", { className: "pick" }, thumb, el("b", { textContent: item.name }), input));
        if (on) card.append(editor(item, layer, () => thumbnail(item, thumb)));
        return card;
      });
      const key = `${garment}/${section.id}`;
      const details = el("details", { className: "section", open: openSections.get(key) ?? true },
        el("summary", {}, el("h2", { textContent: section.name }),
          el("span", { textContent: worn.length ? worn.map(i => i.name).join(", ") : section.one ? "pick one" : "pick any" })),
        el("div", { className: "items" }, ...cards));
      details.addEventListener("toggle", () => openSections.set(key, details.open));
      return details;
    }));
    if (focus) $(focus)?.focus({ preventScroll: true });
    edit.render();
  }

  // ---- The user's own images ----------------------------------------------------------------------------

  // A full-template picture is anchored to the sheet; any other is a logo on the torso, placed on the strip
  // that goes around the body so it can run from the front onto the sides. The layers panel (editor-ui.js) edits it.
  const FACE = 128;

  const readUrl = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

  // Keep a picture in the project under a new key (img1, img2, ...); returns the key.
  function putImage(url, image) {
    let n = 1;
    while (`img${n}` in project.images) n++;
    project.images[`img${n}`] = url;
    decoded.set(`img${n}`, { url, image });
    return `img${n}`;
  }
  // The layer for a new picture: a full-template picture is placed 1:1 on the sheet (like an imported layer), any other is a logo.
  const pictureLayer = (name, key, image) => {
    const logo = image.width !== W || image.height !== H;
    return { kind: "image", name, src: `img:${key}`, anchor: logo ? "torso.wrap" : "sheet", x: 0.5, y: logo ? 52 / FACE : 0.5, scale: logo ? 64 / FACE : 1,
      rot: 0, mirror: false, blend: "normal", opacity: 1 };
  };

  async function addImages(files) {
    const garment = view.garment, errors = [];
    for (const file of files) {
      try {
        const url = await readUrl(file), image = await decodeUrl(url);
        if (!/^data:image\/(png|jpeg|webp);base64,/.test(url)) throw new Error("type");
        const key = putImage(url, image);
        const layer = P.addLayer(project, garment, pictureLayer(file.name.replace(/\.[^.]+$/, ""), key, image));
        edit.state.selected = layer.id;
      } catch { errors.push(`${file.name} couldn't be read.`); }
    }
    say(errors.join(" "));
    renderWardrobe();
    commit();
  }

  // A layered Paint.NET file: every layer with pixels becomes a picture layer on the current sheet, in ONE commit
  // (one undo step). The file's visible flags are kept; hidden layers can be switched on in Layers.
  async function gunzip(bytes) {
    if (typeof DecompressionStream !== "function") throw new Error("This browser cannot unpack Paint.NET files. Use a recent Chrome, Edge, Firefox or Safari.");
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  }

  async function importPdn(file) {
    say(`Reading ${file.name}...`);
    let bytes;
    try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (e) { return say(`${file.name} could not be imported (${e.message}).`); }
    return importPdnBytes(bytes, file.name, view.garment);
  }

  // `decorate(layers, imageOf)`, if given, may change the new layers (and project.codeSheets) just before they are added;
  // imageOf(layer) is the layer's picture as { width, height, data }.
  async function importPdnBytes(bytes, name, garment, decorate) {
    const file = { name };
    try {
      const doc = await RCG.pdn.read(bytes, { gunzip });
      const raw = new Map();   // data URL -> the pixels it was made from, so they need no decoding
      const encode = (rgba, width, height) => {
        const url = canvasOf(rgba, width, height).toDataURL("image/png");
        raw.set(url, { width, height, data: rgba });
        return url;
      };
      const { images, layers, warnings } = RCG.pdn.toLayers(doc, garment, encode, { taken: project.images });
      if (!layers.length) return say(`${file.name} has no layer with any pixels in it.`);
      for (const [key, url] of Object.entries(images)) {
        project.images[key] = url;
        decoded.set(key, { url, image: raw.get(url) });
      }
      if (decorate) decorate(layers, layer => decoded.get(layer.src.slice(4)).image);
      for (const layer of layers) P.addLayer(project, garment, layer);
      const hidden = layers.filter(l => l.hidden).length;
      say(`Imported ${layers.length} layer${layers.length === 1 ? "" : "s"} from ${file.name} onto the ${garment}.`
        + (hidden ? ` ${hidden === layers.length ? "All of them are" : `${hidden} are`} hidden: switch them on in Layers.` : "")
        + (warnings.length ? ` ${warnings.length} note${warnings.length === 1 ? "" : "s"}: ${warnings.slice(0, 2).join(" ")}` : ""));
      renderWardrobe();
      commit();
    } catch (e) { say(e instanceof RCG.pdn.PdnError ? `${file.name}: ${e.message}` : `${file.name} could not be imported (${e.message}).`); }
  }

  // ---- Saving files -------------------------------------------------------------------------------------

  const say = text => { $("message").textContent = text; };
  const pngBlob = canvas => new Promise((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("The browser couldn't make the PNG."))), "image/png"));

  function saveBlob(blob, name) {
    const link = el("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  function canvasOf(data, width, height) {
    const canvas = newCanvas(width, height);
    canvas.getContext("2d").putImageData(new ImageData(data, width, height), 0, 0);
    return canvas;
  }

  const sizeText = bytes => (bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

  async function downloadGarment(garment) {
    render();
    if (C.isBlank(sheets[garment])) return say(`There's nothing on the ${garment} to save.`);
    const blob = await pngBlob(composite[garment]);
    saveBlob(blob, `${garment}.png`);
    say(`Saved ${garment}.png (${sizeText(blob.size)}; Roblox's limit is 20 MB).${blob.size > RCG.png.ROBLOX_LIMIT ? " That is over the limit: Roblox will refuse it." : ""}`);
  }

  // A classic T-shirt is one square picture on the chest: the front graphics and logos, without the fabric.
  async function downloadTshirt() {
    render();
    if (C.isBlank(sheets.tshirt)) return say("Add chest text, an emblem or a logo to the front first: that's what goes on a T-shirt.");
    saveBlob(await pngBlob(canvasOf(sheets.tshirt, C.TSHIRT, C.TSHIRT)), "tshirt.png");
    say("Saved tshirt.png (512×512).");
  }

  // Each picture or garment on the current sheet, painted alone.
  async function downloadLayers() {
    const garment = view.garment, layers = project.sheets[garment].filter(l => l.kind === "garment" || l.kind === "image");
    const lone = C.create(), files = [];
    for (const layer of layers) {
      const one = { ...project, sheets: { shirt: [], pants: [], tshirt: [] } };
      one.sheets[garment] = [{ ...layer, hidden: false }];
      const data = lone.render(one, pictures(), hooks)[garment];
      if (C.isBlank(data)) continue;
      const name = (layer.kind === "garment" ? O.byId.get(layer.item).name : layer.name || "Picture").replace(/[<>:"/\\|?*]/g, "_").trim();
      files.push({ name: `${String(files.length + 1).padStart(2, "0")} ${name}.png`, data: new Uint8Array(await (await pngBlob(canvasOf(data, W, H))).arrayBuffer()) });
    }
    if (!files.length) return say(`There's nothing on the ${garment} to save.`);
    saveBlob(new Blob(zip(files), { type: "application/zip" }), `${garment} layers.zip`);
    say(`Saved ${files.length} layer${files.length === 1 ? "" : "s"}.`);
  }

  // 36 frames, one every 10 degrees, 512x512, 83 ms each, looping. Returns the WebP bytes.
  async function buildTurntable(onFrame) {
    if (!RCG.webp) throw new Error("The WebP encoder didn't load.");
    render();
    const size = 512, count = 36, frames = [], set = sheetsForRaster();
    for (let i = 0; i < count; i++) {
      frames.push(RCG.raster.render({ rig: RCG.rigs[ui.rig], sheets: set, skin: project.skin, yaw: (i * 2 * Math.PI) / count, pitch: 0,
        width: size, height: size }).data);
      if (onFrame) onFrame(i + 1, count);
      await new Promise(r => setTimeout(r, 0));
    }
    return RCG.webp.animate(frames, size, size, { durationMs: 83, loop: 0 });
  }

  async function downloadTurntable() {
    const button = $("dl-turntable");
    button.disabled = true;
    try {
      const bytes = await buildTurntable((n, of) => say(`Making the turntable: frame ${n} of ${of}...`));
      saveBlob(new Blob([bytes], { type: "image/webp" }), "spin.webp");
      say(`Saved spin.webp (${(bytes.length / 1048576).toFixed(2)} MB, 36 frames, ${ui.rig.toUpperCase()}).`);
    } finally { button.disabled = false; }
  }

  // The same eight-view picture as `rcg.mjs render --views`: 256 px per view, 3/4 views looking down 30 degrees.
  async function downloadViews() {
    render();
    const size = 256;
    const frames = RCG.raster.views({ rig: RCG.rigs[ui.rig], sheets: sheetsForRaster(), skin: project.skin, background: [223, 227, 232, 255], width: size, height: size });
    const v = RCG.views.sheet(frames, size);
    saveBlob(await pngBlob(canvasOf(v.data, v.width, v.height)), "views.png");
    say(`Saved views.png (${v.width}x${v.height}, ${ui.rig.toUpperCase()}).`);
  }

  const guard = action => () => action().catch(e => say(e.message));
  $("dl-shirt").addEventListener("click", guard(() => downloadGarment("shirt")));
  $("dl-pants").addEventListener("click", guard(() => downloadGarment("pants")));
  $("dl-tshirt").addEventListener("click", guard(downloadTshirt));
  $("dl-layers").addEventListener("click", guard(downloadLayers));
  $("dl-turntable").addEventListener("click", guard(downloadTurntable));
  $("dl-views").addEventListener("click", guard(downloadViews));

  // The project file: everything, pictures included.
  $("save-project").addEventListener("click", () => {
    P.pruneCredits(project);
    saveBlob(new Blob([P.toJSON(project)], { type: "application/json" }), "clothing.rcg.json");
    say("Saved clothing.rcg.json. Open it later with Open project.");
  });
  $("open-project").addEventListener("click", () => $("open-file").click());
  $("open-file").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const opened = P.fromJSON(await file.text());
      project = opened;
      await syncImages();
      history.push(project);
      $("shading").checked = project.shading !== false;
      markSkin();
      renderWardrobe();
      updateHistoryButtons();
      update();
      autosave();
      say(`Opened ${file.name}.`);
    } catch (err) { say(err instanceof P.ProjectError ? `${file.name} isn't a good project file: ${err.message}` : `${file.name} couldn't be opened.`); }
  });

  // ---- Controls -----------------------------------------------------------------------------------------

  $("undo").addEventListener("click", undo);
  $("redo").addEventListener("click", redo);
  document.addEventListener("keydown", e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    // Inside a text box, Ctrl+Z belongs to the box.
    if (e.target.matches?.("textarea, input[type=text]")) return;
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey) undo();
    else if (key === "y" || (key === "z" && e.shiftKey)) redo();
    else return;
    e.preventDefault();
  });

  function showGarment(garment) {
    view.garment = garment;
    renderWardrobe();
    detailsPanel?.refresh();
    update();
  }
  all("[data-garment]").forEach(b => b.addEventListener("click", () => showGarment(b.dataset.garment)));
  all("[data-view]").forEach(b => b.addEventListener("click", () => {
    view.kind = b.dataset.view;
    all("[data-view]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    update();
  }));
  all("[data-yaw]").forEach(b => b.addEventListener("click", () => { view.yaw = +b.dataset.yaw; drawView(); }));
  const markRig = () => all("[data-rig]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.rig === ui.rig)));
  all("[data-rig]").forEach(b => b.addEventListener("click", () => { ui.rig = b.dataset.rig; saveUi(); markRig(); drawView(); }));
  markRig();
  $("guides").addEventListener("change", e => { view.guides = e.target.checked; drawView(); });
  $("shading").addEventListener("change", e => { project.shading = e.target.checked; commit(); });

  const redress = change => () => {
    change();
    say("");
    renderWardrobe();
    commit();
  };
  $("randomize").addEventListener("click", redress(() => {
    const outfit = O.create();
    O.randomize(outfit);
    P.fromState({ ...outfit, skin: project.skin, shading: project.shading !== false }, project);
  }));
  $("clear").addEventListener("click", redress(() => P.replaceGarments(project, view.garment, [])));
  $("reset").addEventListener("click", redress(() => {
    P.fromState(O.create(), project);
    $("shading").checked = true;
    markSkin();
  }));
  $("add-image").addEventListener("click", () => $("file").click());
  $("import-pdn").addEventListener("click", () => $("pdn-file").click());
  $("pdn-file").addEventListener("change", e => { const file = e.target.files[0]; e.target.value = ""; if (file) importPdn(file); });
  $("file").addEventListener("change", e => { addImages([...e.target.files]); e.target.value = ""; });

  const markSkin = () => all("#skins button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.skin === project.skin)));
  $("skins").replaceChildren(...SKINS.map(skin => {
    const button = el("button", { type: "button", title: `Skin ${skin}` });
    button.setAttribute("aria-label", `Skin ${skin}`);
    button.dataset.skin = skin;
    button.style.setProperty("--swatch", skin);
    button.addEventListener("click", () => { project.skin = skin; markSkin(); commit(); });
    return button;
  }));

  // Drag, or use the arrow keys, to turn the character.
  const model = $("model");
  let drag = null;
  model.addEventListener("pointerdown", e => {
    if (edit.modelDown(e)) return;   // a picture, text or the paint tools used it
    drag = { x: e.clientX, y: e.clientY, yaw: view.yaw, pitch: view.pitch };
    model.setPointerCapture(e.pointerId);
    model.classList.add("turning");
  });
  model.addEventListener("pointermove", e => {
    if (edit.busy()) return void edit.modelMove(e);
    if (!drag) return;
    view.yaw = drag.yaw + (e.clientX - drag.x) * 0.6;
    view.pitch = Math.max(0, Math.min(0.55, drag.pitch + (e.clientY - drag.y) * 0.004));
    drawView();
  });
  const release = () => { if (edit.busy()) edit.modelUp(); drag = null; model.classList.remove("turning"); };
  model.addEventListener("pointerup", release);
  model.addEventListener("pointercancel", release);
  model.addEventListener("keydown", e => {
    const turn = { ArrowLeft: -15, ArrowRight: 15 }[e.key];
    if (!turn) return;
    e.preventDefault();
    view.yaw += turn;
    drawView();
  });
  // The asset pack picker (packs.js): browses a .zip, folder or files and adds pictures through the same commit path.
  if (RCG.packs) {
    const packs = RCG.packs.create({
      el, say, decodeUrl, gunzip, putImage, importPdnBytes, pictureLayer,
      project: () => project, garment: () => view.garment, useGarment: showGarment,
      addLayer: (sheet, spec) => P.addLayer(project, sheet, spec),
      finish(layer) { if (layer) edit.state.selected = layer.id; renderWardrobe(); commit(); },
    });
    $("open-pack").addEventListener("click", () => packs.show());
  }
  RCG.page = { buildTurntable, drawView, view, ui, get project() { return project; } };
  new ResizeObserver(() => { if (view.kind === "model") drawView(); }).observe($("model-box"));

  (async function start() {
    await syncImages();
    history = RCG.history.create(project);
    $("shading").checked = project.shading !== false;
    markSkin();
    renderWardrobe();
    updateHistoryButtons();
    render();
  })();
})(globalThis.RCG);
