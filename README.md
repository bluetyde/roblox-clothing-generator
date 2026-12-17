# Roblox Clothing Generator

Pick garments, colour them, see them on a block character, and download the PNGs for Roblox classic clothing.

**Run it:** download the source (green **Code** button, then **Download ZIP**, and unzip it) or clone the repository, then open `index.html`. There is nothing to install.

## What it does

- **Built-in garments** for shirts (tees, shirts, sweaters, hoodie, jackets, graphics, accessories) and pants (bottoms, shoes, socks, accessories). All are drawn by code, so every one takes any colour, and most take a pattern (stripes, plaid, camo and more).
- **Your own images.** A 585×559 PNG becomes a full layer. Any other image is placed on the torso as a logo. Images are not uploaded anywhere and are gone on reload.
- **Preview** on a block character you can turn, or on the flat template with face outlines.
- **Downloads:** shirt PNG, pants PNG, a 512×512 T-shirt image (front graphics and logos), a spinning turntable (WebP), one 1024x512 PNG of eight views (front, sides, back and four 3/4 views from above, the same picture as `rcg.mjs render --views`), and a .zip of separate layers.
- **Random outfit**, and the last outfit is remembered in the browser.

## Limits

- Classic clothing only. It does not make 3D (layered) clothing, which needs meshes.
- The preview shows the six-part block body (R6) or the default blocky R15 body, measured in Roblox Studio (`docs/WRAPPING.md`). The R15 body has Roblox's bevelled edges, sloped ends and the grooves at the waist, wrists and ankles, and the R15 head is Roblox's default head size. Other body types wrap the same template differently, so check in Roblox Studio before you upload.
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
| `js/views.js` | The eight-view picture (`views.png`), made the same way by the page and the command-line tool. |
| `js/font.js` | The small pixel font for the view labels and the credits (A-Z, digits, common punctuation). |
| `js/background.js` | Our own background outside the template's squares, and the credit text on it. |
| `js/codes.js` | Colour code sheets: replace a picture's code colours with overlays. |
| `js/recolour.js` | Recolour a finished picture (hue shift or tint) and keep its shading and outlines. |
| `js/stylecheck.js` | Export-check notes: pieces drawn in different styles, and lines that stop at a seam of the body. |
| `js/pdn.js` | Reads layered Paint.NET files and turns their layers into picture layers. |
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

## Importing layered files and colour-coded assets

**Layered Paint.NET files (.pdn).** In the page, open the Layers section and press **Import layered file (.pdn)**. Each layer that has pixels becomes a picture layer on the current sheet, placed so its pixels land on the same pixels of the template (the file must be 585x559). The import is one undo step and keeps each layer's name, opacity, blend mode (normal, multiply, screen and overlay; any other becomes normal, with a note) and visible flag. Layers that were hidden in the file are hidden here: switch them on in Layers. Only files saved by Paint.NET 4 or 5 work. A file in the old whole-file gzip format must be saved again in a newer Paint.NET. A big file makes a big project, so the browser may be unable to keep it between visits: use Save project.

```
node tools/rcg.mjs import layers.pdn --sheet shirt --out outfit.rcg.json                         # a new outfit
node tools/rcg.mjs import bottoms.pdn --sheet pants --into outfit.rcg.json --out outfit.rcg.json   # add to one
```

Exit 0 and a layer count on success; exit 1 for a file it cannot read, with the reason on stderr.

**Colour codes.** Some shared assets are "colour coded": each overlay (stitching, a highlight, shading) is painted in one flat code colour, and a sheet from the asset's maker says what each colour stands for. Instead of replacing each colour by hand, give the picture layer a code sheet. In the page, select the picture layer, set **Colour codes** to **New sheet from this picture**, and for each colour choose what it becomes: black or white at a set opacity, another colour, hidden (clear) or kept. The sheet has a tolerance (0 to 32, how far a colour may be from a code colour on each of red, green and blue) and says what happens to colours that no code matches. The sheet is part of the project (`codeSheets`) and can be exported and imported as a small `.json` file. Fill in the values from the maker's sheet: this tool does not know any of them. The export checks list colours that no code matches, and warn when such a colour fills a whole face: makers often fill what a garment does not cover with one colour, and one maker's older and newer pieces can use different colours for it. A sheet that misses it draws that fill as a flat colour over the cloth below. A picture layer with no code sheet at all gets the same warning when a key-like colour (one channel near 0 and one near 255, such as cyan, lime, purple or hot pink) fills a whole face; plain solid colours are not flagged, and colours the layer key-fills are skipped.

