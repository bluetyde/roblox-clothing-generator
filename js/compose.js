// Project -> RGBA sheets. No DOM here: it works on plain typed arrays, so a command-line tool can use it.
//
//   const composer = RCG.compose.create();
//   const { shirt, pants, tshirt } = composer.render(project, images, hooks);
//
// `images` maps a project image key to its decoded picture { width, height, data } (RGBA). Compose never decodes.
// `hooks.draw(item, kit, geom)` is optional: built-in text and emblems are drawn with a canvas, so only a
// browser can supply it. It returns RGBA for geom (width, height, scale, ox, oy), or null. Without it those
// items are left out.
(function (RCG) {
  "use strict";
  const { W, H, RECTS, paint } = RCG.template;
  const O = RCG.outfit;

  const TSHIRT = 512;
  const SHEET = { width: W, height: H, scale: 1, ox: 0, oy: 0 };

  // ---- Putting one layer over the sheet ------------------------------------------------------------------

  const BLEND = {
    multiply: (s, d) => (s * d) / 255,
    screen: (s, d) => 255 - ((255 - s) * (255 - d)) / 255,
    overlay: (s, d) => (d < 128 ? (2 * s * d) / 255 : 255 - (2 * (255 - s) * (255 - d)) / 255),
  };

  // Source-over on straight (not premultiplied) RGBA. Plain normal blending at full opacity is the case
  // the built-in garments use, so it stays a simple loop.
  function over(dst, src, opacity = 1, blend = "normal") {
    const mode = BLEND[blend];
    for (let i = 0; i < dst.length; i += 4) {
      if (!src[i + 3]) continue;
      const as = (src[i + 3] / 255) * opacity;
      if (!as) continue;
      const ad = dst[i + 3] / 255, ao = as + ad * (1 - as);
      for (let c = 0; c < 3; c++) {
        let s = src[i + c];
        if (mode && ad) s = (1 - ad) * s + ad * mode(s, dst[i + c]);
        dst[i + c] = (s * as + dst[i + c] * ad * (1 - as)) / ao;
      }
      dst[i + 3] = ao * 255;
    }
  }

  // ---- Resampling a picture ------------------------------------------------------------------------------

  // Halve a picture with a 2x2 average (premultiplied), so a big logo shrinks without jagged edges.
  function halve({ width, height, data }) {
    const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1), out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const o = (Math.min(height - 1, y * 2 + j) * width + Math.min(width - 1, x * 2 + i)) * 4, al = data[o + 3];
        r += data[o] * al; g += data[o + 1] * al; b += data[o + 2] * al; a += al;
      }
      const o = (y * w + x) * 4;
      if (a) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = a / 4; }
    }
    return { width: w, height: h, data: out };
  }
  const mips = new WeakMap();
  function mip(image, level) {
    const chain = mips.get(image) || (mips.set(image, [image]), mips.get(image));
    while (chain.length <= level && chain[chain.length - 1].width > 1 && chain[chain.length - 1].height > 1) chain.push(halve(chain[chain.length - 1]));
    return chain[Math.min(level, chain.length - 1)];
  }

  // Bilinear sample at texel position (u, v), outside the picture is clear. Writes straight RGBA into out.
  function sample({ width, height, data }, u, v, out, o) {
    const x0 = Math.floor(u - 0.5), y0 = Math.floor(v - 0.5), fx = u - 0.5 - x0, fy = v - 0.5 - y0;
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const x = x0 + i, y = y0 + j;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const t = (i ? fx : 1 - fx) * (j ? fy : 1 - fy), p = (y * width + x) * 4, al = data[p + 3] * t;
      r += data[p] * al; g += data[p + 1] * al; b += data[p + 2] * al; a += al;
    }
    if (!a) return;
    out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = a;
  }

  /**
   * Paint one image layer into a fresh RGBA buffer for `geom`. The layer sits on `anchor` ("sheet" or "torso.front"
   * and so on): x, y are the picture's centre as fractions of that area; scale is its longer side as a fraction
   * of the area's width; rot is in degrees; mirror flips it left to right. Anything outside the area is cut off.
   */
  function paintImage(layer, image, geom) {
    const out = new Uint8ClampedArray(geom.width * geom.height * 4);
    const anchor = layer.anchor || "sheet", sheet = anchor === "sheet";
    const [part, face] = anchor.split("."), [rx, ry, rw, rh] = sheet ? [0, 0, W, H] : RECTS[part][face];
    const cx = rx + (layer.x ?? 0.5) * rw, cy = ry + (layer.y ?? 0.5) * rh;
    const k = ((layer.scale ?? 1) * rw) / Math.max(image.width, image.height);   // sheet pixels per picture pixel
    const rot = ((layer.rot || 0) * Math.PI) / 180, cos = Math.cos(rot), sin = Math.sin(rot);
    const level = Math.max(0, Math.floor(Math.log2(1 / (k * geom.scale))));
    const src = level ? mip(image, level) : image, shrink = src.width / image.width;
    for (let py = 0; py < geom.height; py++) for (let px = 0; px < geom.width; px++) {
      const sx = geom.ox + (px + 0.5) / geom.scale, sy = geom.oy + (py + 0.5) / geom.scale;
      if (sx < rx || sy < ry || sx >= rx + rw || sy >= ry + rh) continue;
      const dx = sx - cx, dy = sy - cy;
      let u = (dx * cos + dy * sin) / k + image.width / 2;
      const v = (-dx * sin + dy * cos) / k + image.height / 2;
      if (layer.mirror) u = image.width - u;
      sample(src, u * shrink, v * shrink, out, (py * geom.width + px) * 4);
    }
    return out;
  }

  // ---- The composer --------------------------------------------------------------------------------------

  const imageIds = new WeakMap();
  let nextImageId = 1;
  const imageId = image => imageIds.get(image) || (imageIds.set(image, nextImageId), nextImageId++);

  function create() {
    const cache = new Map();   // "sheet/layer id" -> { key, data }: a layer's painted result, kept until it changes

    // One layer on its own, painted for `geom`; null when it paints nothing (or isn't drawn yet).
    function paintLayer(layer, sheet, geom, project, images, hooks, used) {
      let key, make;
      if (layer.kind === "garment") {
        const item = O.byId.get(layer.item);
        if (!item || (!item.shade && !(item.draw && hooks?.draw))) return null;
        const values = { ...O.defaults(item), ...layer.params }, shading = project.shading !== false;
        key = JSON.stringify([layer.item, values, shading, geom.scale, item.draw ? !!hooks?.draw : 0]);
        make = () => {
          const kit = RCG.makeKit(values, shading);
          if (item.draw) return hooks.draw(item, kit, geom);
          return paint(new Uint8ClampedArray(geom.width * geom.height * 4), item.garment, p => item.shade(p, kit), { parts: item.parts });
        };
      } else if (layer.kind === "image") {
        const image = images?.[/^img:(.+)$/.exec(layer.src || "")?.[1]];
        if (!image) return null;
        const { id, hidden, opacity, blend, ...shape } = layer;
        key = JSON.stringify([shape, imageId(image), geom.scale]);
        make = () => paintImage(layer, image, geom);
      } else return null;
      const slot = `${sheet}/${layer.id}`;
      used.add(slot);
      let hit = cache.get(slot);
      if (hit?.key !== key) cache.set(slot, hit = { key, data: make() });
      return hit.data;
    }

    function stack(layers, sheet, geom, project, images, hooks, used, keep = () => true) {
      const out = new Uint8ClampedArray(geom.width * geom.height * 4);
      for (const layer of layers) {
        if (layer.hidden || !keep(layer)) continue;
        const data = paintLayer(layer, sheet, geom, project, images, hooks, used);
        if (data) over(out, data, layer.opacity ?? 1, layer.blend);
      }
      return out;
    }

    // A classic T-shirt is one square picture of the chest: the front graphics and logos, without the fabric.
    const isArt = layer => (layer.kind === "garment" ? !!O.byId.get(layer.item)?.draw : layer.kind === "image" && (layer.anchor || "sheet") !== "sheet");

    function render(project, images = {}, hooks = null) {
      const used = new Set(), sheets = project.sheets;
      const shirt = stack(sheets.shirt, "shirt", SHEET, project, images, hooks, used);
      const pants = stack(sheets.pants, "pants", SHEET, project, images, hooks, used);
      const [x, y] = RECTS.torso.front;
      const tshirt = stack(sheets.shirt, "tshirt", { width: TSHIRT, height: TSHIRT, scale: 4, ox: x, oy: y }, project, images, hooks, used, isArt);
      for (const slot of cache.keys()) if (!used.has(slot)) cache.delete(slot);
      return { shirt, pants, tshirt };
    }
    return { render, cacheSize: () => cache.size };
  }

  const shared = create();
  const render = (...args) => shared.render(...args);
  const isBlank = data => { for (let i = 3; i < data.length; i += 4) if (data[i]) return false; return true; };

  RCG.compose = { W, H, TSHIRT, create, render, over, paintImage, isBlank };
})(globalThis.RCG || (globalThis.RCG = {}));
