// The asset pack picker: browse a .zip, a folder or loose .png/.pdn files inside the page and add a piece in one click.
// Everything stays in the browser (nothing is sent anywhere), and a zip is read with File.slice, so a big one is never
// loaded whole. The logic helpers at the top need no DOM; create(api) builds the panel (main.js passes the api).
//
//   RCG.packs.open(fileOrFiles)   open a pack without the file chooser (a File, an array of Files, or a FileList)
//   RCG.packs.show()              show the panel
(function (RCG) {
  "use strict";
  const K = RCG.codes, Z = RCG.zip;
  const W = 585, H = 559, THUMB = 96, CONCURRENCY = 3, PAGE = 600, MAX_COLOURS = 256, MIN_SHARE = 0.5;

  // ---- Logic (no DOM) --------------------------------------------------------------------------------------

  const kindOf = name => (/\.png$/i.test(name) ? "png" : /\.pdn$/i.test(name) ? "pdn" : "other");
  const baseName = path => path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");

  /** A name with the spaces around "+" and "-" removed, lower case: "Field Coat - (Worn)" and "field coat-(worn)" compare equal. */
  const signKey = base => base.toLowerCase().replace(/\s*([+-])\s*/g, "$1");

  /** "shirt" for a name ending in "+" or holding "[+]", "pants" for "-" or "[-]", else null. A sign in the middle of a name
   *  ("Field Coat - (Worn)") counts only when `twins` (signKey of every name in the same folder) holds the same name with the
   *  opposite sign: on its own a mid-name dash is nearly always a separator ("Jacket - Edited") and a plus means "and". */
  function sheetFromName(name, twins) {
    // Only a known file type is cut off: the picker passes titles that have lost theirs already ("Vest v2.0 +").
    const base = name.replace(/\.(png|pdn|jpe?g|jfif|webp|gif|bmp|dds|tga)$/i, "").trim();
    if (/\[\+\]/.test(base) || /\+$/.test(base)) return "shirt";
    if (/\[-\]/.test(base) || /-$/.test(base)) return "pants";
    if (!twins) return null;
    for (const m of base.matchAll(/(^|[\s(\[])([+-])(?=$|[\s)\](])/g)) {
      const at = m.index + m[1].length, other = m[2] === "+" ? "-" : "+";
      if (twins.has(signKey(base.slice(0, at) + other + base.slice(at + 1)))) return m[2] === "+" ? "shirt" : "pants";
    }
    return null;
  }

  const hex = key => "#" + (key | (1 << 24)).toString(16).slice(1);

  /** The colours of a picture's drawn pixels as Map(rgb int -> count), or null when it has over 256 (not colour coded). */
  function colorCounts(data) {
    const map = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      map.set(key, (map.get(key) || 0) + 1);
      if (map.size > MAX_COLOURS) return null;
    }
    return map;
  }

  /** True when most drawn pixels of the picture (given as colorCounts) have a colour that a code of `sheet` matches. */
  function isCoded(counts, sheet) {
    if (!counts || !sheet) return false;
    let total = 0, matched = 0;
    for (const [key, n] of counts) {
      total += n;
      if (K.find(sheet, hex(key))) matched += n;
    }
    return matched > 0 && matched / total >= MIN_SHARE;
  }

  /** The id of `sheet` in project.codeSheets: an existing sheet that paints the same way, or the sheet added now. */
  function ensureSheet(project, sheet) {
    const sheets = project.codeSheets || (project.codeSheets = {}), sig = K.signature(sheet);
    for (const [id, s] of Object.entries(sheets)) if (K.signature(s) === sig) return id;
    let n = 1;
    while (`cs${n}` in sheets) n++;
    sheets[`cs${n}`] = JSON.parse(JSON.stringify(sheet));
    return `cs${n}`;
  }

  /** The code sheet id for a picture: the pack's sheet if the picture matches it, else null. Only the sheet loaded for the open
   *  pack is used: different makers use the same code colours for different things, so another pack's sheet must never apply. */
  function chooseCodes(project, counts, packSheet) {
    if (!counts) return null;
    if (packSheet && isCoded(counts, packSheet)) return ensureSheet(project, packSheet);
    return null;
  }

  /** A code sheet file ("rcg-code-sheet", the same as Import sheet) -> { name, tolerance, others, codes }. Throws Error with a plain reason. */
  function parseSheet(text, fileName) {
    const data = JSON.parse(text);
    if (!data || data.format !== "rcg-code-sheet") throw new Error('it is not a colour code sheet (format must be "rcg-code-sheet")');
    if (data.version !== 1) throw new Error(`version ${data.version} is not one this page understands (1)`);
    const sheet = { name: typeof data.name === "string" && data.name ? data.name.slice(0, 60) : fileName.replace(/\.[^.]+$/, "").slice(0, 60), tolerance: data.tolerance ?? 0, others: data.others ?? "keep", codes: data.codes };
    const problems = [];
    K.validate({ codeSheets: { sheet }, sheets: {} }, (path, message) => problems.push(`${path.replace(/^codeSheets\.sheet\.?/, "")}: ${message}`));
    if (problems.length) throw new Error(problems.slice(0, 3).join("; "));
    return sheet;
  }

  const byteText = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`);

  // ---- The panel -------------------------------------------------------------------------------------------

  /** api: { el, say, decodeUrl, gunzip, putImage, importPdnBytes, pictureLayer, project(), garment(), useGarment(sheet), addLayer(sheet, spec), finish(layer) } */
  function create(api) {
    const { el } = api;
    let items = [], packName = "", generation = 0, shown = PAGE, packSheet = null, observer = null;
    const queue = [];
    let active = 0;

    const filterPath = el("input", { type: "text", placeholder: "Folder contains...", title: "Show only files whose folder path contains this text" });
    const filterName = el("input", { type: "search", placeholder: "Search names..." });
    const sizeOnly = el("input", { type: "checkbox", title: "Hide pictures that are not 585x559. A picture's size is known once its tile has been shown." });
    const baseColour = el("input", { type: "color", value: "#bfbfbf", title: "Under a coded 585x559 picture, so the garment shows as cloth" });
    const sheetName = el("span", { className: "note", textContent: "none" });
    const status = el("p", { className: "note" });
    status.setAttribute("role", "status");
    filterPath.setAttribute("aria-label", "Path filter");
    filterName.setAttribute("aria-label", "Name search");
    baseColour.setAttribute("aria-label", "Base colour");
    const list = el("ul", { className: "pack-tiles" });
    const more = el("button", { type: "button", textContent: "Show more", hidden: true });
    const title = el("span", { className: "note", textContent: "No pack open." });
    const zipInput = el("input", { type: "file", accept: ".zip,.png,.pdn,application/zip,image/png", multiple: true, hidden: true });
    const folderInput = el("input", { type: "file", hidden: true });
    folderInput.setAttribute("webkitdirectory", "");
    const sheetInput = el("input", { type: "file", accept: ".json,application/json", hidden: true });
    const clearSheet = el("button", { type: "button", textContent: "Clear", disabled: true });
    const close = el("button", { type: "button", textContent: "Close" });
    const dialog = el("dialog", { className: "pack-panel", id: "pack-panel" },
      el("div", { className: "pack-head" }, el("h2", { textContent: "Asset pack" }), title, close),
      el("div", { className: "row" },
        el("button", { type: "button", textContent: "Open .zip or files", id: "pack-open-zip", onclick: () => zipInput.click() }),
        el("button", { type: "button", textContent: "Open folder", id: "pack-open-folder", onclick: () => folderInput.click() }),
        zipInput, folderInput),
      el("div", { className: "row pack-filters" }, filterPath, filterName,
        el("label", { className: "check" }, sizeOnly, "Template size only")),
      el("div", { className: "row pack-codes" }, el("span", { className: "note", textContent: "Pack code sheet:" }), sheetName,
        el("button", { type: "button", textContent: "Load sheet", id: "pack-load-sheet", onclick: () => sheetInput.click() }), clearSheet, sheetInput,
        el("label", { className: "check", title: "Used under a coded 585x559 picture" }, "Base colour", baseColour)),
      status, list, more);
    dialog.setAttribute("aria-label", "Asset pack");
    document.body.append(dialog);

    // ---- Opening a pack ----
    const item = (path, size, read) => ({ path, dir: path.slice(0, path.lastIndexOf("/") + 1), file: path.slice(path.lastIndexOf("/") + 1), title: baseName(path),
      size, kind: kindOf(path), read, dims: null, counts: undefined, thumb: null, state: null, error: null, layers: null, tile: null });
    const capped = (file, read) => async () => {
      if (file.size > Z.MAX_ENTRY) throw new Error(`${file.name} is over the ${Z.MAX_ENTRY / 1048576} MiB limit`);
      return read();
    };

    async function open(input) {
      const files = (input && typeof input.length === "number" && !input.name ? [...input] : [input]).filter(Boolean);
      const gen = ++generation, found = [], names = [];
      queue.length = 0;
      status.textContent = "Reading the file list...";
      show();
      for (const file of files) {
        try {
          const isZip = /\.zip$/i.test(file.name) || file.type === "application/zip";
          if (isZip) {
            const source = Z.fromBlob(file), entries = await Z.list(source), prefix = files.length > 1 ? file.name.replace(/\.zip$/i, "") + "/" : "";
            for (const e of entries) found.push(item(prefix + e.name, e.size, () => Z.extract(source, e, { inflateRaw: Z.streamInflate })));
          } else {
            const path = file.webkitRelativePath || file.name;
            found.push(item(path, file.size, capped(file, async () => new Uint8Array(await file.arrayBuffer()))));
          }
          names.push(file.webkitRelativePath ? file.webkitRelativePath.split("/")[0] : file.name);
        } catch (e) { api.say(`${file.name}: ${e instanceof Z.ZipError ? e.message : `could not be opened (${e.message})`}`); }
      }
      if (gen !== generation) return null;
      items = found.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
      twinCache.clear();
      const name = [...new Set(names)].length === 1 ? names[0] : `${names.length} files`;
      // A sheet belongs to one pack: opening a different pack drops it (a sheet loaded before the first pack is kept).
      if (packName && name !== packName && packSheet) { packSheet = null; sheetName.textContent = "none"; clearSheet.disabled = true; }
      packName = name;
      title.textContent = items.length ? `${packName}: ${items.length} files` : "Nothing to show.";
      shown = PAGE;
      render();
      return { name: packName, files: items.length, pictures: items.filter(i => i.kind !== "other").length };
    }

    function show() { if (!dialog.open) dialog.show(); }
    close.addEventListener("click", () => dialog.close());
    zipInput.addEventListener("change", () => { const files = [...zipInput.files]; zipInput.value = ""; if (files.length) open(files); });
    folderInput.addEventListener("change", () => { const files = [...folderInput.files]; folderInput.value = ""; if (files.length) open(files); });
    dialog.addEventListener("dragover", e => e.preventDefault());
    dialog.addEventListener("drop", e => { e.preventDefault(); if (e.dataTransfer.files.length) open([...e.dataTransfer.files]); });

    // ---- Pack code sheet ----
    sheetInput.addEventListener("change", async () => {
      const chosen = sheetInput.files[0];
      sheetInput.value = "";
      if (!chosen) return;
      try { packSheet = parseSheet(await chosen.text(), chosen.name); } catch (e) { return api.say(`${chosen.name} is not a good colour code sheet: ${e.message}.`); }
      sheetName.textContent = packSheet.name;
      clearSheet.disabled = false;
      refreshBadges();
    });
    clearSheet.addEventListener("click", () => { packSheet = null; sheetName.textContent = "none"; clearSheet.disabled = true; refreshBadges(); });

    const sheetsForBadge = () => (packSheet ? [packSheet] : []);
    const twinCache = new Map();   // folder -> signKey of each name in it, for sheetFromName
    function twinsIn(dir) {
      if (!twinCache.has(dir)) twinCache.set(dir, new Set(items.filter(i => i.dir === dir).map(i => signKey(i.title))));
      return twinCache.get(dir);
    }
    function codedBy(counts) { return counts ? sheetsForBadge().find(s => isCoded(counts, s)) : null; }
    function refreshBadges() {
      for (const it of items) if (it.tile && it.counts) markCoded(it);
    }
    function markCoded(it) {
      const sheet = codedBy(it.counts), badge = it.tile.querySelector(".badge");
      badge.hidden = !sheet;
      if (sheet) badge.title = `Colours match the code sheet "${sheet.name || "sheet"}"`;
    }

    // ---- Filtering and tiles ----
    const isTemplate = it => it.dims && it.dims.w === W && it.dims.h === H;
    function visible(it) {
      if (sizeOnly.checked && (it.kind === "other" || (it.dims && !isTemplate(it)))) return false;
      if (filterPath.value && !it.dir.toLowerCase().includes(filterPath.value.trim().toLowerCase())) return false;
      if (filterName.value && !it.file.toLowerCase().includes(filterName.value.trim().toLowerCase())) return false;
      return true;
    }

    function tileFor(it) {
      const def = sheetFromName(it.title, twinsIn(it.dir)) || api.garment(), buttons = [];
      const thumb = el("div", { className: "thumb" }, it.thumb || el("span", { className: "note", textContent: it.kind === "other" ? "not a picture" : "..." }),
        el("span", { className: "badge", textContent: "coded", hidden: true }));
      const tile = el("li", { className: `pack-tile${it.kind === "other" ? " other" : ""}`, title: it.path },
        thumb, el("b", { textContent: it.title }), el("small", { className: "info" }));
      if (it.kind !== "other") {
        for (const sheet of ["shirt", "pants"]) {
          const button = el("button", { type: "button", textContent: `Add to ${sheet}`, className: sheet === def ? "primary" : "" });
          button.addEventListener("click", () => add(it, sheet, button));
          buttons.push(button);
        }
        tile.append(el("div", { className: "row" }, ...buttons));
      }
      it.tile = tile;
      info(it);
      if (it.counts) markCoded(it);
      return tile;
    }
    function info(it) {
      const small = it.tile.querySelector(".info");
      if (it.error) { small.textContent = it.error; small.className = "info bad"; return; }
      const dims = it.dims ? `${it.dims.w}x${it.dims.h}${it.layers ? `, ${it.layers} layers` : ""}` : "";
      small.textContent = [dims, byteText(it.size)].filter(Boolean).join(" - ");
      small.className = `info${isTemplate(it) ? " fits" : ""}`;
    }

    function render() {
      observer?.disconnect();
      observer = new IntersectionObserver(entries => {
        for (const e of entries) {
          const it = e.target.item;
          if (!e.isIntersecting || !it || it.state) continue;
          it.state = "queued";
          queue.push(it);
        }
        pump();
      }, { root: list, rootMargin: "300px" });
      const all = items.filter(visible), page = all.slice(0, shown);
      list.replaceChildren(...page.map(it => {
        const tile = tileFor(it);
        tile.item = it;
        if (it.kind !== "other") observer.observe(tile);
        return tile;
      }));
      more.hidden = all.length <= shown;
      more.textContent = `Show more (${all.length - shown} left)`;
      status.textContent = items.length ? `${all.length} of ${items.length} files match.${all.length > shown ? ` Showing the first ${shown}.` : ""}` : "";
    }
    let timer = 0;
    const later = () => { clearTimeout(timer); timer = setTimeout(() => { shown = PAGE; render(); }, 150); };
    filterPath.addEventListener("input", later);
    filterName.addEventListener("input", later);
    sizeOnly.addEventListener("change", later);
    more.addEventListener("click", () => { shown += PAGE; render(); });

    // ---- Thumbnails, a few at a time ----
    function pump() {
      while (active < CONCURRENCY && queue.length) {
        const it = queue.shift(), gen = generation;
        if (!it.tile || !it.tile.isConnected) { it.state = null; continue; }
        active++;
        load(it).catch(e => { it.error = `could not read (${e.message})`; }).finally(() => {
          active--;
          if (gen === generation && it.tile) { it.state = "done"; refresh(it); }
          pump();
        });
      }
    }

    // A small canvas picture of PNG bytes; the object URL is revoked as soon as the picture is drawn.
    async function drawn(png, wantPixels) {
      const url = URL.createObjectURL(new Blob([png], { type: "image/png" }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const w = image.naturalWidth, h = image.naturalHeight, canvas = Object.assign(document.createElement("canvas"), { width: THUMB, height: THUMB });
        const k = Math.min(THUMB / w, THUMB / h), dw = Math.max(1, Math.round(w * k)), dh = Math.max(1, Math.round(h * k));
        canvas.getContext("2d").drawImage(image, (THUMB - dw) >> 1, (THUMB - dh) >> 1, dw, dh);
        let counts = null;
        if (wantPixels && w * h <= 1000000) {
          const full = Object.assign(document.createElement("canvas"), { width: w, height: h }), ctx = full.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(image, 0, 0);
          counts = colorCounts(ctx.getImageData(0, 0, w, h).data);
        }
        return { w, h, canvas, counts };
      } finally { URL.revokeObjectURL(url); }
    }

    async function load(it) {
      const bytes = await it.read();
      if (it.kind === "pdn") {
        const head = RCG.pdn.header(bytes);
        if (head.width) it.dims = { w: head.width, h: head.height };
        it.layers = head.layers;
        if (head.thumbnail) it.thumb = (await drawn(head.thumbnail, false)).canvas;
      } else {
        const got = await drawn(bytes, true);
        it.dims = { w: got.w, h: got.h };
        it.thumb = got.canvas;
        it.counts = got.counts || null;
      }
    }

    // A tile's data arrived: draw it, and drop the tile when "template size only" is on and the picture is another size.
    function refresh(it) {
      const tile = it.tile, box = tile.querySelector(".thumb");
      if (it.thumb) box.replaceChildren(it.thumb, box.querySelector(".badge"));
      else if (it.error) box.querySelector(".note")?.replaceChildren("no preview");
      info(it);
      if (it.counts) markCoded(it);
      if (sizeOnly.checked && it.dims && !isTemplate(it)) { tile.hidden = true; status.textContent = `${items.filter(visible).length} of ${items.length} files match.`; }
    }

    // ---- Adding ----
    const dataUrl = bytes => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob([bytes], { type: "image/png" }));
    });

    async function add(it, sheet, button) {
      button.disabled = true;
      try {
        const bytes = await it.read();
        if (it.kind === "pdn") {
          api.useGarment(sheet);
          await api.importPdnBytes(bytes, it.file, sheet, (layers, imageOf) => {
            let coded = 0;
            for (const layer of layers) {
              const id = chooseCodes(api.project(), colorCounts(imageOf(layer).data), packSheet);
              if (id) { layer.codes = id; coded++; }
            }
            if (coded) api.say(`${coded} layer${coded === 1 ? "" : "s"} use a colour code sheet.`);
          });
          return;
        }
        const url = await dataUrl(bytes), image = await api.decodeUrl(url);
        // From here on nothing waits, so the whole add is one commit (one undo step).
        api.useGarment(sheet);
        const key = api.putImage(url, image), layer = api.addLayer(sheet, api.pictureLayer(it.title, key, image));
        const codes = chooseCodes(api.project(), colorCounts(image.data), packSheet);
        let note = "";
        if (codes) {
          layer.codes = codes;
          note = ` Colour codes: ${api.project().codeSheets[codes].name || codes}.`;
          if (image.width === W && image.height === H) { layer.base = baseColour.value; note += ` Base colour ${layer.base}.`; }
        }
        api.finish(layer);
        api.say(`Added ${it.title} to the ${sheet}.${note}`);
        refreshBadges();
      } catch (e) { api.say(`${it.file} could not be added (${e instanceof Error ? e.message : e}).`); }
      finally { button.disabled = false; }
    }

    const panel = { open, show };
    Object.assign(RCG.packs, panel);
    return panel;
  }

  RCG.packs = { kindOf, sheetFromName, signKey, colorCounts, isCoded, ensureSheet, chooseCodes, parseSheet, create };
})(globalThis.RCG || (globalThis.RCG = {}));