**Base colour.** A coded asset is often see-through inside the garment, because the user's own colour goes there. A picture layer on the whole sheet, with a 585x559 picture, can have a **Base colour** (`"base": "#rrggbb"`): inside the template's faces, every pixel that a code did not clear gets that colour under it. Pixels that a code made "hide" stay clear, so lower layers show through (for example a coat's opening). Outside the faces nothing changes. On any other picture or anchor the base is ignored, and the checks say so.

**Recolour a finished picture.** An image layer may have `"recolour": [ ... ]`, up to 8 steps applied in order, so a finished piece changes colour and keeps its own shading and outlines. A step is `{ "mode": "shift" | "tint", "select": { "color", "hue", "minSat" }, "hue", "saturation", "lightness", "to", "keepDark", "keepGrey" }`. `shift` moves hue by `hue` degrees (-180 to 180) and saturation and lightness by a fraction (-1 to 1) of the way to 0 or 1. `tint` gives every changed pixel the hue and saturation of `to` and remaps lightness so the picture's median lightness (weighted by alpha) lands on the lightness of `to`; lighter stays lighter and darker stays darker. On a whole-sheet shirt or pants picture only the pixels inside the template faces count toward that median, so a background or picture the maker painted outside the squares does not change how the clothing tints (the outside is still recoloured). `select` (optional) limits the step to pixels within `hue` degrees (default 30) of `color`'s hue and at least `minSat` (default 0.15) saturated, so a jacket changes and its metal zip does not. `select: { "color", "chroma" }` (1 to 100) picks instead by closeness in colour with lightness ignored (CIELAB a*b* distance): every light and dark shade of a greyish khaki cloth is in, a rich brown leather strap of the same hue is out. The page uses this kind by default (the Closeness slider). `keepDark` (default 0.12) leaves pixels darker than that lightness alone, so outlines stay; `keepGrey` (default 0 for shift, 0.06 for tint) leaves pixels less saturated than that alone, so metal, white stitching and black stay. Alpha never changes, and a pixel that matches a code colour of the layer's code sheet is left alone. Recolour runs before the code sheet and the base colour. In the page, use the Recolour rows in the layer inspector (Pick from template reads the select colour from the picture under a click on the flat template). `check` warns when a `select` matches no pixel.

**Fabric texture under the base colour.** A layer that has a base colour can also have a `"texture": "img:<key>"` (any picture in the project), `"textureBlend"` (`multiply` by default, `overlay` or `normal`) and `"textureOpacity"` (0 to 1, default 1). The texture tiles from the sheet's top-left at its own size, so a 585x559 texture lines up 1:1 with the template. It is blended over the base colour first (and mixed back by its opacity and its own alpha), then the picture and its code overlays go on top, as before. Without a base colour the texture is ignored, and the checks say so. In the page, use the Texture rows under "Fill the inside"; the Texture... button adds a picture file as the texture.

**Part tools.** A picture drawn on the whole 585x559 sheet (the same condition as `base`) can be moved around by body part without editing the file; elsewhere these fields are ignored and the checks say so. `"limbs": [{ "from": "larm", "to": "rarm", "mode": "copy" }]` mirrors one arm onto the other (or one leg onto the other): the outer side lands on the outer side, the inner on the inner, front and back stay put, and every face is flipped left to right, as a reflection across the middle of the body. `copy` draws the source over the target and keeps it, `move` clears the source, `swap` exchanges the two; clear holes in the source show whatever the target already has. `"shift": { "larm": -12 }` moves the four side faces of a part together by that many rows (negative is up), so a watch or armband slides along the wrist and stays continuous; the top and bottom faces stay, vacated rows are clear and rows pushed past the face are lost. `"trim": [{ "part": "larm", "from": 0.7, "to": 1, "faces": ["front"] }]` clears a band of the side faces (fractions of the side height, 0 at the top; all four sides by default), for example to shorten a sleeve. They run in that order (limbs, shift, trim) before the colour codes and the base colour, so a coded watch still recolours after it moves. Pixels the part tools cleared (a moved-away limb, a trimmed band, the rows a shift leaves behind) stay clear under a base colour instead of being filled with it; clear pixels they did not touch still get the base. On R15 the checks warn when they put art into rows that are hidden there. In the page, use the Body parts rows of a picture layer: an up/down slider per part, limb rows (mode, from, to) and trim rows (part, from/to sliders, face boxes).

**Key fills.** Many pictures mark areas in flat key colours: one for the body, one for the collar, one for a strap. A picture layer can have `"keyFills": [{ "color": "#rrggbb", "fill": "#rrggbb", "tolerance": 0-255, "shade": true, "texture": "img:<key>", "textureBlend": "multiply", "textureOpacity": 0.6 }]`. A pixel within `tolerance` of `color` (on each of red, green and blue; default is the layer's code sheet tolerance, or 0) becomes `fill` and keeps its own alpha. With `shade`, the fill is scaled by the pixel's lightness against the key colour, so key areas drawn in a few steps keep those steps. The texture is blended over the fill the same way as the base texture. Key fills run before the code sheet and win over it for the pixels they change; they work with or without a code sheet and a base colour. In the page, use the "Key fills" rows of a picture layer: each colour of the picture has an Add fill button. The checks warn when a fill's colour matches no pixel or its texture is missing.

**Only on the cloth below.** An image, text or paint layer with `"clip": true` shows only where the layers under it have drawn cloth: its alpha is multiplied by theirs. Use it for wear, dirt, stain and pattern overlays drawn on the whole sheet, so they do not land on bare skin. In the page, tick "Only on the cloth below" in the layer's settings.

**Linked halves.** A long garment (a duster, a coat) is often two pictures: a shirt half and a pants half. Give both picture layers the same `"link": "<text>"` (1 to 40 characters: letters, digits, space, `_`, `.`, `-`; picture layers only) and they act as one garment. Linked layers share `base`, `texture`, `textureBlend`, `textureOpacity`, `recolour`, `opacity`, `blend` and `hidden`; codes, key fills, part tools and placement stay with each picture. In the page, pick "Same garment as" in the layer settings (one history step; the layer you are editing wins), and an edit to a shared setting then updates both halves; a linked layer shows "[linked]" in the list. In a file you set the same values yourself. The checks warn with `link-differs` when linked layers differ in a shared setting, and with `link-colour` when the finished sheets show the two halves in colours more than 24 apart (median RGB of the pixels each half paints solidly, wear and dirt overlays included; skipped if a half shows fewer than 200 such pixels). A link used by one layer gives the note `link-alone`.

`node tools/rcg.mjs codes picture.png` prints a starter sheet for a picture. See `node tools/rcg.mjs list` for the format.

**Does the picture work on its own?** Three checks look at one whole-sheet picture layer after its colour codes (`js/piece.js` measures, the limits are at the top of that file). *Base missing* (warning): the code sheet hides a large area (the maker's "not covered" key colour) and the picture also has real clear areas inside the template, but the layer has no base colour. Whatever is below shows through those areas, and the maker most likely left them for the wearer's colour, so set a Base colour. *Layer empty* (warning): the codes hide so much that the layer shows almost nothing; check the code sheet matches the picture. *Repeating pattern* (note, never changes `--strict`): a picture without codes made of thin, regular marks over most of the garment reads as a printed camo; uneven, cloudy dirt does not. A layer with key fills is not measured for the first two, because key fills change which pixels the codes hide. *Maker key* (warning): the picture has a row of four or more small solid squares of different colours inside the template squares, most likely the maker's own colour key drawn on the sheet. It would show on the body as a row of blocks, so trim it with the part tools or use another picture. More than four such rows on the sheet is read as pixel art, not a key, and is not flagged. *Bright colour not in the code sheet* (warning): a bright key-like colour that no code matches, or one within 8 of a key-like code (for example `#bbff00` next to the code `#b6ff00`), fills at least 40 pixels inside the template squares. The message names the nearest code and what it does; add the colour to the sheet with the same meaning.

**Do the pieces mesh?** Two notes in the export checks (the page's "Export checks" list, and `check` on the command line) catch stacked pieces that are drawn in different styles. They only ever make notes, never warnings, so `check --strict` is not affected. *Style:* each visible picture or garment layer on a sheet is measured on its own pixels (after its code sheet and base colour). Flat, hard-stepped shading is told apart from smooth gradients or a grainy texture, and, for flat pieces, 1 px outlines are told apart from thick ones. When the layers of one sheet differ clearly, the note names them, for example that 'jacket' uses soft gradients while 'vest' and 'boots' use flat steps. Layers that draw under about 500 pixels, or that are see-through or use a blend mode, are skipped. *Seams:* on every edge where two faces of one body part meet on the 3D body (the torso's front with its sides, around each arm and leg, a side with the top of the torso or an arm; the bottom faces are skipped because a sole or cuff changes colour on purpose), the composed sheet is compared across the edge. A strong line or colour edge that reaches the seam on one face but does not continue on the other is reported with the part, the two faces and the rows (or columns). Rows that R15 hides are left out. The measuring code is `js/stylecheck.js`; the thresholds are at the top of that file.

## Our background and credits

Roblox only uses the template's face rectangles. The rest of the 585x559 shirt and pants picture is ignored when the clothing is worn, but anyone who opens the file sees it, and pictures from other makers often carry their marks there. Two optional outfit fields replace that area with our own background and write who made each picture on it. A file without them renders exactly as before.

```json
"background": { "mode": "own", "color": "#2f3237", "title": "My outfit" },
"credits": { "<image key>": "Maker and source" }
```

- `background.mode`: `"makers"` (the default, nothing changes) or `"own"`. `color` is the background (default `#2f3237`); `title` is optional text, up to 40 characters.
- `credits`: credit text (up to 80 characters) by picture key, the keys of `images` (layers use them as `img:<key>` in `src`, `texture` and key fills' `texture`). A credit for a key that is not in `images` is an error. Both fields are kept by Save project, Open project and the browser's own save, and in the page a change is one undo step.
- With mode `own`, every pixel of the shirt and pants pictures outside the faces becomes the background colour, fully opaque. Face pixels are not changed. The T-shirt image, the views and the turntable show only faces, so they do not change. Text is drawn in the empty areas outside the faces (kept 2 pixels from them): the title, a `CREDITS` line, then one line per credit of the pictures used on that sheet (visible layers, bottom layer first, repeats removed). The text is black or white, whichever contrasts more with the colour. Credits wrap to the width of the area, and when they do not all fit the last line reads `+N MORE`. A picture with no credit is not listed.
- `background.image` (`"img:<key>"`, a key of `images`), `pixel` (whole number 1 to 32, default 8) and `focus` (`[x, y]`, each 0 to 1, default `[0.5, 0.5]`) make the background a pixelated picture instead of a plain colour. The picture is scaled to cover the sheet and cut at `focus` along the side that is cropped, then drawn in `pixel` x `pixel` blocks from the top-left corner (the last row and column may be partial). A block is the integer average, in RGB, of the picture pixels that fall in it, with the picture laid over the background colour first. Faces are not changed. Text colour (black or white) follows the picture under each text area, with a 1-pixel outline in the other colour. A credit for the background picture's key is listed first as `BACKGROUND: ...`; without one there is no warning. In the page, use Picture / Remove picture, Block size and Position; the picture is scaled down (never up) to just cover the template.
- File size: a 585x559 PNG from this encoder is at most about 1.31 MB (`RCG.png.worstCaseSize`), far under Roblox's 20 MB upload limit (`RCG.png.ROBLOX_LIMIT`). Download shirt/pants and `rcg.mjs render` report each file's size.
- Checks (only with mode `own`): `credit-missing` (warning) names a layer whose picture has no credit; `credit-overflow` (warning) says not every credit fits on a sheet; `one-piece` (note) says one picture (linked halves count as one) covers 70% or more of all face pixels of the shirt and pants, so the outfit is close to an edit of that maker's asset; read their terms before replacing their mark. `outside-template` is not raised, because the area outside the squares is ours now.
- In the page, open **Outside the squares**: choose "Our background with credits", pick a colour and a title, and type a credit for each picture a layer uses. The flat Template view and Download shirt/pants then show the background.

## Asset packs

**Open asset pack** (next to Import layered file) opens a panel for browsing a collection of pictures without unpacking it. Choose a `.zip`, a folder, or several `.png` / `.pdn` files (or drop them on the panel). A zip is read a slice at a time, so a very large one is fine; only the file list is read at first. Zip64 archives, password-protected entries and entries over 64 MiB are refused with a message. Everything stays in your browser; nothing is sent anywhere.

The panel has a folder filter, a name search and a **Template size only** switch (a picture's size is known once its tile has been shown). Each tile shows a thumbnail (a `.pdn` shows the preview Paint.NET saves in the file), the size, and **Add to shirt** / **Add to pants**. A name ending in `+` or holding `[+]` defaults to the shirt, `-` or `[-]` to the pants; any other name uses the sheet you are on. A 585x559 PNG becomes a picture layer on the whole sheet, placed 1:1 like an imported layer; any other size is added the way Add image does. A `.pdn` goes through the layered import. Each add is one undo step.

For colour-coded packs, **Load sheet** takes a code sheet file (the format of Import sheet). When a picture's colours match that sheet, the picture gets it, and a 585x559 one also gets the **Base colour** from the panel (default `#bfbfbf`). Matching tiles show a "coded" badge. A picture that matches nothing is added plain. The sheet belongs to the open pack: opening another pack drops it, because makers use the same code colours for different things.

```
node tools/rcg.mjs pack list pack.zip --filter jacket        # size, packed size, method, CRC-32, name
node tools/rcg.mjs pack extract pack.zip "folder/Jacket +.png" --out jacket.png
```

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
