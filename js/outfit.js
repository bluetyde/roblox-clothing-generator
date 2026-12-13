// What is being worn, in what colours, and in what drawing order. No DOM here.
(function (RCG) {
  "use strict";
  const { PATTERNS } = RCG.fabric;

  // Listed in the order the page shows them; z is the drawing order (low is worn underneath).
  const SECTIONS = {
    shirt: [
      { id: "base", name: "Base layer", one: true, z: 0 },
      { id: "top", name: "Shirts and sweaters", one: true, z: 1 },
      { id: "outer", name: "Jackets", one: true, z: 2 },
      { id: "graphic", name: "Graphics", one: false, z: 3 },
      { id: "acc", name: "Accessories", one: false, z: 4 },
    ],
    pants: [
      { id: "bottom", name: "Bottoms", one: true, z: 1 },
      { id: "shoes", name: "Shoes", one: true, z: 2 },
      { id: "socks", name: "Socks", one: true, z: 0 },
      { id: "gear", name: "Accessories", one: false, z: 3 },
    ],
  };
  const GARMENTS = ["shirt", "pants"];
  const DEFAULT_ON = { shirt: ["tee", "zipjacket"], pants: ["jeans", "sneakers", "belt"] };
  const DEFAULT_SKIN = "#d9a47e";

  const byId = new Map(RCG.items.map(i => [i.id, i]));
  const bottomUp = garment => [...SECTIONS[garment]].sort((a, b) => a.z - b.z);
  const isHex = v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

  function create() {
    return {
      garment: "shirt", skin: DEFAULT_SKIN, shading: true, params: {},
      on: { shirt: new Set(DEFAULT_ON.shirt), pants: new Set(DEFAULT_ON.pants) },
      custom: { shirt: [], pants: [] },   // the user's own images, bottom to top within a level
    };
  }

  function defaults(item) {
    const out = { color: item.colors[0], color2: item.colors[1], pattern: "Solid" };
    for (const o of item.options || []) out[o.key] = o.value;
    return out;
  }
  const params = (state, item) => ({ ...defaults(item), ...state.params[item.id] });
  function setParam(state, item, key, value) {
    (state.params[item.id] ||= {})[key] = value;
  }

  // Ticking an item in a one-at-a-time section takes the others in that section off.
  function toggle(state, item, on) {
    const worn = state.on[item.garment];
    if (!on) return void worn.delete(item.id);
    if (SECTIONS[item.garment].find(s => s.id === item.section).one)
      for (const other of RCG.items)
        if (other.garment === item.garment && other.section === item.section) worn.delete(other.id);
    worn.add(item.id);
  }

  function clear(state, garment) {
    state.on[garment].clear();
  }

  // A custom image's level is how many sections lie under it: 0 = under everything.
  const topLevel = garment => SECTIONS[garment].length;

  /** Everything worn on one garment, bottom to top, as { item } or { custom } entries. */
  function stack(state, garment) {
    const mine = level => state.custom[garment].filter(c => c.level === level).map(custom => ({ custom }));
    const worn = id => RCG.items.filter(i => i.garment === garment && i.section === id && state.on[garment].has(i.id));
    const tucked = item => item.section === "graphic" && params(state, item).layer === "Under jacket";
    const out = mine(0);
    bottomUp(garment).forEach((section, i) => {
      if (section.id === "outer") for (const item of worn("graphic").filter(tucked)) out.push({ item });
      for (const item of worn(section.id)) if (!tucked(item)) out.push({ item });
      out.push(...mine(i + 1));
    });
    return out;
  }

  const PALETTE = ["#f1f1ee", "#c9c9c4", "#2a2c31", "#14151a", "#7b2d35", "#c8313b", "#e9772e", "#e8b93b", "#1f5c45",
    "#4a5a3a", "#2d4a6b", "#3f6391", "#7ea6d9", "#5b3f8c", "#c96a9c", "#73502f", "#b49c75", "#6b6f78"];
  // Items in these sections stay a believable colour when randomized.
  const KEEPS_COLOUR = new Set(["jeans", "belt", "boots", "dressshoes", "necklace", "watch", "pocketchain", "fingerless"]);

  function randomize(state, random = Math.random) {
    const pick = list => list[Math.floor(random() * list.length)];
    const chance = { base: 0.75, top: 0.55, outer: 0.45, graphic: 0.35, acc: 0.35, bottom: 1, shoes: 0.92, socks: 0.3, gear: 0.3 };
    for (const garment of GARMENTS) {
      state.on[garment].clear();
      for (const section of SECTIONS[garment]) {
        if (random() >= chance[section.id]) continue;
        const item = pick(RCG.items.filter(i => i.garment === garment && i.section === section.id));
        toggle(state, item, true);
        delete state.params[item.id];
        if (KEEPS_COLOUR.has(item.id)) continue;
        const color = pick(PALETTE);
        setParam(state, item, "color", color);
        setParam(state, item, "color2", pick(PALETTE.filter(c => c !== color)));
        if (item.patterns && section.id !== "shoes" && random() < 0.22) setParam(state, item, "pattern", pick(PATTERNS.slice(1)));
      }
    }
    // Never a bare chest under the jacket.
    if (!RCG.items.some(i => (i.section === "base" || i.section === "top") && state.on.shirt.has(i.id)))
      toggle(state, byId.get("tee"), true);
  }

  const serialize = state => ({
    garment: state.garment, skin: state.skin, shading: state.shading, params: state.params,
    on: { shirt: [...state.on.shirt], pants: [...state.on.pants] },
  });

  // Rebuild a saved outfit, dropping anything that no longer exists or has a bad value.
  function restore(saved) {
    const state = create();
    if (!saved || typeof saved !== "object") return state;
    if (GARMENTS.includes(saved.garment)) state.garment = saved.garment;
    if (isHex(saved.skin)) state.skin = saved.skin;
    state.shading = saved.shading !== false;
    for (const g of GARMENTS) {
      if (!Array.isArray(saved.on?.[g])) continue;
      state.on[g].clear();
      for (const id of saved.on[g]) if (byId.get(id)?.garment === g) toggle(state, byId.get(id), true);
    }
    for (const [id, values] of Object.entries(saved.params || {})) {
      const item = byId.get(id);
      if (!item || !values || typeof values !== "object") continue;
      for (const key of ["color", "color2"]) if (isHex(values[key])) setParam(state, item, key, values[key]);
      if (PATTERNS.includes(values.pattern)) setParam(state, item, "pattern", values.pattern);
      for (const o of item.options || []) {
        const v = values[o.key];
        if (typeof v === "string" && (!o.choices || o.choices.includes(v))) setParam(state, item, o.key, v.slice(0, 16));
      }
    }
    return state;
  }

  RCG.outfit = { SECTIONS, GARMENTS, byId, create, params, defaults, setParam, toggle, clear, topLevel, bottomUp, stack, randomize, serialize, restore };
})(globalThis.RCG || (globalThis.RCG = {}));
