// The 8-view picture (views.png): the views from raster.views() on a 4x2 grid, each with its name in the corner.
// No DOM, so the page and the command-line tool make the same pixels.
(function (RCG) {
  "use strict";

  const LABEL_FILL = [20, 22, 28];

  /** frames: [{ name, frame: { data } }] (eight, size x size RGBA each). Returns { data, width, height } (4*size x 2*size). */
  function sheet(frames, size) {
    const cols = 4, rows = 2, W = cols * size, H = rows * size;
    const data = new Uint8ClampedArray(W * H * 4);
    frames.forEach(({ name, frame }, i) => {
      const cx = (i % cols) * size, cy = Math.floor(i / cols) * size;
      for (let y = 0; y < size; y++) data.set(frame.data.subarray(y * size * 4, (y + 1) * size * 4), ((cy + y) * W + cx) * 4);
      const scale = Math.max(2, Math.round(size / 128)), pad = scale * 3;
      RCG.font.drawText(data, W, H, name, cx + pad, cy + size - pad - 7 * scale, scale, LABEL_FILL);
    });
    // Thin cell borders so the grid reads when the background is clear.
    const line = [150, 155, 165, 255];
    for (let i = 1; i < cols; i++) for (let y = 0; y < H; y++) data.set(line, (y * W + i * size) * 4);
    for (let j = 1; j < rows; j++) for (let x = 0; x < W; x++) data.set(line, (j * size * W + x) * 4);
    return { data, width: W, height: H };
  }

  RCG.views = { sheet };
})(globalThis.RCG || (globalThis.RCG = {}));
