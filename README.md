# Roblox Clothing Generator

Pick garments, colour them, see them on a block character, and download the PNGs for Roblox classic clothing.

**Run it:** download the source (green **Code** button, then **Download ZIP**, and unzip it) or clone the repository, then open `index.html`. There is nothing to install.

## What it does

- **Built-in garments** for shirts (tees, shirts, sweaters, hoodie, jackets, graphics, accessories) and pants (bottoms, shoes, socks, accessories). All are drawn by code, so every one takes any colour, and most take a pattern (stripes, plaid, camo and more).
- **Your own images.** A 585×559 PNG becomes a full layer. Any other image is placed on the torso as a logo. Images are not uploaded anywhere and are gone on reload.
- **Preview** on a block character you can turn, or on the flat template with face outlines.
- **Downloads:** shirt PNG, pants PNG, a 512×512 T-shirt image (front graphics and logos), and a .zip of separate layers.
- **Random outfit**, and the last outfit is remembered in the browser.

## Limits

- Classic clothing only. It does not make 3D (layered) clothing, which needs meshes.
- The preview is the six-part block body (R6). Other body types wrap the same template differently, so check in Roblox Studio before you upload.
- Nothing here has been uploaded to Roblox yet.

## How it is put together

| File | What it holds |
| --- | --- |
| `js/template.js` | The template's face rectangles, the body boxes, and `paint` (body point → template pixel). |
| `js/fabric.js` | Colour, patterns, shading and small shape tests. |
| `js/items.js` | Every built-in garment. |
| `js/outfit.js` | What is worn, drawing order, saving and random outfits. |
| `js/preview.js` | The block character. |
| `js/zip.js` | The layers .zip. |
| `js/main.js` | The page. |

A garment is a function that colours one point on the body, so stripes and hems carry across the template's separate faces. To add one, copy an entry in `js/items.js`:

```js
add("shirt", "base", "stripetee", "Banded tee", ["#f1f1ee", "#2d4a6b"], {
  shade(p, k) {
    if (p.part !== "torso") return p.d < 54 ? k.main(p) : null;   // short sleeves
    return p.d > 50 && p.d < 70 ? k.trim(p) : k.main(p);           // chest band
  },
});
```

`p.d` is the distance down from the top of the body part (0 to 128), `p.X` runs left to right across the body, and `p.face` is the side being painted.

## Command line

`tools/rcg.mjs` makes the same pixels as the page, with no browser (Node 24, nothing to install).

```
node tools/rcg.mjs list                          # garments, their settings and layer kinds, as JSON
node tools/rcg.mjs check  examples/street-hoodie.rcg.json
node tools/rcg.mjs render examples/street-hoodie.rcg.json --out out --sheets --views --turntable
```

- `--sheets`: `shirt.png` and `pants.png` (585x559) and `tshirt.png` (512x512).
- `--views`: `views.png`, eight labelled views (front, right, back, left, and four 3/4 views) on a 4x2 grid.
- `--turntable`: `spin.webp`, a looping lossless animation (36 frames, 512x512, 12 fps).
- Options: `--rig r6|r15` (default r15), `--frames N`, `--size S`, `--pitch DEG`, `--bg "#rrggbb"|transparent`.
- Exit codes: 0 done, 1 the outfit is not valid (stderr names the layer and field), 2 internal error or wrong usage.
- Text, number and emblem garments need a canvas, so they are skipped here and a warning names them.

Outfit files are `.rcg.json` (the page's Save). `examples/` holds three to start from.

## Agent skill

`skill/SKILL.md` teaches an AI agent (Claude, Codex) to make an outfit from a plain request with the command-line tool: write an outfit file, check it, render `views.png`, look at it, fix it, and hand back the files and `spin.webp`. `skill/briefs/` has three example briefs and the outfit made for each. The tool never uploads; that stays the owner's job (`docs/UPLOAD.md`).

## Tests

```
node --test tests/*.test.mjs
```

## Licence

[MIT](LICENSE): use, change and share the code, keeping the copyright notice.

## Credit

The idea (pick layers, preview, download) follows the [CDF Uniform Generator](https://github.com/Smithingson/CDFClothingGenerator). None of its code or artwork is used here.

This is a fan-made tool. It is not affiliated with or endorsed by Roblox Corporation.
