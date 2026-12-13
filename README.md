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

## Tests

```
node --test tests/unit.test.mjs
```

## Licence

[MIT](LICENSE): use, change and share the code, keeping the copyright notice.

## Credit

The idea (pick layers, preview, download) follows the [CDF Uniform Generator](https://github.com/Smithingson/CDFClothingGenerator). None of its code or artwork is used here.

This is a fan-made tool. It is not affiliated with or endorsed by Roblox Corporation.
