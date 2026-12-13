// Every built-in garment, drawn by code (no image files). Add one here and it appears in the list.
//
// A garment has either shade(p, k), which colours one point on the body (see template.js),
// or draw(ctx, k), which draws onto the flat template (text and emblems).
(function (RCG) {
  "use strict";
  const { rgb, mul, mix, odd, pattern, light, patch, segDist, oval } = RCG.fabric;
  const { RECTS } = RCG.template;

  // The colours and helpers a garment paints with. main = chosen colour and pattern, trim = second colour.
  function makeKit(params, shading) {
    const c1 = rgb(params.color), c2 = rgb(params.color2);
    const lit = shading ? light : () => 1;
    return {
      c1, c2, opts: params,
      main: (p, f = 1) => mul(pattern(p, c1, c2, params.pattern), lit(p) * f),
      trim: (p, f = 1) => mul(c2, lit(p) * f),
      paint: (p, c, f = 1) => mul(c, lit(p) * f),
      rib: (p, c, f = 1) => mul(c, lit(p) * f * (odd(p.s / 3) ? 0.85 : 1.04)),
    };
  }

  const arm = p => p.part === "rarm" || p.part === "larm";
  const outer = p => (p.part[0] === "r" && p.face === "right") || (p.part[0] === "l" && p.face === "left");
  const sleeveFace = p => p.face === "left" || p.face === "right";
  const METAL = [176, 181, 190], DARK = [34, 34, 39];
  const ARMS = ["rarm", "larm"], LEGS = ["rleg", "lleg"], TORSO = ["torso"];

  // Below 1 inside the neck opening of a torso; just above 1 is where a collar goes.
  function neck(p, rx, frontDepth, backDepth) {
    if (p.part !== "torso") return 9;
    if (p.face === "front") return oval(p.X / rx, p.d / frontDepth);
    if (p.face === "back") return oval(p.X / rx, p.d / backDepth);
    if (p.face === "top") return oval(p.X / rx, p.Z / 46);
    return 9;
  }

  const items = [];
  const add = (garment, section, id, name, colors, extra) =>
    items.push({ id, garment, section, name, colors, patterns: true, labels: ["Colour", "Trim / accent"], ...extra });

  // ---- Shirt: base layer ----------------------------------------------------------------------------
  add("shirt", "base", "tee", "T-shirt", ["#f1f1ee", "#c9c9c4"], {
    shade(p, k) {
      if (arm(p)) return p.d >= 54 ? null : p.d >= 49 ? k.trim(p) : k.main(p);
      const n = neck(p, 24, 14, 7);
      return n < 1 ? null : n < 1.24 ? k.trim(p) : k.main(p);
    },
  });
  add("shirt", "base", "longsleeve", "Long-sleeve tee", ["#3b414b", "#262a31"], {
    shade(p, k) {
      if (arm(p)) return p.d >= 119 ? null : p.d >= 110 ? k.rib(p, k.c2) : k.main(p);
      const n = neck(p, 24, 13, 7);
      return n < 1 ? null : n < 1.24 ? k.trim(p) : k.main(p);
    },
  });
  add("shirt", "base", "tank", "Tank top", ["#202227", "#484c55"], {
    parts: TORSO,
    shade(p, k) {
      const ax = Math.abs(p.X);
      if (p.face === "top") return ax > 24 && ax < 46 ? k.main(p) : null;
      if (p.face === "bottom") return k.main(p);
      if (sleeveFace(p)) return p.d < 46 ? null : p.d < 51 ? k.trim(p) : k.main(p);
      const n = neck(p, 27, 36, 20), armhole = oval((64 - ax) / 19, p.d / 48);
      if (n < 1 || armhole < 1) return null;
      return n < 1.16 || armhole < 1.22 ? k.trim(p) : k.main(p);
    },
  });

  // ---- Shirt: shirts and sweaters -------------------------------------------------------------------
  add("shirt", "top", "buttonup", "Button-up shirt", ["#dbe6f5", "#33415c"], {
    labels: ["Colour", "Buttons / accent"],
    shade(p, k) {
      if (arm(p)) {
        if (p.d >= 119) return null;
        if (p.d >= 106) return k.main(p, p.d < 108 ? 0.72 : 1.05);
        return k.main(p);
      }
      const ax = Math.abs(p.X);
      if (p.face === "front") {
        if (p.d < 20 && ax < 11 * (1 - p.d / 20)) return null;
        const leaf = patch(ax, p.d, [[5, -2], [31, -2], [23, 23]], 1.4);
        if (leaf) return k.main(p, leaf === 2 ? 0.7 : 1.09);
        for (const y of [28, 48, 68, 88, 108]) if (oval(p.X, p.d - y) < 2.8) return k.trim(p);
        if (Math.abs(ax - 6) < 0.8) return k.main(p, 0.74);
        const pocket = patch(p.X, p.d, [[18, 38], [46, 38], [46, 60], [32, 66], [18, 60]], 1.3);
        if (pocket === 2) return k.main(p, 0.74);
      }
      if (p.face === "back" && Math.abs(p.d - 22) < 0.8) return k.main(p, 0.74);
      return k.main(p);
    },
  });
  add("shirt", "top", "polo", "Polo shirt", ["#1f5c45", "#f0ede4"], {
    shade(p, k) {
      if (arm(p)) return p.d >= 58 ? null : p.d >= 50 ? k.rib(p, k.c2) : k.main(p);
      const ax = Math.abs(p.X);
      if (p.face === "front") {
        if (p.d < 15 && ax < 9 * (1 - p.d / 15)) return null;
        const leaf = patch(ax, p.d, [[3, -2], [31, -2], [26, 18], [10, 14]], 1.4);
        if (leaf) return k.trim(p, leaf === 2 ? 0.75 : 1);
        for (const y of [24, 37]) if (oval(p.X, p.d - y) < 2.4) return k.trim(p);
        if (p.d < 47 && (Math.abs(ax - 5.5) < 0.8 || (ax < 5.5 && p.d > 45.5))) return k.main(p, 0.72);
      }
      if (p.face === "back" && p.d < 6 && ax < 32) return k.trim(p);
      if (p.face === "top" && ax < 34) return k.trim(p);
      return k.main(p);
    },
  });
  add("shirt", "top", "turtleneck", "Turtleneck", ["#26272c", "#55575f"], {
    shade(p, k) {
      if (arm(p)) return p.d >= 120 ? null : p.d >= 108 ? k.rib(p, k.c1) : k.main(p);
      const ax = Math.abs(p.X);
      if (p.face === "top" && ax < 34) return k.rib(p, k.c1, 0.95);
      if ((p.face === "front" || p.face === "back") && ax < 30 && p.d < 15)
        return p.d < 13 ? k.rib(p, k.c1) : k.main(p, 0.65);
      return k.main(p);
    },
  });
  add("shirt", "top", "sweater", "Sweater", ["#7b2d35", "#e8dcc8"], {
    shade(p, k) {
      if (arm(p)) return p.d >= 119 ? null : p.d >= 107 ? k.rib(p, k.c2) : k.main(p);
      const n = neck(p, 24, 14, 7);
      if (n < 1) return null;
      return n < 1.38 || (p.side && p.d >= 115) ? k.rib(p, k.c2) : k.main(p);
    },
  });
  add("shirt", "top", "hoodie", "Hoodie", ["#59616f", "#f2f2f2"], {
    labels: ["Colour", "Drawstrings / accent"],
    shade(p, k) {
      if (arm(p)) return p.d >= 119 ? null : p.d >= 107 ? k.rib(p, k.c1, 0.9) : k.main(p);
      const ax = Math.abs(p.X);
      if (p.side && p.d >= 115) return k.rib(p, k.c1, 0.9);
      if (p.face === "front") {
        const n = oval(p.X / 24, p.d / 15);
        if (n < 1) return null;
        if (Math.abs(ax - 9) < 1.7 && p.d > 20 && p.d < 57) return k.trim(p);
        if (Math.abs(ax - 9) < 2.6 && p.d >= 57 && p.d < 64) return k.trim(p, 0.72);
        if (n < 1.95) return k.main(p, n < 1.75 ? 0.82 : 0.66);
        const pocket = patch(p.X, p.d, [[-30, 78], [30, 78], [47, 113], [-47, 113]], 1.8);
        if (pocket) return k.main(p, pocket === 2 ? 0.68 : 0.95);
      } else if (p.face === "back") {
        const hood = oval(p.X / 42, p.d / 64);
        if (hood < 1) return k.main(p, hood > 0.93 ? 0.68 : 0.9);
      } else if (p.face === "top" && ax < 38) return k.main(p, 0.86);
      return k.main(p);
    },
  });

  // ---- Shirt: jackets -------------------------------------------------------------------------------
  add("shirt", "outer", "zipjacket", "Zip jacket", ["#2d4a6b", "#1b2b40"], {
    options: [{ key: "front", label: "Front", choices: ["Open", "Closed"], value: "Open" }],
    shade(p, k) {
      if (arm(p)) return p.d >= 119 ? null : p.d >= 108 ? k.rib(p, k.c2) : k.main(p);
      const ax = Math.abs(p.X), open = k.opts.front === "Open";
      const half = open ? 15 + Math.max(0, 34 - p.d) * 0.5 : 0;
      if (p.side && p.d >= 116) return open && p.face === "front" && ax < half ? null : k.rib(p, k.c2);
      if (p.face === "front") {
        if (ax < half) return null;
        if (ax < (open ? half + 3 : 1.8)) return k.paint(p, METAL, odd(p.d / 2) ? 1.05 : 0.75);
        if (p.d < 12 && ax < half + 26) return k.main(p, p.d < 10 ? 0.82 : 0.62);
        if (segDist(ax, p.d, 26, 76, 46, 102) < 1.7) return k.main(p, 0.62);
      } else if (p.face === "back" && p.d < 7 && ax < 30) return k.main(p, 0.8);
      else if (p.face === "top") return ax < half ? null : k.main(p, 0.92);
      return k.main(p);
    },
  });
  add("shirt", "outer", "bomber", "Bomber jacket", ["#4a5a3a", "#23271f"], {
    labels: ["Colour", "Ribbing / accent"],
    shade(p, k) {
      if (arm(p)) {
        if (p.d >= 119) return null;
        if (p.d >= 106) return k.rib(p, k.c2);
        if (p.part === "larm" && p.face === "left") {
          if (p.d > 31 && p.d < 34 && p.fx > 16 && p.fx < 48) return k.paint(p, METAL);
          if (patch(p.fx, p.d, [[12, 27], [52, 27], [52, 58], [12, 58]], 1.5) === 2) return k.main(p, 0.66);
        }
        return k.main(p);
      }
      const ax = Math.abs(p.X);
      if (p.side && p.d >= 112) return k.rib(p, k.c2);
      if (p.face === "front") {
        const n = neck(p, 25, 12, 7);
        if (n < 1) return null;
        if (n < 1.6) return k.rib(p, k.c2);
        if (ax < 1.8) return k.paint(p, METAL, odd(p.d / 2) ? 1.05 : 0.75);
        if (segDist(ax, p.d, 27, 72, 43, 98) < 2.4) return k.trim(p);
      } else if (p.face === "back" && p.d < 9 && ax < 30) return k.rib(p, k.c2);
      else if (p.face === "top" && ax < 34) return k.rib(p, k.c2);
      return k.main(p);
    },
  });
  add("shirt", "outer", "blazer", "Suit jacket", ["#262a36", "#b8323a"], {
    labels: ["Colour", "Pocket square"],
    shade(p, k) {
      if (arm(p)) {
        if (p.d >= 119) return null;
        if (outer(p)) for (const y of [102, 111]) if (oval(p.Z + 20, p.d - y) < 2.6) return k.paint(p, DARK);
        return k.main(p);
      }
      const ax = Math.abs(p.X);
      if (p.face === "front") {
        const v = p.d < 78 ? 29 * (1 - p.d / 78) : 0;
        if (ax < v) return null;
        const lapel = v + 15 - Math.max(0, p.d - 44) * 0.3;
        if (p.d < 86 && ax < lapel) {
          if (ax > lapel - 1.4 || ax < v + 1.2 || (p.d > 24 && p.d < 26.5 && ax > v + 6)) return k.main(p, 0.58);
          return k.main(p, 0.84);
        }
        if (p.d >= 78 && ax < 1) return k.main(p, 0.6);
        for (const y of [85, 103]) if (oval(p.X - 5, p.d - y) < 3.2) return k.paint(p, DARK);
        if (ax > 18 && ax < 50 && (Math.abs(p.d - 99) < 1 || Math.abs(p.d - 106) < 0.8)) return k.main(p, 0.62);
        if (patch(p.X, p.d, [[24, 41], [28, 32], [33, 38], [38, 31], [43, 41]], 0.5)) return k.trim(p);
        if (p.d > 40.5 && p.d < 43 && p.X > 20 && p.X < 47) return k.main(p, 0.6);
      } else if (p.face === "back" && p.d > 92 && ax < 1) return k.main(p, 0.62);
      else if (p.face === "top" && ax < 22) return null;
      return k.main(p);
    },
  });
  add("shirt", "outer", "varsity", "Varsity jacket", ["#8c1f2c", "#efe8d6"], {
    labels: ["Body", "Sleeves / stripes"],
    shade(p, k) {
      const band = at => (at > 0 && at < 1 ? k.trim(p) : k.rib(p, k.c1, 0.9));
      if (arm(p)) return p.d >= 119 ? null : p.d >= 106 ? band((p.d - 110) / 3.5) : k.trim(p);
      const ax = Math.abs(p.X), n = neck(p, 24, 12, 6);
      if (n < 1) return null;
      if (n < 1.55) return band((n - 1.2) / 0.14);
      if (p.side && p.d >= 113) return band((p.d - 118) / 3.5);
      if (p.face === "front") {
        for (const y of [30, 52, 74, 96]) if (oval(p.X, p.d - y) < 3.4) return k.trim(p);
        if (ax < 1) return k.main(p, 0.62);
        if (segDist(ax, p.d, 29, 74, 43, 100) < 2.6) return k.trim(p);
      }
      return k.main(p);
    },
  });
  add("shirt", "outer", "vest", "Puffer vest", ["#c2641f", "#2a2a2a"], {
    parts: TORSO, labels: ["Colour", "Accent"],
    shade(p, k) {
      const ax = Math.abs(p.X);
      if (p.face === "top") return ax > 22 && ax < 50 ? k.main(p) : null;
      if (p.face === "bottom") return k.main(p);
      if (sleeveFace(p) && p.d < 54) return null;
      if ((p.face === "front" || p.face === "back") && oval((64 - ax) / 15, p.d / 54) < 1) return null;
      if (p.face === "front") {
        const n = neck(p, 22, 16, 5);
        if (n < 1) return null;
        if (n < 1.65) return k.main(p, 0.76);
        if (ax < 2) return k.paint(p, METAL, odd(p.d / 2) ? 1.05 : 0.75);
      }
      const ridge = p.d % 26;
      return k.main(p, ridge < 1.7 ? 0.64 : 1.12 - (Math.abs(ridge - 13) / 13) * 0.2);
    },
  });

  // ---- Shirt: graphics ------------------------------------------------------------------------------
  // Run `body` clipped to one torso face, with (0, 0) at its top-left corner.
  function onTorso(ctx, face, body) {
    const [x, y, w, h] = RECTS.torso[face];
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.translate(x, y);
    body();
    ctx.restore();
  }
  function lettering(ctx, text, x, y, size, maxWidth, fill, edge) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    const font = s => `900 ${s}px "Arial Black", "Segoe UI", Impact, sans-serif`;
    ctx.font = font(size);
    while (size > 6 && ctx.measureText(text).width > maxWidth) ctx.font = font(--size);
    ctx.lineWidth = Math.max(2, size / 7);
    ctx.strokeStyle = edge;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }

  const LAYER = { key: "layer", label: "Layer", choices: ["Over jacket", "Under jacket"], value: "Over jacket" };

  add("shirt", "graphic", "text", "Chest text", ["#ffffff", "#17171b"], {
    patterns: false, labels: ["Letters", "Outline"],
    options: [
      { key: "text", label: "Text", value: "HELLO" },
      { key: "place", label: "Side", choices: ["Front", "Back"], value: "Front" },
      LAYER,
    ],
    draw(ctx, k) {
      onTorso(ctx, k.opts.place.toLowerCase(), () => lettering(ctx, k.opts.text, 64, 50, 34, 112, k.opts.color, k.opts.color2));
    },
  });
  add("shirt", "graphic", "number", "Jersey number", ["#ffffff", "#17171b"], {
    patterns: false, labels: ["Numbers", "Outline"],
    options: [{ key: "text", label: "Number", value: "07" }, LAYER],
    draw(ctx, k) {
      onTorso(ctx, "back", () => lettering(ctx, k.opts.text, 64, 68, 66, 108, k.opts.color, k.opts.color2));
      onTorso(ctx, "front", () => lettering(ctx, k.opts.text, 94, 44, 26, 40, k.opts.color, k.opts.color2));
    },
  });

  const SHAPES = {
    Star: ctx => {
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.45 : 1, a = -Math.PI / 2 + (i * Math.PI) / 5;
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
    },
    Heart: ctx => {
      ctx.moveTo(0, 0.9);
      ctx.bezierCurveTo(-1.6, -0.2, -0.8, -1.3, 0, -0.45);
      ctx.bezierCurveTo(0.8, -1.3, 1.6, -0.2, 0, 0.9);
    },
    Lightning: ctx => {
      for (const [x, y] of [[0.25, -1], [-0.6, 0.15], [-0.05, 0.15], [-0.3, 1], [0.65, -0.2], [0.08, -0.2]]) ctx.lineTo(x, y);
    },
    Ring: ctx => {
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.moveTo(0.55, 0);
      ctx.arc(0, 0, 0.55, 0, Math.PI * 2, true);
    },
    Diamond: ctx => {
      for (const [x, y] of [[0, -1], [0.75, 0], [0, 1], [-0.75, 0]]) ctx.lineTo(x, y);
    },
  };
  add("shirt", "graphic", "emblem", "Emblem", ["#ffd23f", "#17171b"], {
    patterns: false, labels: ["Fill", "Outline"],
    options: [
      { key: "shape", label: "Shape", choices: Object.keys(SHAPES), value: "Star" },
      { key: "place", label: "Place", choices: ["Left chest", "Centre", "Back"], value: "Left chest" },
      LAYER,
    ],
    draw(ctx, k) {
      const [face, x, y, r] = { "Left chest": ["front", 94, 38, 15], Centre: ["front", 64, 58, 32], Back: ["back", 64, 60, 36] }[k.opts.place];
      onTorso(ctx, face, () => {
        ctx.translate(x, y);
        ctx.scale(r, r);
        ctx.beginPath();
        SHAPES[k.opts.shape](ctx);
        ctx.closePath();
        ctx.lineJoin = "round";
        ctx.lineWidth = 4 / r;
        ctx.strokeStyle = k.opts.color2;
        ctx.stroke();
        ctx.fillStyle = k.opts.color;
        ctx.fill();
      });
    },
  });
  add("shirt", "graphic", "sleevestripes", "Sleeve stripes", ["#ffffff", "#ffffff"], {
    parts: ARMS, patterns: false, labels: ["Upper stripe", "Lower stripe"], options: [LAYER],
    shade(p, k) {
      if (!p.side) return null;
      if (p.d >= 17 && p.d < 24) return k.main(p);
      return p.d >= 29 && p.d < 36 ? k.trim(p) : null;
    },
  });

  // ---- Shirt: accessories ---------------------------------------------------------------------------
  add("shirt", "acc", "gloves", "Gloves", ["#2b2b30", "#585862"], {
    parts: ARMS,
    shade(p, k) {
      if (p.face === "bottom") return k.main(p, 0.9);
      if (p.d < 102) return null;
      if (p.d < 108) return k.trim(p);
      return k.main(p, (p.face === "front" || p.face === "back") && p.d > 117 && p.fx % 16 < 1.2 ? 0.62 : 1);
    },
  });
  add("shirt", "acc", "fingerless", "Fingerless gloves", ["#3a2c22", "#1f1914"], {
    parts: ARMS,
    shade(p, k) {
      if (!p.side || p.d < 99 || p.d >= 118) return null;
      return p.d < 104 ? k.trim(p) : k.main(p);
    },
  });
  add("shirt", "acc", "watch", "Wristwatch", ["#27272c", "#c9a227"], {
    parts: ["larm"], patterns: false, labels: ["Strap", "Case"],
    shade(p, k) {
      if (!p.side) return null;
      if (p.face === "front") {
        const e = oval((p.fx - 32) / 12, (p.d - 103) / 10);
        if (e < 0.74) {
          const hand = segDist(p.fx, p.d, 32, 103, 32, 97) < 1 || segDist(p.fx, p.d, 32, 103, 37, 105) < 1;
          return hand ? DARK : [236, 238, 242];
        }
        if (e < 1) return k.trim(p, 1.05);
      }
      return p.d >= 98 && p.d < 108 ? k.main(p) : null;
    },
  });
  add("shirt", "acc", "tie", "Tie", ["#9c2b31", "#e8c766"], {
    parts: TORSO,
    shade(p, k) {
      if (p.face !== "front") return null;
      const knot = patch(p.X, p.d, [[-9, 8], [9, 8], [5.5, 20], [-5.5, 20]], 1.2);
      const blade = patch(p.X, p.d, [[-5.5, 20], [5.5, 20], [11, 90], [0, 104], [-11, 90]], 1.2);
      if (!knot && !blade) return null;
      if (knot === 2 || blade === 2) return k.main(p, 0.6);
      return k.main(p, knot ? 1.1 : 1);
    },
  });
  add("shirt", "acc", "necklace", "Chain necklace", ["#e3b53c", "#f4f4f4"], {
    parts: TORSO, patterns: false, labels: ["Chain", "Pendant"],
    shade(p, k) {
      const ax = Math.abs(p.X);
      if (p.face === "back") return p.d < 3.5 && ax < 30 ? k.paint(p, k.c1) : null;
      if (p.face !== "front") return null;
      const pendant = oval(p.X, p.d - 52);
      if (pendant < 7.5) return pendant < 4.6 ? k.trim(p) : k.paint(p, k.c1);
      if (p.d > 2 && Math.abs(oval(p.X / 30, p.d / 47) - 1) < 0.06)
        return k.paint(p, k.c1, odd(Math.atan2(p.d, p.X) * 13) ? 1.15 : 0.72);
      return null;
    },
  });
  add("shirt", "acc", "scarf", "Scarf", ["#b3402e", "#f0e6d2"], {
    parts: TORSO,
    shade(p, k) {
      if (p.face === "top") return k.main(p, 0.95);
      if (!p.side) return null;
      if (p.face === "front") {
        const tail = patch(p.X, p.d, [[6, 10], [28, 10], [30, 86], [8, 86]], 1.4);
        if (tail) return k.main(p, tail === 2 ? 0.7 : 1);
        if (p.X > 8 && p.X < 30 && p.d >= 86 && p.d < 95) return odd(p.X / 2.6) ? k.trim(p) : null;
      }
      return p.d < 15 ? k.main(p, p.d > 13 ? 0.7 : 0.94) : null;
    },
  });
  add("shirt", "acc", "backpack", "Backpack", ["#35507a", "#d8d8d8"], {
    parts: TORSO, labels: ["Colour", "Buckles / zips"],
    shade(p, k) {
      const ax = Math.abs(p.X), strap = Math.abs(ax - 39);
      if (p.face === "front") {
        if (p.d >= 39 && p.d < 48 && ax < 6) return k.trim(p, 1.1);
        if (strap < 7.5 && p.d < 106) return k.main(p, strap > 6 ? 0.66 : 1);
        return p.d >= 41 && p.d < 46 && ax < 32 ? k.trim(p, 0.8) : null;
      }
      if (p.face === "top") return strap < 7.5 ? k.main(p) : null;
      if (p.face !== "back") return null;
      const bag = patch(p.X, p.d, [[-40, 14], [40, 14], [49, 26], [49, 112], [-49, 112], [-49, 26]], 2.2);
      if (!bag) return strap < 7.5 && p.d < 16 ? k.main(p) : null;
      if (p.d >= 36 && p.d < 39 && ax < 40) return k.trim(p);
      const pocket = patch(p.X, p.d, [[-32, 66], [32, 66], [32, 102], [-32, 102]], 1.8);
      if (pocket) return k.main(p, pocket === 2 ? 0.62 : 0.9);
      return k.main(p, bag === 2 ? 0.66 : 1);
    },
  });
  add("shirt", "acc", "suspenders", "Suspenders", ["#6b3b22", "#c9a227"], {
    parts: TORSO, labels: ["Straps", "Clips"],
    shade(p, k) {
      const off = Math.abs(Math.abs(p.X) - 30);
      if (off >= 5) return null;
      if (p.face === "top") return k.main(p);
      if ((p.face !== "front" && p.face !== "back") || p.d >= 104) return null;
      return p.d >= 96 ? k.trim(p) : k.main(p, off > 3.8 ? 0.72 : 1);
    },
  });

  // ---- Pants: socks ---------------------------------------------------------------------------------
  const socks = (id, name, start) => add("pants", "socks", id, name, ["#f4f4f2", "#c0392b"], {
    parts: LEGS, labels: ["Colour", "Stripes"],
    shade(p, k) {
      if (p.face === "bottom") return k.main(p, 0.9);
      if (p.d < start) return null;
      const into = p.d - start;
      if ((into >= 4 && into < 8) || (into >= 11 && into < 14)) return k.trim(p);
      return k.main(p, into < 2.5 ? 0.82 : odd(p.s / 3) ? 0.95 : 1.03);
    },
  });
  socks("crewsocks", "Crew socks", 92);
  socks("kneesocks", "Knee socks", 66);

  // ---- Pants: bottoms -------------------------------------------------------------------------------
  // Trousers start at the waist, low on the torso.
  const WAIST = 95;
  const stitch = p => p.s % 5 < 3;

  add("pants", "bottom", "jeans", "Jeans", ["#3f6391", "#d99a3d"], {
    labels: ["Denim", "Stitching"],
    shade(p, k) {
      const ax = Math.abs(p.X);
      if (p.part === "torso") {
        if (p.d < WAIST) return null;
        if (p.side && p.d < 103) {
          if ((Math.abs(p.d - 96.8) < 0.7 || Math.abs(p.d - 101.6) < 0.7) && stitch(p)) return k.trim(p);
          return k.main(p, p.s % 48 < 4.5 ? 0.74 : 0.92);
        }
        if (p.face === "front") {
          if (Math.abs(p.X - 4) < 0.8 && p.d < 123 && p.d % 5 < 3) return k.trim(p);
          if (p.d > 103 && Math.abs(oval((ax - 50) / 26, (p.d - 102) / 17) - 1) < 0.06) return k.trim(p);
        }
        if (p.face === "back" && patch(ax, p.d, [[12, 108], [44, 108], [43, 123], [28, 128], [13, 123]], 1.4) === 2)
          return k.trim(p);
        return k.main(p);
      }
      if (p.d >= 119) return null;
      if (Math.abs(p.d - 113) < 0.8 && stitch(p)) return k.trim(p);
      if (outer(p) && Math.abs(p.fx - 32) < 0.8 && p.d % 5 < 3) return k.trim(p);
      let fade = 1;
      if (p.face === "front") {
        const across = ((p.fx - 32) / 17) ** 2;
        fade += 0.2 * Math.exp(-across - ((p.d - 34) / 24) ** 2) + 0.14 * Math.exp(-across - ((p.d - 70) / 9) ** 2);
      }
      return k.main(p, p.d > 114 ? fade * 0.9 : fade);
    },
  });
  add("pants", "bottom", "slacks", "Slacks", ["#363941", "#202228"], {
    shade(p, k) {
      const ax = Math.abs(p.X);
      if (p.part === "torso") {
        if (p.d < WAIST) return null;
        if (p.side && p.d < 102) return k.main(p, 0.82);
        if (p.face === "front" && Math.abs(p.X - 3) < 0.7 && p.d < 122) return k.main(p, 0.66);
        if (p.face === "back" && Math.abs(p.d - 111) < 0.8 && ax > 16 && ax < 44) return k.main(p, 0.62);
        return k.main(p);
      }
      if (p.d >= 120) return null;
      if (p.face === "front" || p.face === "back") {
        if (Math.abs(p.fx - 32) < 0.9) return k.main(p, 1.32);
        if (Math.abs(p.fx - 33.8) < 0.7) return k.main(p, 0.76);
      }
      if (outer(p) && segDist(p.fx, p.d, 20, 0, 31, 26) < 1) return k.main(p, 0.62);
      return k.main(p);
    },
  });
  add("pants", "bottom", "cargo", "Cargo pants", ["#77704f", "#474231"], {
    labels: ["Colour", "Buttons / accent"],
    shade(p, k) {
      if (p.part === "torso") {
        if (p.d < WAIST) return null;
        if (p.side && p.d < 103) return k.main(p, p.s % 48 < 4.5 ? 0.66 : 0.85);
        if (p.face === "front" && Math.abs(p.X - 4) < 0.8 && p.d < 123) return k.main(p, 0.66);
        return k.main(p);
      }
      if (p.d >= 119) return null;
      if (outer(p)) {
        if (oval(p.fx - 32, p.d - 50) < 3) return k.trim(p);
        const flap = patch(p.fx, p.d, [[8, 42], [56, 42], [56, 55], [32, 59], [8, 55]], 1.4);
        if (flap) return k.main(p, flap === 2 ? 0.6 : 0.82);
        const pocket = patch(p.fx, p.d, [[10, 52], [54, 52], [54, 87], [10, 87]], 1.5);
        if (pocket) return k.main(p, pocket === 2 ? 0.64 : 0.94);
      }
      if (p.face === "front" && (Math.abs(p.d - 62) < 0.8 || Math.abs(p.d - 79) < 0.8)) return k.main(p, 0.7);
      return k.main(p, p.d > 112 ? 0.86 : 1);
    },
  });
  add("pants", "bottom", "joggers", "Joggers", ["#6b6f78", "#f4f4f4"], {
    labels: ["Colour", "Side stripes"],
    shade(p, k) {
      if (p.part === "torso") {
        if (p.d < WAIST) return null;
        if (p.face === "front" && Math.abs(Math.abs(p.X) - 7) < 1.5 && p.d > 101 && p.d < 123) return k.trim(p);
        return p.side && p.d < 104 ? k.rib(p, k.c1, 0.9) : k.main(p);
      }
      if (p.d >= 119) return null;
      if (p.d >= 105) return k.rib(p, k.c1, 0.86);
      if (outer(p) && (Math.abs(p.fx - 29) < 2.6 || Math.abs(p.fx - 37) < 2.6)) return k.trim(p);
      return k.main(p);
    },
  });
  add("pants", "bottom", "shorts", "Shorts", ["#b49c75", "#f1ead8"], {
    labels: ["Colour", "Stitching"],
    shade(p, k) {
      if (p.part === "torso") {
        if (p.d < WAIST) return null;
        return k.main(p, p.side && p.d < 103 ? 0.84 : 1);
      }
      if (p.d >= 60) return null;
      if (Math.abs(p.d - 54.5) < 0.8 && stitch(p)) return k.trim(p);
      if (outer(p) && Math.abs(p.fx - 32) < 0.8) return k.main(p, 0.72);
      return k.main(p, p.d > 53 ? 0.9 : 1);
    },
  });
  add("pants", "bottom", "skirt", "Pleated skirt", ["#7a2f45", "#e9dfcf"], {
    labels: ["Colour", "Hem stripe"],
    shade(p, k) {
      if (p.part === "torso") {
        if (p.d < WAIST) return null;
        return k.main(p, p.side && p.d < 103 ? 0.78 : 1);
      }
      if (p.d >= 50) return null;
      if (p.d >= 42 && p.d < 46) return k.trim(p);
      return k.main(p, p.s % 16 < 1.1 ? 0.64 : odd(p.s / 16) ? 0.82 : 1.06);
    },
  });

  // ---- Pants: shoes ---------------------------------------------------------------------------------
  const sneaker = (id, name, top, colors) => add("pants", "shoes", id, name, colors, {
    parts: LEGS, patterns: false, labels: ["Upper", "Sole / laces"],
    shade(p, k) {
      if (p.face === "bottom") return k.trim(p, 0.72);
      if (p.d < top) return null;
      if (p.d >= 121) return k.trim(p);
      if (p.d >= 119.5) return k.main(p, 0.6);
      if (p.d < top + 3) return k.trim(p, 0.86);
      if (p.face === "front") {
        if (p.d < 118 && Math.abs(p.fx - 32) < 11 && (p.d - top - 3) % 4.5 < 1.7) return k.trim(p);
        if (p.d > 113 && oval((p.fx - 32) / 27, (p.d - 121) / 9) < 1) return k.main(p, 1.18);
      }
      if (outer(p)) {
        if (top < 100 && oval(p.fx - 32, p.d - 104) < 6) return k.trim(p);
        if (segDist(p.fx, p.d, 12, 119, 52, 111) < 2) return k.trim(p);
      }
      return k.main(p);
    },
  });
  sneaker("sneakers", "Sneakers", 108, ["#c8313b", "#f5f5f3"]);
  sneaker("hightops", "High-tops", 96, ["#22222a", "#f5f5f3"]);
  add("pants", "shoes", "boots", "Boots", ["#73502f", "#2a211b"], {
    parts: LEGS, patterns: false, labels: ["Leather", "Sole / laces"],
    shade(p, k) {
      if (p.face === "bottom") return k.trim(p, 0.8);
      if (p.d < 86) return null;
      if (p.d >= 119) return k.trim(p, p.s % 7 < 3 && p.d > 123 ? 0.7 : 1);
      if (p.d < 90) return k.main(p, 0.72);
      if (p.face === "front") {
        if (p.fx > 22 && p.fx < 42 && p.d > 92 && p.d < 110) {
          const across = (p.fx - 22) / 20, down = ((p.d - 92) % 9) / 9;
          if (Math.abs(down - across) < 0.14 || Math.abs(down - (1 - across)) < 0.14) return k.trim(p, 1.3);
        }
        if (p.d > 110.5 && p.d < 112) return k.main(p, 0.62);
        if (p.d >= 112) return k.main(p, 0.86);
      } else if (Math.abs(p.d - 113) < 0.7 && stitch(p)) return k.main(p, 1.45);
      return k.main(p);
    },
  });
  add("pants", "shoes", "dressshoes", "Dress shoes", ["#3a2a2a", "#141212"], {
    parts: LEGS, patterns: false, labels: ["Leather", "Sole"],
    shade(p, k) {
      if (p.face === "bottom") return k.trim(p);
      if (p.d < 112) return null;
      if (p.d >= 123) return k.trim(p);
      if (p.face === "front") {
        if (oval((p.fx - 22) / 9, (p.d - 117) / 2.4) < 1) return k.paint(p, mix(k.c1, [255, 255, 255], 0.3));
        if (Math.abs(p.fx - 32) < 6 && p.d < 118 && p.d % 2.6 < 1) return k.main(p, 0.55);
      }
      return k.main(p, p.d < 113.5 ? 1.35 : 1);
    },
  });

  // ---- Pants: accessories ---------------------------------------------------------------------------
  add("pants", "gear", "belt", "Belt", ["#3b2a1d", "#d4af37"], {
    parts: TORSO, patterns: false, labels: ["Leather", "Buckle"],
    shade(p, k) {
      if (!p.side) return null;
      if (p.face === "front" && Math.abs(p.X) < 11 && p.d >= 93 && p.d < 108) {
        if (Math.abs(p.X) < 7 && p.d >= 96.5 && p.d < 104.5) return Math.abs(p.X) < 1.3 ? k.trim(p) : k.main(p, 0.7);
        return k.trim(p);
      }
      if (p.d < 95 || p.d >= 106) return null;
      if (p.face === "front" && p.X > 14 && p.X < 44 && p.X % 7 < 2 && Math.abs(p.d - 100.5) < 1) return k.main(p, 0.4);
      return k.main(p, (Math.abs(p.d - 96.8) < 0.5 || Math.abs(p.d - 104) < 0.5) && stitch(p) ? 1.6 : 1);
    },
  });
  add("pants", "gear", "kneepads", "Knee pads", ["#2f3134", "#5a5e66"], {
    parts: LEGS, patterns: false, labels: ["Straps / pad", "Cap"],
    shade(p, k) {
      if (!p.side) return null;
      if (p.face !== "front") return (p.d >= 58 && p.d < 62) || (p.d >= 72 && p.d < 76) ? k.main(p, 0.7) : null;
      const pad = patch(p.fx, p.d, [[12, 52], [52, 52], [59, 62], [55, 81], [9, 81], [5, 62]], 2);
      if (!pad) return null;
      const cap = patch(p.fx, p.d, [[19, 57], [45, 57], [48, 74], [16, 74]], 1.5);
      if (cap) return k.trim(p, cap === 2 ? 0.7 : 1.08);
      return k.main(p, pad === 2 ? 0.62 : 1);
    },
  });
  add("pants", "gear", "pouch", "Thigh pouch", ["#4b503a", "#b8b8b8"], {
    parts: ["rleg"], labels: ["Colour", "Clip"],
    shade(p, k) {
      if (!p.side) return null;
      if (p.face === "right") {
        if (oval(p.fx - 32, p.d - 40) < 3.6) return k.trim(p);
        const bag = patch(p.fx, p.d, [[10, 24], [54, 24], [54, 70], [10, 70]], 2);
        if (bag) return k.main(p, bag === 2 ? 0.55 : p.d < 40 ? 0.84 : 1);
      }
      return p.d >= 34 && p.d < 40 ? k.main(p, 0.62) : null;
    },
  });
  add("pants", "gear", "pocketchain", "Pocket chain", ["#c7ccd4", "#ffffff"], {
    parts: ["rleg"], patterns: false, labels: ["Chain", "Shine"],
    shade(p, k) {
      let e = 0, angle = 0;
      if (p.face === "right") { e = oval((p.fx - 32) / 25, p.d / 52); angle = Math.atan2(p.d, p.fx - 32); }
      else if (p.face === "front") { e = oval(p.fx / 26, p.d / 52); angle = Math.atan2(p.d, p.fx); }
      if (Math.abs(e - 1) >= 0.055) return null;
      return odd(angle * 14) ? k.trim(p) : k.main(p, 0.85);
    },
  });

  RCG.items = items;
  RCG.makeKit = makeKit;
  RCG.SHAPES = Object.keys(SHAPES);
})(globalThis.RCG || (globalThis.RCG = {}));
