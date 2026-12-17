// The editor's controls on the page: the layers panel, the layer inspector, the paint tools, and the move,
// scale and rotate handles on the flat sheet. Drag a picture or text on the 3D preview to move it.
// Everything that changes the project goes through api.commit(), so each action is one undo step.
(function (RCG) {
  "use strict";
  const E = RCG.editor, P = RCG.project, C = RCG.compose, O = RCG.outfit;
  const { W, H, RECTS, PARTS } = RCG.template;

  const PART_NAMES = { torso: "Torso", rarm: "Right arm", larm: "Left arm", rleg: "Right leg", lleg: "Left leg" };
  const FACE_NAMES = { front: "front", back: "back", right: "right side", left: "left side", top: "top", bottom: "bottom" };
  const KIND_NAMES = { garment: "Garment", image: "Picture", fill: "Fill", text: "Text", paint: "Paint", detail: "Detail", shade: "Shade" };
  const HANDLE = 9, TURN_HANDLE = 18;   // pointer reach and the turn handle's distance, in screen pixels

  const paletteCache = new WeakMap();   // decoded picture -> its colours, found once

  /** api: { project(), commit(group), update(), say(text), save(blob, name), el, garment(), pictures(), addPicture(file) -> key, composer, hooks, pickOpts(), refresh(), dropPicture(layer), flat, model, redraw() } */
  function create(api) {
    const baseApi = api;
    const { el } = api, $ = id => document.getElementById(id);
    const state = { tool: "move", selected: null, drag: null, sym: false, pickFor: null };

    const sheetName = () => api.garment();
    const layers = () => api.project().sheets[sheetName()];
    const current = () => layers().find(l => l.id === state.selected) || null;
    const nameOf = l => l.name || (l.kind === "garment" ? O.byId.get(l.item)?.name : null)
      || (l.kind === "detail" ? RCG.details?.byId.get(l.detail)?.name : null) || KIND_NAMES[l.kind] || l.kind;
    const placeable = l => l && (l.kind === "image" || l.kind === "text");

    // ---- The layers list ---------------------------------------------------------------------------------

    function select(layer) {
      state.selected = layer ? layer.id : null;
      render();
      api.redraw();
    }

    function renderList() {
      const list = $("layer-list"), all = layers();
      $("layers-count").textContent = `${all.length} layer${all.length === 1 ? "" : "s"}, top first`;
      list.replaceChildren(...[...all].reverse().map(layer => {
        const button = (text, title, onClick, pressed, disabled) => {
          const b = el("button", { type: "button", textContent: text, title, disabled: !!disabled });
          if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
          b.addEventListener("click", e => { e.stopPropagation(); onClick(); });
          return b;
        };
        const name = el("button", { type: "button", className: "name", textContent: nameOf(layer) + (layer.link !== undefined ? " [linked]" : ""), title: layer.link !== undefined ? "Linked: shares its colour, texture, opacity, blend and visibility with the other half of the same garment. Select. Double-click to rename." : "Select. Double-click to rename." }, el("small", { textContent: KIND_NAMES[layer.kind] || layer.kind }));
        name.addEventListener("click", () => select(layer));
        name.addEventListener("dblclick", () => { select(layer); $("insp-name")?.focus(); $("insp-name")?.select(); });
        const row = el("li", { className: `layer${layer.id === state.selected ? " selected" : ""}${layer.hidden ? " off" : ""}` },
          name,
          button(layer.hidden ? "Show" : "Hide", "Hide or show this layer", () => { layer.hidden = !layer.hidden; if (!layer.hidden) delete layer.hidden; P.syncLink(api.project(), layer); api.commit(); renderList(); }, !!layer.hidden),
          button(layer.locked ? "Unlock" : "Lock", "A locked layer cannot be edited or removed", () => { layer.locked = !layer.locked; if (!layer.locked) delete layer.locked; api.commit(); render(); }, !!layer.locked),
          button("Up", "Draw this layer above the next one", () => { if (E.reorder(api.project(), sheetName(), layer, 1)) { api.commit(); api.refresh(); } }),
          button("Down", "Draw this layer below the next one", () => { if (E.reorder(api.project(), sheetName(), layer, -1)) { api.commit(); api.refresh(); } }),
          button("Remove", "Remove this layer", () => removeLayer(layer), undefined, layer.locked));
        return row;
      }));
      if (!all.length) list.append(el("li", { className: "empty", textContent: "No layers yet. Wear something in the wardrobe, or add one above." }));
    }

    function removeLayer(layer) {
      const all = layers();
      all.splice(all.indexOf(layer), 1);
      if (layer.kind === "image") api.dropPicture(layer);
      if (state.selected === layer.id) state.selected = null;
      api.commit();
      api.refresh();
    }

    // ---- The inspector -------------------------------------------------------------------------------------

    const anchorOptions = () => [["sheet", "Whole sheet"], ...PARTS[sheetName()].flatMap(part => [
      [`${part}.wrap`, `${PART_NAMES[part]}, all the way around`],
      ...Object.keys(RECTS[part]).map(face => [`${part}.${face}`, `${PART_NAMES[part]} ${FACE_NAMES[face]}`])])];

    function renderInspector() {
      const box = $("inspector"), layer = current();
      if (!layer) return box.replaceChildren(el("p", { className: "note", textContent: "Select a layer to change it. Pictures and text can be dragged on the template (with handles) or on the character." }));
      // Every edit below goes through this commit: a linked layer first copies its shared settings to its other half,
      // so one history step (and one undo) covers both. Settings that are not shared are not touched.
      const api = Object.assign(Object.create(baseApi), { commit: g => { if (layer.link !== undefined) P.syncLink(baseApi.project(), layer); baseApi.commit(g); } });
      const form = el("div", { className: "editor" }), locked = !!layer.locked;
      let n = 0;
      const row = (label, control) => {
        control.id = control.id || `insp-${layer.id}-${n++}`;
        if (locked && control.tagName !== "BUTTON") control.disabled = true;
        form.append(el("label", { textContent: label, htmlFor: control.id }), control);
        return control;
      };
      const group = key => `${layer.id}:${key}`;
      const slider = (label, key, min, max, get, put, step = 1) => {
        const input = row(label, el("input", { type: "range", min, max, step, value: get() }));
        input.addEventListener("input", () => { put(+input.value); api.commit(group(key)); });
        return input;
      };
      const select2 = (label, options, value, put) => {
        const input = row(label, el("select", {}, ...options.map(([v, t]) => el("option", { value: v, textContent: t }))));
        input.value = value;
        input.addEventListener("change", () => { put(input.value); api.commit(); });
        return input;
      };
      const colour = (label, key, fallback) => {
        const input = row(label, el("input", { type: "color", value: layer[key] || fallback }));
        input.addEventListener("input", () => { layer[key] = input.value; api.commit(group(key)); });
      };
      const check = (label, get, put) => {
        const input = row(label, el("input", { type: "checkbox", checked: !!get() }));
        input.addEventListener("change", () => { put(input.checked); api.commit(); if (layer.kind === "paint") syncTools(); });
      };

      const name = row("Name", el("input", { type: "text", id: "insp-name", value: layer.name || "", maxLength: 60, placeholder: nameOf(layer) }));
      name.addEventListener("input", () => { if (name.value) layer.name = name.value; else delete layer.name; api.commit(group("name")); });
      name.addEventListener("change", renderList);

      if (layer.kind === "text") {
        const text = row("Text", el("input", { type: "text", value: layer.text, maxLength: 40 }));
        text.addEventListener("input", () => { layer.text = text.value || " "; api.commit(group("text")); });
        select2("Font", P.FONTS.map(f => [f, f]), layer.font || "pixel", v => { layer.font = v; });
        colour("Colour", "color", "#ffffff");
        slider("Outline", "outline", 0, 6, () => layer.outline || 0, v => { layer.outline = v; });
        colour("Outline colour", "outlineColor", "#000000");
        slider("Shadow", "shadow", 0, 6, () => layer.shadow || 0, v => { layer.shadow = v; });
        colour("Shadow colour", "shadowColor", "#000000");
      }
      if (placeable(layer)) {
        select2("Placed on", anchorOptions(), layer.anchor || "sheet", v => { layer.anchor = v; });
        const wrap = (layer.anchor || "").endsWith(".wrap"), around = wrap ? C.WRAP[layer.anchor.split(".")[0]] : null;
        if (around) slider("Around the body", "x", 0, around.C, () => Math.round(((layer.x ?? 0.5) * around.w) % around.C), v => { layer.x = v / around.w; });
        else slider("Left / right %", "x", 0, 100, () => Math.round((layer.x ?? 0.5) * 100), v => { layer.x = v / 100; });
        slider("Up / down %", "y", 0, 100, () => Math.round((layer.y ?? 0.5) * 100), v => { layer.y = v / 100; });
        if (layer.kind === "image") slider("Size %", "scale", 2, 300, () => Math.round((layer.scale ?? 1) * 100), v => { layer.scale = v / 100; });
        else slider("Size (px high)", "size", 4, 64, () => Math.round(layer.size ?? 14), v => { layer.size = v; });
        slider("Turn", "rot", -180, 180, () => Math.round(layer.rot || 0), v => { layer.rot = v; });
        if (layer.kind === "image") check("Flip picture", () => layer.mirror, v => { layer.mirror = v; });
        const fit = el("button", { type: "button", textContent: "Fit to region", title: "Scale to fill the region it is placed on, centred" });
        fit.disabled = locked;
        fit.addEventListener("click", () => { if (E.fit(layer, C.sizeOf(layer, api.pictures()))) { api.commit(); renderInspector(); } });
        form.append(el("span"), fit);
        check("Also on the other side", () => layer.sym, v => { layer.sym = v; });
      }
      if (layer.kind === "fill") {
        const parts = PARTS[sheetName()];
        for (const part of parts) {
          const on = (layer.regions || []).includes(part);
          check(PART_NAMES[part], () => on, v => {
            const set = new Set(layer.regions || []);
            if (v) set.add(part); else set.delete(part);
            layer.regions = parts.filter(p => set.has(p));
          });
        }
        colour("Colour", "color", "#b03a2e");
        colour("Accent colour", "color2", "#6e2018");
        select2("Pattern", RCG.fabric.PATTERNS.map(p => [p, p]), layer.pattern || "Solid", v => { layer.pattern = v; });
        const band = () => layer.band || [0, 1];
        slider("From top %", "band0", 0, 99, () => Math.round(band()[0] * 100), v => { layer.band = [Math.min(v / 100, band()[1] - 0.01), band()[1]]; if (layer.band[0] <= 0 && layer.band[1] >= 1) delete layer.band; });
        slider("To %", "band1", 1, 100, () => Math.round(band()[1] * 100), v => { layer.band = [band()[0], Math.max(v / 100, band()[0] + 0.01)]; if (layer.band[0] <= 0 && layer.band[1] >= 1) delete layer.band; });
        check("Also on the other side", () => layer.sym, v => { layer.sym = v; });
      }
      if ((layer.kind === "detail" || layer.kind === "shade") && RCG.details) {
        // One control per catalog param (js/details.js); values live in layer.params.
        const entry = RCG.details.byId.get(layer.kind === "shade" ? "shade" : layer.detail);
        if (!layer.params) layer.params = {};
        for (const p of entry ? entry.params : []) {
          const get = () => layer.params[p.key] ?? p.default, put = v => { layer.params[p.key] = v; };
          if (p.type === "color") {
            const input = row(p.label, el("input", { type: "color", value: get() }));
            input.addEventListener("input", () => { put(input.value); api.commit(group(p.key)); });
          } else if (p.type === "number" || p.type === "int") slider(p.label, p.key, p.min, p.max, get, put, p.step || 1);
          else if (p.type === "choice") select2(p.label, p.choices.map(c => [c, c]), get(), put);
          else if (p.type === "boolean") check(p.label, get, put);
        }
      }
      if (layer.kind === "paint") {
        form.append(el("span", { textContent: "Strokes" }), el("span", { textContent: `${layer.strokes.length}` }));
        check("Mirror strokes", () => layer.sym, v => { layer.sym = v; });
        const clear = el("button", { type: "button", textContent: "Clear strokes", disabled: locked || !layer.strokes.length });
        clear.addEventListener("click", () => { layer.strokes = []; api.commit(); renderInspector(); });
        form.append(el("span"), clear);
      }
      if (layer.kind === "image" && RCG.recolour) recolourControls();
      if (layer.kind === "image" && RCG.codes) codeControls();
      if (layer.kind === "image" && RCG.codes && (layer.anchor || "sheet") === "sheet" && (sheetName() === "shirt" || sheetName() === "pants")) baseControls();
      if (layer.kind === "image" && RCG.parttools && (layer.anchor || "sheet") === "sheet" && (sheetName() === "shirt" || sheetName() === "pants")) partControls();
      if (layer.kind === "image" && RCG.keyFills) keyFillControls();
      if (layer.kind === "image" && (sheetName() === "shirt" || sheetName() === "pants")) linkControls();
      slider("Opacity %", "opacity", 0, 100, () => Math.round((layer.opacity ?? 1) * 100), v => { layer.opacity = v / 100; });
      select2("Blend", P.BLENDS.map(b => [b, b]), layer.blend || "normal", v => { layer.blend = v; });
      // Clip: show only over the cloth below (for wear, dirt and pattern overlays), never on bare skin.
      if (layer.kind === "image" || layer.kind === "text" || layer.kind === "paint")
        check("Only on the cloth below", () => layer.clip === true, v => { if (v) layer.clip = true; else delete layer.clip; });
      box.replaceChildren(form);

      // Body parts (js/parttools.js): move a part's side faces up or down, copy or mirror a limb, trim a band.
      // Every edit changes layer.shift / layer.limbs / layer.trim and goes through api.commit(), so undo works.
      function partControls() {
        const PT = RCG.parttools, image = api.pictures()[/^img:(.+)$/.exec(layer.src || "")?.[1]];
        if (!image || !PT.fits(image)) return;
        const parts = PARTS[sheetName()], limbsOf = parts.filter(p => PT.PAIRS[p]), tidy = key => { if (Array.isArray(layer[key]) ? !layer[key].length : !Object.keys(layer[key] || {}).length) delete layer[key]; };
        form.append(el("span", { className: "note", textContent: "Body parts" }), el("span", { className: "note", textContent: "Move, copy or trim parts of the picture without editing it." }));
        for (const part of parts) {
          const h = RCG.template.RECTS[part].front[3];
          slider(`${PART_NAMES[part]} up / down`, `shift-${part}`, -h, h, () => layer.shift?.[part] || 0, v => {
            if (v) (layer.shift ||= {})[part] = v; else { delete layer.shift?.[part]; tidy("shift"); }
          });
        }
        const partSelect = (value, put, list = parts) => {
          const s = el("select", {}, ...list.map(p => el("option", { value: p, textContent: PART_NAMES[p] })));
          s.value = value; s.disabled = locked; s.addEventListener("change", () => { put(s.value); api.commit(); renderInspector(); });
          return s;
        };
        const remove = (key, i) => {
          const b = el("button", { type: "button", textContent: "Remove", disabled: locked });
          b.addEventListener("click", () => { layer[key].splice(i, 1); tidy(key); api.commit(); renderInspector(); });
          return b;
        };
        (layer.limbs || []).forEach((l, i) => {
          const from = partSelect(l.from, v => { l.from = v; if (PT.PAIRS[v] !== l.to) l.to = PT.PAIRS[v] || l.to; }, limbsOf);
          const to = partSelect(l.to, v => { l.to = v; if (PT.PAIRS[v] !== l.from) l.from = PT.PAIRS[v] || l.from; }, limbsOf);
          const mode = el("select", {}, ...PT.MODES.map(m => el("option", { value: m, textContent: { copy: "copy", move: "move", swap: "swap" }[m] })));
          mode.value = l.mode; mode.disabled = locked; mode.addEventListener("change", () => { l.mode = mode.value; api.commit(); });
          form.append(el("span", { textContent: `Limb ${i + 1}` }), el("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, mode, from, el("span", { textContent: "to" }), to, remove("limbs", i)));
        });
        const addLimb = el("button", { type: "button", textContent: "Add limb copy", disabled: locked || !parts.some(p => PT.PAIRS[p]), title: "Mirror one arm onto the other (or one leg onto the other)" });
        addLimb.addEventListener("click", () => {
          const from = parts.find(p => PT.PAIRS[p]);
          (layer.limbs ||= []).push({ from, to: PT.PAIRS[from], mode: "copy" }); api.commit(); renderInspector();
        });
        (layer.trim || []).forEach((t, i) => {
          const part = partSelect(t.part, v => { t.part = v; });
          form.append(el("span", { textContent: `Trim ${i + 1}` }), el("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, part, remove("trim", i)));
          const range = (label, key) => {
            const input = row(`  ${label} %`, el("input", { type: "range", min: 0, max: 100, step: 1, value: Math.round(t[key] * 100) }));
            input.addEventListener("input", () => { t[key] = +input.value / 100; api.commit(group(`trim${i}${key}`)); });
          };
          range("from top", "from"); range("to", "to");
          form.append(el("span"), el("div", { style: "display:flex;gap:8px;flex-wrap:wrap" }, ...PT.SIDES.map(f => {
            const c = el("input", { type: "checkbox", checked: !t.faces || t.faces.includes(f), disabled: locked });
            c.addEventListener("change", () => {
              const on = new Set(t.faces || PT.SIDES); if (c.checked) on.add(f); else on.delete(f);
              if (!on.size) { c.checked = true; return; }
              if (on.size === PT.SIDES.length) delete t.faces; else t.faces = PT.SIDES.filter(x => on.has(x));
              api.commit();
            });
            return el("label", { style: "display:inline-flex;gap:3px" }, c, el("span", { textContent: FACE_NAMES[f] }));
          })));
        });
        const addTrim = el("button", { type: "button", textContent: "Add trim", disabled: locked, title: "Clear a band of a part's side faces, for example to shorten a sleeve" });
        addTrim.addEventListener("click", () => { (layer.trim ||= []).push({ part: parts[1] || parts[0], from: 0.7, to: 1 }); api.commit(); renderInspector(); });
        form.append(el("span"), el("div", { style: "display:flex;gap:8px" }, addLimb, addTrim));
      }

      // Recolour (js/recolour.js): hue shift or tint of the picture's own colours, keeping its shading and outlines.
      // Steps are applied in order. "Pick" then a click on the template reads the colour from the picture there.
      function recolourControls() {
        const steps = layer.recolour || [], pct = v => Math.round(v * 100);
        const sub = (label, control) => row(label, control);
        form.append(el("span", { textContent: "Recolour", style: "font-weight:600" }), el("span", { textContent: steps.length ? `${steps.length} step${steps.length === 1 ? "" : "s"}` : "none" }));
        steps.forEach((e, j) => {
          const at = (key, fallback) => (e[key] ?? fallback), g = key => group(`rc${j}${key}`);
          const sl = (label, key, min, max, fallback, scale = 100, step = 1) => {
            const input = sub(`  ${label}`, el("input", { type: "range", min, max, step, value: Math.round(at(key, fallback) * scale) }));
            input.addEventListener("input", () => { e[key] = +input.value / scale; api.commit(g(key)); });
          };
          const mode = sub(`Step ${j + 1}`, el("select", {}, el("option", { value: "shift", textContent: "Shift colour" }), el("option", { value: "tint", textContent: "Tint to a colour" })));
          mode.value = e.mode;
          mode.addEventListener("change", () => { e.mode = mode.value; if (e.mode === "tint" && !e.to) e.to = "#556b2f"; api.commit(); renderInspector(); });
          if (e.mode === "tint") {
            const to = sub("  New colour", el("input", { type: "color", value: e.to || "#556b2f" }));
            to.addEventListener("input", () => { e.to = to.value; api.commit(g("to")); });
          } else {
            sl("Hue (degrees)", "hue", -180, 180, 0, 1);
            sl("Saturation", "saturation", -100, 100, 0);
            sl("Lightness", "lightness", -100, 100, 0);
          }
          sl("Keep dark lines", "keepDark", 0, 100, 0.12);
          sl("Keep greys", "keepGrey", 0, 100, e.mode === "tint" ? 0.06 : 0);
          const only = sub("  Only some colours", el("input", { type: "checkbox", checked: !!e.select }));
          only.addEventListener("change", () => {
            if (only.checked) e.select = { color: "#c8a064", chroma: 10 }; else delete e.select;
            api.commit(); renderInspector();
          });
          if (e.select) {
            const color = sub("  Select colour", el("input", { type: "color", value: e.select.color }));
            color.addEventListener("input", () => { e.select.color = color.value; api.commit(g("selc")); });
            const picked = el("button", { type: "button", textContent: state.pickFor?.layer === layer.id && state.pickFor.step === j ? "Click the template..." : "Pick from template", title: "Then click the picture on the flat template to take its colour" });
            picked.addEventListener("click", () => { state.pickFor = { layer: layer.id, step: j }; api.say("Click the picture on the flat template to take a colour."); renderInspector(); });
            if (locked) picked.disabled = true;
            form.append(el("span"), picked);
            if (e.select.chroma !== undefined) {
              // Closeness in colour, lightness aside: keeps a cloth's light and dark shades, leaves other colours alone.
              const close = sub("  Closeness", el("input", { type: "range", min: 1, max: 60, step: 1, value: e.select.chroma }));
              close.addEventListener("input", () => { e.select.chroma = +close.value; api.commit(g("selk")); });
            } else {
              const range = sub("  Hue range", el("input", { type: "range", min: 0, max: 180, step: 1, value: e.select.hue ?? 30 }));
              range.addEventListener("input", () => { e.select.hue = +range.value; api.commit(g("selh")); });
              const sat = sub("  Least colourful %", el("input", { type: "range", min: 0, max: 100, step: 1, value: pct(e.select.minSat ?? 0.15) }));
              sat.addEventListener("input", () => { e.select.minSat = +sat.value / 100; api.commit(g("sels")); });
            }
          }
          const remove = el("button", { type: "button", textContent: "Remove step", disabled: locked });
          remove.addEventListener("click", () => { steps.splice(j, 1); if (!steps.length) delete layer.recolour; api.commit(); renderInspector(); });
          form.append(el("span"), remove);
        });
        const add = el("button", { type: "button", textContent: "Add recolour step", disabled: locked || steps.length >= 8 });
        add.addEventListener("click", () => { (layer.recolour || (layer.recolour = [])).push({ mode: "tint", to: "#556b2f" }); api.commit(); renderInspector(); });
        form.append(el("span"), add);
      }

      // Same garment as: pair this picture with one on the other sheet (a coat's top and its skirt). The pair then
      // shares the settings in P.LINKED; choosing one here makes this layer's settings win.
      function linkControls() {
        const project = api.project(), other = sheetName() === "shirt" ? "pants" : "shirt";
        const mates = project.sheets[other].filter(l => l.kind === "image");
        const mine = P.linkedLayers(project, layer).find(l => mates.includes(l));
        const pick = row("Same garment as", el("select", {}, el("option", { value: "", textContent: "none" }),
          ...mates.map(l => el("option", { value: l.id, textContent: `${other}: ${nameOf(l)} (${l.id})` }))));
        pick.value = mine ? mine.id : "";
        pick.addEventListener("change", () => {
          if (layer.link !== undefined) P.unlink(project, layer);
          const chosen = mates.find(l => l.id === pick.value);
          if (chosen) P.linkLayers(project, layer, chosen);
          api.commit(); renderList(); renderInspector();
        });
      }

      // Base colour (js/codes.js applyBase): fills the inside of the template faces under a 585x559 picture.
      function baseControls() {
        const image = api.pictures()[/^img:(.+)$/.exec(layer.src || "")?.[1]];
        if (!image || !RCG.codes.baseFits(image)) return;
        const on = row("Base colour", el("input", { type: "checkbox", checked: !!layer.base, title: "Fill the inside" }));
        const pick = row("Fill the inside", el("input", { type: "color", value: layer.base || "#ffffff", disabled: !layer.base }));
        on.addEventListener("change", () => {
          if (on.checked) layer.base = pick.value; else delete layer.base;
          api.commit(); renderInspector();
        });
        pick.addEventListener("input", () => { if (!layer.base) return; layer.base = pick.value; api.commit(group("base")); });

        // Fabric texture under the base colour: a project picture tiled from the sheet's top-left, blended over the base.
        const project = api.project(), names = {};
        for (const sheet of P.SHEETS) for (const l of project.sheets[sheet]) if (l.kind === "image" && l.name && !(l.src in names)) names[l.src] = l.name;
        const keys = Object.keys(project.images || {}).filter(k => `img:${k}` !== layer.src);
        const tex = row("Texture", el("select", {}, el("option", { value: "", textContent: "None" }),
          ...keys.map(k => el("option", { value: `img:${k}`, textContent: names[`img:${k}`] || k }))));
        if (layer.texture && !keys.includes(layer.texture.slice(4))) tex.append(el("option", { value: layer.texture, textContent: `${layer.texture} (missing)` }));
        tex.value = layer.texture || "";
        tex.disabled = locked || !layer.base;
        const blend = row("Texture blend", el("select", {}, ...RCG.codes.TEXTURE_BLENDS.map(b => el("option", { value: b, textContent: b }))));
        blend.value = layer.textureBlend || "multiply";
        const opacity = row("Texture opacity %", el("input", { type: "range", min: 0, max: 100, step: 1, value: Math.round((layer.textureOpacity ?? 1) * 100) }));
        blend.disabled = opacity.disabled = locked || !layer.base || !layer.texture;
        tex.addEventListener("change", () => {
          if (tex.value) layer.texture = tex.value; else { delete layer.texture; delete layer.textureBlend; delete layer.textureOpacity; }
          api.commit(); renderInspector();
        });
        blend.addEventListener("change", () => { if (blend.value === "multiply") delete layer.textureBlend; else layer.textureBlend = blend.value; api.commit(); });
        opacity.addEventListener("input", () => { layer.textureOpacity = +opacity.value / 100; api.commit(group("texopacity")); });
        const file = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
        const add = el("button", { type: "button", textContent: "Texture...", title: "Add a picture file as a project picture and use it as the texture", disabled: locked || !layer.base });
        add.addEventListener("click", () => file.click());
        file.addEventListener("change", async () => {
          const chosen = file.files[0];
          file.value = "";
          if (!chosen) return;
          const key = await api.addPicture(chosen);
          if (!key) return;
          layer.texture = `img:${key}`;
          api.commit(); renderInspector();
        });
        form.append(el("span"), el("div", { style: "display:flex;gap:8px" }, add, file));
      }

      // Key fills (js/keyfills.js): each flat key colour of the picture gets its own colour, shading and texture.
      function keyFillControls() {
        const image = api.pictures()[/^img:(.+)$/.exec(layer.src || "")?.[1]];
        if (!image) return;
        const project = api.project(), fills = layer.keyFills || [], names = {};
        for (const sh of P.SHEETS) for (const l of project.sheets[sh]) if (l.kind === "image" && l.name && !(l.src in names)) names[l.src] = l.name;
        const keys = Object.keys(project.images || {}).filter(k => `img:${k}` !== layer.src);
        const swatch = (color, size = 18) => el("span", { title: color, style: `display:inline-block;width:${size}px;height:${size}px;border:1px solid #888;border-radius:3px;vertical-align:middle;background:${color}` });
        const drop = () => { if (!layer.keyFills.length) delete layer.keyFills; };
        const wrap = el("div", { style: "grid-column:1 / -1" }, el("p", { className: "note", textContent: "Key fills: give a flat colour of the picture its own colour and fabric texture. They run before the colour codes and win over them." }));
        fills.forEach(f => {
          const fillPick = el("input", { type: "color", value: f.fill, style: "width:36px;height:24px;padding:0", ariaLabel: `Colour for ${f.color}`, disabled: locked });
          const shade = el("input", { type: "checkbox", checked: f.shade === true, disabled: locked, title: "Scale the fill by the pixel's lightness, so shade steps of the key colour are kept" });
          const tex = el("select", { ariaLabel: `Texture for ${f.color}`, disabled: locked }, el("option", { value: "", textContent: "No texture" }),
            ...keys.map(k => el("option", { value: `img:${k}`, textContent: names[`img:${k}`] || k })));
          if (f.texture && !keys.includes(f.texture.slice(4))) tex.append(el("option", { value: f.texture, textContent: `${f.texture} (missing)` }));
          tex.value = f.texture || "";
          const blend = el("select", { ariaLabel: `Texture blend for ${f.color}`, disabled: locked || !f.texture }, ...RCG.codes.TEXTURE_BLENDS.map(b => el("option", { value: b, textContent: b })));
          blend.value = f.textureBlend || "multiply";
          const opacity = el("input", { type: "range", min: 0, max: 100, step: 1, value: Math.round((f.textureOpacity ?? 1) * 100), ariaLabel: `Texture opacity for ${f.color}`, disabled: locked || !f.texture });
          const remove = el("button", { type: "button", textContent: "Remove", disabled: locked });
          fillPick.addEventListener("input", () => { f.fill = fillPick.value; api.commit(group(`kf${f.color}`)); });
          shade.addEventListener("change", () => { if (shade.checked) f.shade = true; else delete f.shade; api.commit(); });
          tex.addEventListener("change", () => {
            if (tex.value) f.texture = tex.value; else { delete f.texture; delete f.textureBlend; delete f.textureOpacity; }
            api.commit(); renderInspector();
          });
          blend.addEventListener("change", () => { if (blend.value === "multiply") delete f.textureBlend; else f.textureBlend = blend.value; api.commit(); });
          opacity.addEventListener("input", () => { f.textureOpacity = +opacity.value / 100; api.commit(group(`kfo${f.color}`)); });
          remove.addEventListener("click", () => { layer.keyFills.splice(layer.keyFills.indexOf(f), 1); drop(); api.commit(); renderInspector(); });
          wrap.append(el("div", { style: "display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:3px 0" },
            swatch(f.color), el("code", { textContent: f.color }), el("span", { textContent: "becomes" }), fillPick,
            el("label", {}, shade, " shade"), tex, blend, opacity, remove));
        });
        const info = infoOf(image), todo = info.colors.filter(c => !fills.some(f => f.color.toLowerCase() === c.color)).slice(0, 12);
        if (info.total > 64) wrap.append(el("p", { className: "note", textContent: `This picture has ${info.total.toLocaleString("en-US")} colours, so it probably has no flat key colours.` }));
        for (const { color, count } of todo) {
          const add = el("button", { type: "button", textContent: "Add fill", disabled: locked, title: `Give ${color} its own colour and texture` });
          add.addEventListener("click", () => { (layer.keyFills ||= []).push({ color, fill: color }); api.commit(); renderInspector(); });
          wrap.append(el("div", { style: "display:flex;gap:6px;align-items:center;margin:2px 0;font-size:12px" },
            swatch(color), el("code", { textContent: color }), el("span", { textContent: `${count.toLocaleString("en-US")} px` }), add));
        }
        form.append(wrap);
      }

      // Colour codes (js/codes.js): which sheet this picture uses, and what each of its colours stands for.
      // Every edit writes to project.codeSheets and goes through api.commit(), so undo works.
      function codeControls() {
        const K = RCG.codes, project = api.project(), sheets = project.codeSheets || {};
        const image = api.pictures()[/^img:(.+)$/.exec(layer.src || "")?.[1]];
        const sheet = layer.codes ? sheets[layer.codes] : null;
        const isHex = v => /^#[0-9a-f]{6}$/i.test(v);
        const pick = row("Colour codes", el("select", {}, el("option", { value: "", textContent: "none" }),
          ...Object.entries(sheets).map(([id, s]) => el("option", { value: id, textContent: s.name || id })),
          el("option", { value: "__new", textContent: "New sheet from this picture" })));
        pick.value = sheet ? layer.codes : "";
        pick.addEventListener("change", () => {
          if (pick.value === "__new") {
            if (!image) { api.say("This picture is not loaded, so its colours are not known yet."); return renderInspector(); }
            let n = 1;
            while (project.codeSheets && `cs${n}` in project.codeSheets) n++;
            (project.codeSheets ||= {})[`cs${n}`] = { name: layer.name || `Colour codes ${n}`, tolerance: 0, others: "keep",
              codes: infoOf(image).colors.map(c => ({ color: c.color, to: "keep", opacity: 1 })) };
            layer.codes = `cs${n}`;
          } else if (pick.value) layer.codes = pick.value;
          else delete layer.codes;
          api.commit();
          renderInspector();
        });
        if (layer.codes && !sheet) form.append(el("span"), el("span", { className: "note", textContent: `The sheet "${layer.codes}" is not in this project, so the picture is drawn as it is.` }));

        const file = el("input", { type: "file", accept: ".json,application/json", hidden: true });
        const exportButton = el("button", { type: "button", textContent: "Export sheet", title: "Save this colour code sheet as a .json file", disabled: !sheet });
        exportButton.addEventListener("click", () => {
          const out = { format: "rcg-code-sheet", version: 1, name: sheet.name || layer.codes, tolerance: sheet.tolerance ?? 0, others: sheet.others || "keep", codes: sheet.codes };
          api.save(new Blob([JSON.stringify(out, null, 1) + "\n"], { type: "application/json" }), `${(out.name || "codes").replace(/[<>:"/\\|?*]/g, "_").trim() || "codes"}.codes.json`);
        });
        const importButton = el("button", { type: "button", textContent: "Import sheet", title: "Add a colour code sheet from a .json file and use it for this picture", disabled: locked });
        importButton.addEventListener("click", () => file.click());
        file.addEventListener("change", async () => {
          const chosen = file.files[0];
          file.value = "";
          if (!chosen) return;
          try {
            const data = JSON.parse(await chosen.text());
            if (!data || data.format !== "rcg-code-sheet") throw new Error('it is not a colour code sheet (format must be "rcg-code-sheet")');
            if (data.version !== 1) throw new Error(`version ${data.version} is not one this page understands (1)`);
            const added = { name: typeof data.name === "string" && data.name ? data.name.slice(0, 60) : chosen.name.replace(/\.[^.]+$/, "").slice(0, 60), tolerance: data.tolerance ?? 0, others: data.others ?? "keep", codes: data.codes };
            const problems = [];
            K.validate({ codeSheets: { sheet: added }, sheets: {} }, (path, message) => problems.push(`${path.replace(/^codeSheets\.sheet\.?/, "")}: ${message}`));
            if (problems.length) throw new Error(problems.slice(0, 3).join("; "));
            let n = 1;
            while (project.codeSheets && `cs${n}` in project.codeSheets) n++;
            (project.codeSheets ||= {})[`cs${n}`] = added;
            layer.codes = `cs${n}`;
            api.commit();
            renderInspector();
          } catch (e) { api.say(`${chosen.name} is not a good colour code sheet: ${e.message}.`); }
        });
        form.append(el("span"), el("div", { style: "display:flex;gap:8px;flex-wrap:wrap" }, exportButton, importButton, file));
        if (!sheet) return;

        const text = row("Sheet name", el("input", { type: "text", value: sheet.name || "", maxLength: 60 }));
        text.addEventListener("input", () => { sheet.name = text.value; api.commit(group("sheetname")); });
        text.addEventListener("change", renderInspector);
        const tolerance = row("Tolerance", el("input", { type: "number", min: 0, max: K.MAX_TOLERANCE, step: 1, value: sheet.tolerance ?? 0, title: `How far a colour may be from a code colour, on each of red, green and blue (0 to ${K.MAX_TOLERANCE}). 0 is an exact match.` }));
        tolerance.addEventListener("input", () => {
          if (tolerance.value === "") return;
          sheet.tolerance = Math.max(0, Math.min(K.MAX_TOLERANCE, Math.round(+tolerance.value) || 0));
          api.commit(group("tolerance"));
        });
        tolerance.addEventListener("change", renderInspector);
        select2("Other colours", [["keep", "keep as they are"], ["hide", "hide (make clear)"]], sheet.others || "keep", v => { sheet.others = v; });
        if (!image) return void form.append(el("span"), el("span", { className: "note", textContent: "This picture is not loaded yet." }));

        // One row per colour of this picture.
        const info = infoOf(image), cell = (...kids) => el("td", { style: "padding:2px 4px;vertical-align:middle" }, ...kids);
        const entryOf = color => sheet.codes.find(c => String(c.color).toLowerCase() === color);
        const table = el("table", { style: "width:100%;border-collapse:collapse;font-size:12px" },
          el("tr", {}, ...["", "Colour", "Pixels", "Becomes", "%", ""].map(t => el("th", { textContent: t, style: "text-align:left;padding:2px 4px;font-weight:600" }))));
        for (const { color, count } of info.colors) {
          const entry = entryOf(color), near = !entry && K.find(sheet, color);
          const swatch = el("span", { title: color, style: `display:inline-block;width:18px;height:18px;border:1px solid #888;border-radius:3px;vertical-align:middle;background:${color}` });
          const becomes = el("select", { ariaLabel: `What ${color} becomes`, disabled: locked }, ...[["", near ? `matched by ${near}` : "not coded"], ["keep", "keep"], ["black", "black"], ["white", "white"], ["colour", "colour"], ["hide", "hide"]]
            .map(([v, t]) => el("option", { value: v, textContent: t })));
          becomes.value = entry ? (isHex(entry.to) ? "colour" : entry.to) : "";
          const opacity = el("input", { type: "number", min: 0, max: 100, step: 1, value: Math.round((entry?.opacity ?? 1) * 100), style: "width:56px", ariaLabel: `Opacity of ${color}`,
            disabled: locked || !entry || entry.to === "keep" || entry.to === "hide" });
          const to = el("input", { type: "color", value: entry && isHex(entry.to) ? entry.to : "#ffffff", style: "width:36px;height:24px;padding:0", ariaLabel: `Colour for ${color}`, disabled: locked, hidden: !(entry && isHex(entry.to)) });
          becomes.addEventListener("change", () => {
            let code = entryOf(color);
            if (becomes.value === "") sheet.codes.splice(sheet.codes.indexOf(code), 1);
            else {
              if (!code) sheet.codes.push(code = { color, to: "keep", opacity: 1 });
              code.to = becomes.value === "colour" ? (isHex(code.to) ? code.to : "#ffffff") : becomes.value;
            }
            api.commit();
            renderInspector();
          });
          opacity.addEventListener("input", () => {
            const code = entryOf(color);
            if (!code || opacity.value === "") return;
            code.opacity = Math.max(0, Math.min(100, Math.round(+opacity.value) || 0)) / 100;
            api.commit(group(`op${color}`));
          });
          to.addEventListener("input", () => { const code = entryOf(color); if (code) { code.to = to.value; api.commit(group(`to${color}`)); } });
          table.append(el("tr", {}, cell(swatch), cell(el("code", { textContent: color })), cell(el("span", { textContent: count.toLocaleString("en-US") })), cell(becomes), cell(opacity), cell(to)));
        }
        const wrap = el("div", { style: "grid-column:1 / -1;overflow-x:auto" }, table);
        if (info.total > 64) wrap.prepend(el("p", { className: "note", textContent: `This picture has ${info.total.toLocaleString("en-US")} colours, so it is probably not colour coded. The table lists only the 64 most common.` }));
        else if (!info.total) wrap.prepend(el("p", { className: "note", textContent: "This picture has no visible pixels." }));
        form.append(wrap);

        // Codes of the sheet that this picture does not use: kept, and listed so they are not lost.
        const extra = sheet.codes.filter(c => !info.present.has(String(c.color).toLowerCase()));
        if (extra.length) {
          const list = el("ul", { style: "margin:4px 0 0;padding:0;list-style:none;font-size:12px" });
          for (const code of extra) {
            const remove = el("button", { type: "button", textContent: "Remove", disabled: locked, title: "Take this code out of the sheet" });
            remove.addEventListener("click", () => { sheet.codes.splice(sheet.codes.indexOf(code), 1); api.commit(); renderInspector(); });
            const what = code.to === "black" || code.to === "white" || isHex(code.to) ? `${code.to} at ${Math.round((code.opacity ?? 1) * 100)}%` : code.to;
            list.append(el("li", { style: "display:flex;gap:6px;align-items:center;margin:2px 0" },
              el("span", { title: code.color, style: `display:inline-block;width:14px;height:14px;border:1px solid #888;border-radius:3px;background:${code.color}` }),
              el("code", { textContent: code.color }), el("span", { textContent: `becomes ${what}` }), remove));
          }
          form.append(el("div", { style: "grid-column:1 / -1" }, el("p", { className: "note", textContent: "In the sheet, but not in this picture:" }), list));
        }
      }
    }

    // The colours of a decoded picture, most common first, found once per picture.
    function infoOf(image) {
      let info = paletteCache.get(image);
      if (!info) {
        const all = RCG.codes.palette(image, Infinity);
        paletteCache.set(image, info = { colors: all.colors.slice(0, 64), total: all.total, present: new Set(all.colors.map(c => c.color)) });
      }
      return info;
    }

    function render() {
      if (state.selected && !current()) state.selected = null;
      renderList();
      renderInspector();
      syncTools();
    }

    // ---- Adding layers -------------------------------------------------------------------------------------

    const adder = (id, make) => $(id).addEventListener("click", () => {
      const layer = make(api.project(), sheetName());
      state.selected = layer.id;
      api.commit();
      api.refresh();
      api.redraw();
    });
    adder("add-text", (project, sheet) => E.newText(project, sheet, { y: sheet === "pants" ? 0.15 : 0.3 }));
    adder("add-fill", (project, sheet) => E.newFill(project, sheet, { regions: [sheet === "pants" ? "rleg" : "torso"] }));
    adder("add-paint", (project, sheet) => E.newPaint(project, sheet, { sym: state.sym }));

    // ---- Tools ---------------------------------------------------------------------------------------------

    const paintTool = () => state.tool !== "move";
    function syncTools() {
      document.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === state.tool)));
      const sel = current();
      $("paint-sym").checked = sel?.kind === "paint" ? !!sel.sym : state.sym;
      api.flat.style.cursor = paintTool() ? "crosshair" : "default";
      api.flat.style.touchAction = "none";
      api.model.style.touchAction = paintTool() || state.drag ? "none" : "pan-y";
    }
    document.querySelectorAll("[data-tool]").forEach(b => b.addEventListener("click", () => {
      state.tool = b.dataset.tool;
      if (paintTool()) api.say({ brush: "Brush: drag on the character or the template.", eraser: "Eraser: drag over paint to take it away.", line: "Line: drag from one point to another.", bucket: "Bucket: click to fill a closed shape or an open area." }[state.tool]);
      else api.say("");
      syncTools();
      api.redraw();
    }));
    $("paint-sym").addEventListener("change", e => {
      const sel = current();
      if (sel?.kind === "paint" && !sel.locked) { sel.sym = e.target.checked; api.commit(); renderInspector(); }
      else state.sym = e.target.checked;
    });

    // ---- Points under the pointer --------------------------------------------------------------------------

    const frac = (e, canvas) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
    const flatPoint = e => { const [u, v] = frac(e, api.flat); return [u * W, v * H]; };
    // A hit on a face of this sheet, from the template or from the character.
    function hitOn(e, kind) {
      if (kind === "flat") { const [sx, sy] = flatPoint(e); return E.locate(sheetName(), sx, sy); }
      const opts = api.pickOpts();
      if (!opts) return null;
      const [u, v] = frac(e, api.model), got = E.pick(opts, u * opts.width, v * opts.height);
      if (!got || got.sx == null || !got.sheets.includes(sheetName())) return null;
      return E.locate(sheetName(), got.sx, got.sy);
    }

    // The top picture or text layer with paint under the sheet point, or null.
    function layerAt(sx, sy) {
      const project = api.project(), name = sheetName(), all = project.sheets[name];
      for (let i = all.length - 1; i >= 0; i--) {
        const layer = all[i];
        if (layer.hidden || !placeable(layer)) continue;
        const data = api.composer.layerPixels(layer, name, project, api.pictures(), api.hooks);
        const x = Math.floor(sx), y = Math.floor(sy);
        if (data && x >= 0 && y >= 0 && x < W && y < H && data[(y * W + x) * 4 + 3] > 8) return layer;
      }
      return null;
    }

    // ---- Moving, scaling and turning ----------------------------------------------------------------------

    // The selected layer's box on the flat sheet: centre, size and turn, for the handles.
    function boxOf(layer) {
      const size = C.sizeOf(layer, api.pictures());
      if (!size) return null;
      const [cx, cy] = E.centerOnSheet(layer), a = ((layer.rot || 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
      const at = (x, y) => [cx + x * cos - y * sin, cy + x * sin + y * cos];
      return { cx, cy, size, at };
    }
    const screenPx = () => W / (api.flat.getBoundingClientRect().width || W);

    function handleAt(layer, sx, sy) {
      const b = boxOf(layer), px = screenPx();
      if (!b) return null;
      const near = ([x, y], r) => Math.hypot(sx - x, sy - y) <= r * px;
      if (near(b.at(0, -b.size.h / 2 - TURN_HANDLE * px), HANDLE)) return "turn";
      for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) if (near(b.at((i * b.size.w) / 2, (j * b.size.h) / 2), HANDLE)) return "scale";
      return null;
    }

    function startMove(layer, hit, sx, sy) {
      const center = E.centerOf(layer), here = E.toLayerSpace(layer, hit, center) || E.linearSpace(layer, sx, sy);
      return { mode: "move", layer, grab: [center[0] - here[0], center[1] - here[1]] };
    }

    function dragMove(d, hit, sx, sy) {
      const layer = d.layer, near = E.centerOf(layer);
      const here = hit ? E.toLayerSpace(layer, hit, near) : E.linearSpace(layer, sx, sy);
      if (!here) return;
      E.setCenter(layer, here[0] + d.grab[0], here[1] + d.grab[1]);
    }

    function dragHandle(d, sx, sy, e) {
      const layer = d.layer, [cx, cy] = d.center;
      if (d.mode === "scale") {
        const f = Math.max(0.02, Math.hypot(sx - cx, sy - cy) / d.dist);
        if (layer.kind === "image") layer.scale = Math.max(0.01, Math.round(d.start * f * 1000) / 1000);
        else layer.size = Math.min(128, Math.max(4, Math.round(d.start * f * 10) / 10));
      } else {
        let rot = d.start + ((Math.atan2(sy - cy, sx - cx) - d.angle) * 180) / Math.PI;
        rot = ((((rot + 180) % 360) + 360) % 360) - 180;
        layer.rot = Math.round((e.shiftKey ? Math.round(rot / 15) * 15 : rot) * 10) / 10;
      }
    }

    // ---- Painting ------------------------------------------------------------------------------------------

    function startStroke(hit) {
      let layer = current();
      if (layer && layer.kind !== "paint") layer = null;
      if (layer?.locked) { api.say("That paint layer is locked."); return null; }
      const p = E.stropoint(hit);
      if (!p) return null;
      if (!layer) { layer = E.newPaint(api.project(), sheetName(), { sym: state.sym }); state.selected = layer.id; }
      const color = $("paint-color").value, size = +$("paint-size").value, tool = { brush: "brush", eraser: "eraser", line: "line", bucket: "fill" }[state.tool];
      const stroke = { tool, part: p.part, size, pts: tool === "line" ? [p.pt, p.pt.slice()] : [p.pt] };
      if (tool !== "eraser") stroke.color = color;
      if (tool === "fill") delete stroke.size;
      E.addStroke(layer, stroke);
      return { mode: "paint", layer, stroke };
    }

    function dragStroke(d, hit) {
      const p = hit && E.stropoint(hit, d.stroke.pts[d.stroke.pts.length - 1]);
      if (!p || p.part !== d.stroke.part || d.stroke.tool === "fill") return;
      const pts = d.stroke.pts, last = pts[pts.length - 1];
      if (d.stroke.tool === "line") pts[1] = p.pt;
      else if (Math.hypot(p.pt[0] - last[0], p.pt[1] - last[1]) >= 0.75) pts.push(p.pt);
    }

    // ---- Pointer events ------------------------------------------------------------------------------------

    function finish() {
      const d = state.drag;
      state.drag = null;
      if (!d) return;
      api.commit();
      render();
      api.redraw();
    }

    // Keep getting the pointer's events while it is dragged off the canvas (not every pointer can be captured).
    const capture = e => { try { e.target.setPointerCapture(e.pointerId); } catch { /* fine */ } };

    // "Pick from template": the colour of the selected picture (before its recolour) under the pointer.
    function pickColour(e) {
      const want = state.pickFor, layer = current();
      state.pickFor = null;
      if (!want || !layer || layer.id !== want.layer || !layer.recolour?.[want.step]?.select) return renderInspector();
      const [sx, sy] = flatPoint(e), x = Math.floor(sx), y = Math.floor(sy);
      const plain = { ...layer }; delete plain.recolour;
      const data = api.composer.layerPixels(plain, sheetName(), api.project(), api.pictures(), api.hooks);
      const i = (y * W + x) * 4;
      if (data && x >= 0 && y >= 0 && x < W && y < H && data[i + 3] > 8) {
        layer.recolour[want.step].select.color = "#" + [data[i], data[i + 1], data[i + 2]].map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
        api.commit();
      } else api.say("No picture pixel there.");
      renderInspector();
    }

    function down(e, kind) {
      if (state.pickFor && kind === "flat") { pickColour(e); return true; }
      const hit = hitOn(e, kind);
      if (paintTool()) {
        const d = hit && startStroke(hit);
        if (!d) return true;
        state.drag = d;
        capture(e);
        api.update();
        if (d.stroke.tool === "fill") finish();
        return true;
      }
      const sel = current(), [sx, sy] = kind === "flat" ? flatPoint(e) : (hit ? [hit.sx, hit.sy] : [NaN, NaN]);
      if (kind === "flat" && placeable(sel) && !sel.locked) {
        const handle = handleAt(sel, sx, sy), b = handle && boxOf(sel);
        if (handle) {
          const center = [b.cx, b.cy];
          state.drag = { mode: handle, layer: sel, center, dist: Math.hypot(sx - b.cx, sy - b.cy) || 1, angle: Math.atan2(sy - b.cy, sx - b.cx), start: handle === "scale" ? (sel.kind === "image" ? sel.scale ?? 1 : sel.size) : sel.rot || 0 };
          capture(e);
          return true;
        }
      }
      if (!hit) { if (kind === "flat" && state.selected) select(null); return kind === "flat"; }
      const layer = layerAt(sx, sy);
      if (!layer) { if (kind === "flat") { select(null); return true; } return false; }
      if (layer.id !== state.selected) select(layer);
      if (!layer.locked) {
        state.drag = startMove(layer, hit, sx, sy);
        capture(e);
      } else api.say("That layer is locked.");
      return true;
    }

    function move(e, kind) {
      const d = state.drag;
      if (!d) return false;
      const hit = hitOn(e, kind), [sx, sy] = kind === "flat" ? flatPoint(e) : (hit ? [hit.sx, hit.sy] : [NaN, NaN]);
      if (d.mode === "paint") dragStroke(d, hit);
      else if (d.mode === "move") { if (hit || kind === "flat") dragMove(d, hit, sx, sy); }
      else dragHandle(d, sx, sy, e);
      api.update();
      return true;
    }

    api.flat.addEventListener("pointerdown", e => { if (e.button === 0 && down(e, "flat")) e.preventDefault(); });
    api.flat.addEventListener("pointermove", e => move(e, "flat"));
    api.flat.addEventListener("pointerup", finish);
    api.flat.addEventListener("pointercancel", finish);

    // ---- The handles, drawn on the flat sheet --------------------------------------------------------------

    function drawOverlay(ctx) {
      const layer = current();
      if (!placeable(layer) || layer.hidden) return;
      const b = boxOf(layer);
      if (!b) return;
      const px = screenPx(), { w, h } = b.size;
      ctx.save();
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = layer.locked ? "#f0b429" : "#ffffff";
      ctx.setLineDash([5 * px, 3 * px]);
      ctx.beginPath();
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([i, j], n) => { const [x, y] = b.at((i * w) / 2, (j * h) / 2); if (n) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.closePath();
      ctx.stroke();
      if (!layer.locked) {
        ctx.setLineDash([]);
        ctx.fillStyle = "#7c6cff";
        for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const [x, y] = b.at((i * w) / 2, (j * h) / 2);
          ctx.fillRect(x - 4 * px, y - 4 * px, 8 * px, 8 * px);
          ctx.strokeRect(x - 4 * px, y - 4 * px, 8 * px, 8 * px);
        }
        const [tx, ty] = b.at(0, -h / 2 - TURN_HANDLE * px), [ex, ey] = b.at(0, -h / 2);
        ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(tx, ty); ctx.stroke();
        ctx.beginPath(); ctx.arc(tx, ty, 5 * px, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }

    return { render, select, drawOverlay, current, state,
      /** The character's pointer events: true when the editor used the event (so the character does not turn). */
      modelDown: e => down(e, "model"),
      modelMove: e => move(e, "model"),
      modelUp: finish,
      busy: () => !!state.drag,
      paintTool };
  }

  RCG.editorUI = { create };
})(globalThis.RCG || (globalThis.RCG = {}));
