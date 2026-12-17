// A tiny 5x7 bitmap font for the labels on views.png. No font files: each glyph is seven rows of five bits.
// Letters A-Z (lower case draws as upper case), digits, space and . , ' ( ) : / & + _ ! # - . Anything else draws as a box.
// No DOM, so the page and the command-line tool draw the same pixels.
(function (RCG) {
  "use strict";

  const ROWS = {
    A: "01110 10001 10001 11111 10001 10001 10001",
    B: "11110 10001 10001 11110 10001 10001 11110",
    C: "01110 10001 10000 10000 10000 10001 01110",
    E: "11111 10000 10000 11110 10000 10000 11111",
    F: "11111 10000 10000 11110 10000 10000 10000",
    G: "01110 10001 10000 10111 10001 10001 01111",
    H: "10001 10001 10001 11111 10001 10001 10001",
    I: "01110 00100 00100 00100 00100 00100 01110",
    K: "10001 10010 10100 11000 10100 10010 10001",
    L: "10000 10000 10000 10000 10000 10000 11111",
    N: "10001 11001 10101 10011 10001 10001 10001",
    O: "01110 10001 10001 10001 10001 10001 01110",
    R: "11110 10001 10001 11110 10100 10010 10001",
    T: "11111 00100 00100 00100 00100 00100 00100",
    D: "11110 10001 10001 10001 10001 10001 11110",
    J: "00111 00010 00010 00010 00010 10010 01100",
    M: "10001 11011 10101 10101 10001 10001 10001",
    P: "11110 10001 10001 11110 10000 10000 10000",
    Q: "01110 10001 10001 10001 10101 10010 01101",
    S: "01111 10000 10000 01110 00001 00001 11110",
    U: "10001 10001 10001 10001 10001 10001 01110",
    V: "10001 10001 10001 10001 10001 01010 00100",
    W: "10001 10001 10001 10101 10101 10101 01010",
    X: "10001 10001 01010 00100 01010 10001 10001",
    Y: "10001 10001 01010 00100 00100 00100 00100",
    Z: "11111 00001 00010 00100 01000 10000 11111",
    ".": "00000 00000 00000 00000 00000 01100 01100",
    ",": "00000 00000 00000 00000 01100 00100 01000",
    "'": "00100 00100 01000 00000 00000 00000 00000",
    "(": "00010 00100 01000 01000 01000 00100 00010",
    ")": "01000 00100 00010 00010 00010 00100 01000",
    ":": "00000 01100 01100 00000 01100 01100 00000",
    "/": "00001 00001 00010 00100 01000 10000 10000",
    "&": "01100 10010 10100 01000 10101 10010 01101",
    "+": "00000 00100 00100 11111 00100 00100 00000",
    "_": "00000 00000 00000 00000 00000 00000 11111",
    "!": "00100 00100 00100 00100 00100 00000 00100",
    "#": "01010 01010 11111 01010 11111 01010 01010",
    "-": "00000 00000 00000 01110 00000 00000 00000",
    " ": "00000 00000 00000 00000 00000 00000 00000",
    "0": "01110 10001 10011 10101 11001 10001 01110",
    "1": "00100 01100 00100 00100 00100 00100 01110",
    "2": "01110 10001 00001 00110 01000 10000 11111",
    "3": "11110 00001 00001 01110 00001 00001 11110",
    "4": "00010 00110 01010 10010 11111 00010 00010",
    "5": "11111 10000 11110 00001 00001 10001 01110",
    "6": "01110 10000 11110 10001 10001 10001 01110",
    "7": "11111 00001 00010 00100 01000 01000 01000",
    "8": "01110 10001 10001 01110 10001 10001 01110",
    "9": "01110 10001 10001 01111 00001 00001 01110",
  };
  const BOX = "11111 10001 10001 10001 10001 10001 11111";
  const GLYPHS = new Map();
  for (const [ch, rows] of Object.entries({ ...ROWS, "?": BOX })) GLYPHS.set(ch, rows.split(" ").map(r => [...r].map(c => c === "1")));

  const GLYPH_W = 5, GLYPH_H = 7;

  /** Width in pixels of `text` at `scale` (one pixel of gap between letters). */
  function measure(text, scale) {
    return text.length ? (text.length * (GLYPH_W + 1) - 1) * scale : 0;
  }

  /** Draw upper-case `text` with its top-left at (x, y) into RGBA data. A 1-pixel outline (in the scale's units) keeps it readable on any background; pass outline null for none. */
  function drawText(data, width, height, text, x, y, scale, fill = [20, 22, 28], outline = [255, 255, 255]) {
    const put = (px, py, c) => {
      if (px < 0 || py < 0 || px >= width || py >= height) return;
      const o = (py * width + px) * 4;
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
    };
    const on = new Set();
    [...text.toUpperCase()].forEach((ch, n) => {
      const g = GLYPHS.get(ch) || GLYPHS.get("?");
      for (let r = 0; r < GLYPH_H; r++) for (let c = 0; c < GLYPH_W; c++) if (g[r][c]) on.add(`${n * (GLYPH_W + 1) + c},${r}`);
    });
    // Outline first (the 8 neighbours of every lit font pixel), then the letters on top.
    if (outline) for (const key of on) {
      const [c, r] = key.split(",").map(Number);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (on.has(`${c + dx},${r + dy}`)) continue;
        for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) put(x + (c + dx) * scale + i, y + (r + dy) * scale + j, outline);
      }
    }
    for (const key of on) {
      const [c, r] = key.split(",").map(Number);
      for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) put(x + c * scale + i, y + r * scale + j, fill);
    }
  }

  RCG.font = { GLYPH_W, GLYPH_H, measure, drawText };
})(globalThis.RCG || (globalThis.RCG = {}));
