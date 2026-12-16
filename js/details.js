// Detail and shade layers: collars, cuffs, seams, pockets, zips and buttons, plus code-drawn folds and edge
// darkening. No DOM in the core; panel() builds page controls and needs a document only when it is called.
//
//   const rgba = RCG.details.draw(layer, "shirt", geom, project, under);   // Uint8ClampedArray or null
//
// Layer shapes (both keep their settings in `params`; a missing setting takes its default):
//   { id, kind: "detail", detail: "collar", params: { style: "Crew", color: "#26272c", size: 0.24 } }
//   { id, kind: "shade", params: { strength: 0.5, folds: true, edges: true } }
// `geom` is the sheet geometry compose uses ({ width, height, scale, ox, oy }). Details live on the shirt and pants
// sheets only: for any other geom (the T-shirt square) draw returns null. `under` is optional: the RGBA already
// composed below this layer. The layer then only draws where cloth is under it.
(function (RCG) {
  "use strict";
  const { rgb, mul, odd, noise, patch, segDist, oval } = RCG.fabric;
  const { W, H, BOXES, paint } = RCG.template;

  // ---- The catalog: what a UI can offer ------------------------------------------------------------------

  const color = (key, label, def) => ({ key, label, type: "color", default: def });
  const num = (key, label, def, min, max, step) => ({ key, label, type: "number", default: def, min, max, step });
  const int = (key, label, def, min, max) => ({ key, label, type: "int", default: def, min, max, step: 1 });
  const choice = (key, label, choices, def) => ({ key, label, type: "choice", choices, default: def ?? choices[0] });
  const flag = (key, label, def) => ({ key, label, type: "boolean", default: def });

  const catalog = [
    { id: "collar", kind: "detail", name: "Collar", sheets: ["shirt"], params: [
      choice("style", "Style", ["Crew", "V-neck", "Polo"]),
      color("color", "Colour", "#26272c"),
      num("size", "Thickness", 0.24, 0.08, 0.6, 0.01),
    ] },
    { id: "cuffs", kind: "detail", name: "Cuffs", sheets: ["shirt", "pants"], params: [
      choice("style", "Style", ["Rib", "Plain"]),
      color("color", "Colour", "#262a31"),
      num("size", "Height (rows)", 10, 3, 24, 1),
    ] },
    { id: "seams", kind: "detail", name: "Seams", sheets: ["shirt", "pants"], params: [
      choice("style", "Where", ["Side", "Back centre", "Across"]),
      color("color", "Thread", "#1b1b1f"),
      choice("stitch", "Stitch", ["Dashed", "Solid"]),
      num("width", "Width (px)", 1.5, 0.8, 4, 0.1),
      num("position", "Height (Across only)", 0.7, 0, 1, 0.01),
    ] },
    { id: "pockets", kind: "detail", name: "Pockets", sheets: ["shirt", "pants"], params: [
      choice("layout", "Where", ["Chest", "Hip", "Back", "Thigh"]),
      choice("style", "Style", ["Patch", "Flap", "Shaped"]),
      choice("side", "Side (wearer)", ["Left", "Right", "Both"]),
      color("color", "Colour", "#3a4252"),
      num("size", "Size", 1, 0.6, 1.6, 0.05),
    ] },
    { id: "zip", kind: "detail", name: "Zip", sheets: ["shirt", "pants"], params: [
      color("color", "Tape", "#1b2b40"),
      color("metal", "Teeth", "#b0b5be"),
      num("start", "Start (fraction down)", 0, 0, 0.9, 0.01),
      num("length", "Length (fraction)", 0.9, 0.1, 1, 0.01),
      num("width", "Tape width (px)", 6, 2, 12, 0.5),
      flag("pull", "Pull tab", true),
    ] },
    { id: "buttons", kind: "detail", name: "Buttons", sheets: ["shirt", "pants"], params: [
      color("color", "Colour", "#f0ede4"),
      int("count", "Count", 5, 1, 10),
      num("start", "Start (fraction down)", 0.2, 0.02, 0.9, 0.01),
      num("spacing", "Spacing (px)", 18, 8, 30, 1),
      num("size", "Radius (px)", 2.8, 1.5, 5, 0.1),
    ] },
    { id: "shade", kind: "shade", name: "Shading and wrinkles", sheets: ["shirt", "pants"], params: [
      num("strength", "Strength", 0.5, 0, 1, 0.01),
      flag("folds", "Folds at elbows, knees and waist", true),
      flag("edges", "Edge darkening", true),
    ] },
  ];
  // Every detail can be told to draw over bare skin too; by default it only draws on cloth.
  for (const e of catalog) if (e.kind === "detail") e.params.push(flag("onSkin", "Draw over bare skin", false));
  const byId = new Map(catalog.map(e => [e.id, e]));
  const entryOf = layer => (layer.kind === "shade" ? byId.get("shade") : byId.get(layer.detail));

  // ---- Checking a layer ----------------------------------------------------------------------------------

  const isHex = v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
  const isNum = v => typeof v === "number" && Number.isFinite(v);

  function checkParam(def, v, at, bad) {
    if (def.type === "color") { if (!isHex(v)) bad(at, "must be a colour like #2d4a6b"); }
    else if (def.type === "choice") { if (!def.choices.includes(v)) bad(at, `must be one of ${def.choices.join(", ")}`); }
    else if (def.type === "boolean") { if (typeof v !== "boolean") bad(at, "must be true or false"); }
    else if (!isNum(v) || v < def.min || v > def.max || (def.type === "int" && !Number.isInteger(v)))
      bad(at, `must be ${def.type === "int" ? "a whole number" : "a number"} from ${def.min} to ${def.max}`);
  }

  /** Check a `detail` or `shade` layer. `at` is its path; `bad(path, message)` records a problem. */
  function validate(layer, at, bad) {
    let entry;
    if (layer.kind === "shade") entry = byId.get("shade");
    else if (layer.kind === "detail") {
      entry = byId.get(layer.detail);
      if (!entry || entry.kind !== "detail") {
        const ids = catalog.filter(e => e.kind === "detail").map(e => e.id);
        return bad(`${at}.detail`, `unknown detail ${JSON.stringify(layer.detail)}; use ${ids.join(", ")}`);
      }
    } else return bad(`${at}.kind`, 'must be "detail" or "shade"');
    const params = layer.params ?? {};
    if (typeof params !== "object" || params === null || Array.isArray(params)) return bad(`${at}.params`, "must be an object");
    const defs = new Map(entry.params.map(d => [d.key, d]));
    for (const [key, v] of Object.entries(params)) {
      const def = defs.get(key);
      if (!def) bad(`${at}.params.${key}`, `"${entry.id}" has no setting "${key}"; use ${[...defs.keys()].join(", ")}`);
      else checkParam(def, v, `${at}.params.${key}`, bad);
    }
  }

  // The settings a layer paints with: defaults, then its params; a bad value falls back to the default.
  function resolve(layer) {
    const entry = entryOf(layer), out = {}, given = layer.params || {};
    if (!entry) return out;
    for (const d of entry.params) {
      const v = given[d.key];
      let ok = false;
      if (d.type === "color") ok = isHex(v);
      else if (d.type === "choice") ok = d.choices.includes(v);
      else if (d.type === "boolean") ok = typeof v === "boolean";
      else ok = isNum(v) && v >= d.min && v <= d.max && (d.type !== "int" || Number.isInteger(v));
      out[d.key] = ok ? v : d.default;
    }
    return out;
  }

  // ---- Light, shared by every detail ---------------------------------------------------------------------
  // The same top-to-bottom falloff and edge shadow as fabric.light, without its weave noise, so a detail
  // that is symmetric on the body stays symmetric in pixels.
  function lit(p) {
    let f = 1.045 - 0.1 * (p.d / 128);
    if (p.side) {
      const edge = Math.min(p.fx, p.w - p.fx);
      if (edge < 10) f *= 0.9 + 0.1 * (edge / 10);
    } else if (p.face === "bottom") f *= 0.86;
    return f;
  }
  const flat = () => 1;

  const METAL = [176, 181, 190];
  const isArm = p => p.part === "rarm" || p.part === "larm";
  const isLeg = p => p.part === "rleg" || p.part === "lleg";
  const limb = p => isArm(p) || isLeg(p);
  const outer = p => (p.part[0] === "r" && p.face === "right") || (p.part[0] === "l" && p.face === "left");

  // ---- Detail shaders: (p, v, put) -> colour or null ------------------------------------------------------
  // v = resolved settings; put(rgb, f) lights a colour.

  // Torso neck: below 1 is the opening of a tee, just above is where a collar sits.
  function neckRing(p, v, put, c) {
    let n = 9;
    if (p.face === "front") n = oval(p.X / 24, p.d / 14);
    else if (p.face === "back") n = oval(p.X / 24, p.d / 7);
    else if (p.face === "top") n = oval(p.X / 24, p.Z / 46);
    return n >= 1 && n < 1 + v.size ? put(c) : null;
  }

  const SHADERS = {
    collar(p, v, put) {
      if (p.part !== "torso") return null;
      const c = rgb(v.color), ax = Math.abs(p.X);
      if (p.face === "front" && v.style === "V-neck") {
        const band = 2.2 + v.size * 16;
        return segDist(ax, p.d, 24, 0, 0, 36) < band ? put(c, 0.95) : null;
      }
      if (p.face === "front" && v.style === "Polo") {
        const leaf = patch(ax, p.d, [[3, -2], [31, -2], [26, 18], [10, 14]], 1.4);
        if (leaf) return put(c, leaf === 2 ? 0.75 : 1);
        return null;
      }
      if (p.face === "top" && v.style === "Polo" && ax < 34 && ax > 22) return put(c);
      return neckRing(p, v, put, c);
    },

    cuffs(p, v, put) {
      if (!limb(p)) return null;
      const end = 120, top = end - v.size;
      if (p.face === "bottom") return put(rgb(v.color), 0.9);
      if (!p.side || p.d < top || p.d >= end) return null;
      const c = rgb(v.color);
      if (p.d < top + 1) return put(c, 0.7);
      return put(c, v.style === "Rib" ? (odd(p.s / 3) ? 0.85 : 1.04) : 1);
    },

    seams(p, v, put) {
      if (!p.side) return null;
      const c = rgb(v.color), half = v.width / 2, mid = p.w / 2;
      let along = p.d, on = false;
      if (v.style === "Side") on = (p.part === "torso" ? p.face === "left" || p.face === "right" : outer(p)) && Math.abs(p.fx - mid) < half;
      else if (v.style === "Back centre") on = p.face === "back" && Math.abs(p.fx - mid) < half && (p.part === "torso" || isLeg(p));
      else { on = Math.abs(p.d - v.position * 128) < half; along = p.s; }
      if (!on) return null;
      if (v.stitch === "Dashed" && ((along % 6) + 6) % 6 >= 4) return null;
      return put(c, 1);
    },

    pockets(p, v, put) {
      const c = rgb(v.color), sides = v.side === "Both" ? [1, -1] : [v.side === "Left" ? 1 : -1];
      const SIZE = { Chest: [13, 12, 46], Hip: [15, 13, 90], Back: [12, 12, 104], Thigh: [16, 14, 40] }[v.layout];
      const hw = SIZE[0] * v.size, hh = SIZE[1] * v.size, cy = SIZE[2];
      let cx;
      if (v.layout === "Thigh") {
        if (!isLeg(p) || p.face !== "front") return null;
        const bx = BOXES[p.part];
        for (const sd of sides) if ((p.part === "lleg") === (sd === 1)) cx = (bx[0] + bx[1]) / 2 + sd * 3;
        if (cx === undefined) return null;
      } else {
        if (p.part !== "torso" || p.face !== (v.layout === "Back" ? "back" : "front")) return null;
        cx = null;
      }
      for (const sd of sides) {
        const x0 = cx ?? sd * (v.layout === "Chest" ? 28 : v.layout === "Hip" ? 30 : 22);
        const u = p.X - x0, w = p.d - cy;
        const pts = v.style === "Shaped"
          ? [[-hw, -hh], [hw, -hh], [hw, hh * 0.45], [0, hh * 1.15], [-hw, hh * 0.45]]
          : [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
        const hit = patch(u, w, pts, 1.3);
        if (!hit) continue;
        if (v.style === "Flap") {
          const flap = -hh + hh * 0.75 + 2.2 * (1 - Math.abs(u) / hw);
          if (w < flap) return put(c, w > flap - 1.3 || hit === 2 ? 0.62 : 0.88);
          if (oval(u, w - (flap + 3)) < 1.6) return put(METAL, 1);
        }
        return put(c, hit === 2 ? 0.7 : 1);
      }
      return null;
    },

    zip(p, v, put) {
      if (p.part !== "torso" || p.face !== "front") return null;
      const ax = Math.abs(p.X), d0 = v.start * 128, d1 = Math.min(128, d0 + v.length * 128), half = v.width / 2;
      if (p.d < d0 || p.d >= d1) return null;
      const metal = rgb(v.metal);
      if (v.pull && p.d < d0 + 16) {
        if (p.d < d0 + 8 && ax < 2.8) return put(metal, 1.08);
        if (p.d >= d0 + 8 && ax < 1.4) return put(metal, 0.8);
      }
      if (p.d >= d1 - 2 && ax < half + 0.5) return put(metal, 0.85);
      if (ax < 1.1) return put(metal, odd(p.d / 2) ? 1.05 : 0.7);
      if (ax < half) return put(rgb(v.color), Math.abs(ax - half) < 0.9 ? 0.78 : 1);
      return null;
    },

    buttons(p, v, put) {
      if (p.part !== "torso" || p.face !== "front") return null;
      const c = rgb(v.color), r = v.size, d0 = v.start * 128;
      const i = Math.round((p.d - d0) / v.spacing);
      if (i < 0 || i >= v.count) return null;
      const dy = p.d - (d0 + i * v.spacing), dist = Math.hypot(p.X, dy);
      if (dist >= r) return null;
      if (Math.hypot(Math.abs(p.X) - r * 0.38, dy) < Math.max(0.45, r * 0.16)) return put([22, 22, 26], 1);
      return put(c, dist > r - 0.9 ? 0.78 : 1);
    },
  };

  // ---- Shade: folds and edges ----------------------------------------------------------------------------
  // Returns [r, g, b, a]: dark folds and edges, a faint light ridge beside each fold. Strength scales alpha.

  const FOLDS = { arm: [60, 67, 73], leg: [54, 66, 74], torso: [86, 100, 108] };

  function shadeAt(p, v) {
    let dark = 0, light = 0;
    if (v.edges) {
      if (p.side) {
        const edge = Math.min(p.fx, p.w - p.fx);
        if (edge < 9) dark += 0.34 * Math.pow(1 - edge / 9, 1.6);
        if (p.d > 121) dark += 0.12 * ((p.d - 121) / 7);
        else if (p.d < 5) dark += 0.1 * (1 - p.d / 5);
      } else dark += p.face === "bottom" ? 0.22 : Math.min(0.26, 0.26 * (1 - Math.min(p.fx, p.w - p.fx, p.fy, p.h - p.fy) / 9));
    }
    if (v.folds && p.side && (p.face === "front" || p.face === "back" || p.face === "left" || p.face === "right")) {
      const list = isArm(p) ? FOLDS.arm : isLeg(p) ? FOLDS.leg : FOLDS.torso, gain = p.face === "back" ? 0.7 : 1;
      for (let i = 0; i < list.length; i++) {
        const at = list[i] + 3.5 * Math.sin(p.s / 13 + list[i]), t = p.d - at;
        if (noise(p.s / 17, list[i], 0.5) < 0.4) continue;
        const reach = Math.abs(t);
        if (reach < 1.6) dark += 0.5 * gain * (1 - reach / 1.6);
        else if (t > 0 && t < 9) dark += 0.12 * gain * Math.pow(1 - t / 9, 2);
        else if (t < -0.8 && t > -3.2) light += 0.14 * gain * (1 - (-t - 0.8) / 2.4);
      }
    }
    dark = Math.min(0.85, dark * v.strength);
    light = Math.min(0.5, light * v.strength);
    if (dark <= 0 && light <= 0) return null;
    return dark >= light ? [0, 0, 0, dark] : [255, 255, 255, light];
  }

  // ---- Drawing -------------------------------------------------------------------------------------------

  /** Cheap signature of what is under a layer (its alpha), for a cache key. */
  function signature(under) {
    let h = 2166136261;
    for (let i = 3; i < under.length; i += 4) h = Math.imul(h ^ under[i], 16777619);
    return h >>> 0;
  }

  /** Part of a cache key: everything about this layer that changes its pixels (not `under`; see signature). */
  function key(layer, sheet, project, under) {
    const v = resolve(layer), clipped = under && (layer.kind === "shade" || !v.onSkin);
    return JSON.stringify([layer.kind, layer.detail || "", v, sheet, project?.shading !== false, clipped ? signature(under) : 0]);
  }

  // Keep only what lies over cloth: alpha scaled by the alpha under it.
  function clip(data, under) {
    for (let i = 3; i < data.length; i += 4) if (data[i]) data[i] = (data[i] * under[i]) / 255;
  }

  const isSheet = g => g && g.width === W && g.height === H && g.scale === 1 && !g.ox && !g.oy;

  /**
   * Draw one `detail` or `shade` layer for `sheet` ("shirt" or "pants") into a fresh RGBA buffer of geom's size.
   * Returns null when it paints nothing: an unknown layer, the wrong sheet or geom, or a shade of strength 0.
   * `under` (optional) is the RGBA below this layer; the layer is then clipped to the cloth that is there (a detail may
   * opt out with onSkin). Without `under` it draws everywhere.
   */
  function draw(layer, sheet, geom, project, under) {
    if (!isSheet(geom) || (sheet !== "shirt" && sheet !== "pants")) return null;
    const entry = entryOf(layer);
    if (!entry || entry.kind !== layer.kind || !entry.sheets.includes(sheet)) return null;
    const v = resolve(layer), data = new Uint8ClampedArray(W * H * 4);
    if (layer.kind === "shade") {
      if (v.strength <= 0) return null;
      paint(data, sheet, p => shadeAt(p, v), {});
      if (under) clip(data, under);
      return data;
    }
    const light = project?.shading === false ? flat : lit;
    const put = (c, f = 1) => mul(c, light(put.p) * f);
    const shader = SHADERS[layer.detail];
    paint(data, sheet, p => { put.p = p; return shader(p, v, put); }, {});
    if (under && !v.onSkin) clip(data, under);
    return data;
  }

  // ---- The page panel ------------------------------------------------------------------------------------

  /**
   * List the catalog in `container` and add a layer through api.addLayer(layer). `api.sheet()` (optional) names the
   * sheet being edited, so only details that fit it are listed; call the returned refresh() when it changes.
   * Layers made here have no id: the caller's addLayer gives one.
   */
  function panel(container, api) {
    const doc = container.ownerDocument || globalThis.document;
    const make = (tag, props = {}, kids = []) => {
      const el = doc.createElement(tag);
      for (const [k, val] of Object.entries(props)) k === "text" ? (el.textContent = val) : k === "class" ? (el.className = val) : (el[k] = val);
      for (const kid of kids) el.appendChild(kid);
      return el;
    };
    const boxes = [];
    for (const entry of catalog) {
      const inputs = new Map(), rows = [];
      for (const d of entry.params) {
        let input;
        if (d.type === "choice") input = make("select", {}, d.choices.map(c => make("option", { value: c, text: c })));
        else if (d.type === "boolean") input = make("input", { type: "checkbox" });
        else if (d.type === "color") input = make("input", { type: "color" });
        else input = make("input", { type: "range", min: d.min, max: d.max, step: d.step });
        if (d.type === "boolean") input.checked = d.default; else input.value = d.default;
        inputs.set(d.key, input);
        rows.push(make("label", { class: "detail-row" }, [make("span", { text: d.label }), input]));
      }
      const add = make("button", { type: "button", text: "Add " + entry.name.toLowerCase() });
      add.addEventListener("click", () => {
        const params = {};
        for (const d of entry.params) {
          const el = inputs.get(d.key);
          params[d.key] = d.type === "boolean" ? el.checked : d.type === "number" || d.type === "int" ? Number(el.value) : el.value;
        }
        const layer = entry.kind === "shade" ? { kind: "shade", params } : { kind: "detail", detail: entry.id, params };
        api.addLayer(layer);
      });
      const box = make("div", { class: "detail-card" }, [make("h4", { text: entry.name }), ...rows, add]);
      boxes.push({ entry, box });
      container.appendChild(box);
    }
    function refresh() {
      const sheet = typeof api.sheet === "function" ? api.sheet() : null;
      for (const { entry, box } of boxes) box.hidden = !!sheet && !entry.sheets.includes(sheet);
    }
    refresh();
    return { refresh };
  }

  RCG.details = { catalog, byId, validate, resolve, draw, key, signature, panel };
})(globalThis.RCG || (globalThis.RCG = {}));
