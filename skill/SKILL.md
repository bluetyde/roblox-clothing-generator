---
name: roblox-clothing-creator
description: Make a Roblox classic outfit (shirt, pants, T-shirt PNGs) from a plain request, such as "a green hoodie with a NORTH logo" or "striped athletic pants", using the headless tool tools/rcg.mjs in the roblox-clothing-generator repo. Use it when the owner asks for a Roblox clothing design, a shirt or pants template, or a look on an R6 or R15 block character. You write an outfit file (.rcg.json), check it, render pictures of it, look at them, fix it, and hand back the files. It never uploads anything.
---

# Roblox Clothing Creator: agent skill

You make classic Roblox clothing with a command-line tool. You write one JSON outfit file, render it to
pictures, look at the pictures, and change the file until it matches the request.

Run every command from the repo folder (`roblox-clothing-generator`). It needs Node 24 and nothing else.

## The loop

1. Read the request. Pick garments, colours, and the logo or detail layers it needs.
2. Write the outfit file, for example `out/mine.rcg.json`.
3. Check it:
   `node tools/rcg.mjs check out/mine.rcg.json`
   - Exit 0: valid. Warnings and notes print on stderr. Read them.
   - Exit 1: not valid. stderr names the layer and the field. Fix it and run again.
   - Exit 2: wrong usage (bad flag, missing file argument).
   - Add `--strict` and any warning also gives exit 1. Use it for the last check.
4. Render the pictures:
   `node tools/rcg.mjs render out/mine.rcg.json --out out/mine --views --sheets`
   - Exit 0: done. It prints the files it wrote. Exit 1: invalid outfit. Exit 2: internal error or wrong usage.
   - `views.png` is 8 labelled views: front, right, back, left, and four 3/4 views. Use `--size 512` for a bigger one.
5. Read `out/mine/views.png` with your image Read tool and look at it. Compare it to the request. Look at every
   view, not only the front. Open `shirt.png` and `pants.png` too if a detail looks wrong.
6. Change the outfit file. Go to step 3. Repeat until it matches.
7. When it is right, make the spin: `node tools/rcg.mjs render out/mine.rcg.json --out out/mine --turntable`
   (36 frames, 512x512, `spin.webp`). It is a looping WebP. You do not need to view it. The owner opens it.

Options: `--rig r6|r15` (default r15), `--pitch DEG`, `--frames N`, `--bg "#rrggbb"|transparent`.
With none of `--sheets --views --turntable`, it makes sheets and views.

## The outfit format

Run `node tools/rcg.mjs list` for every field: all garments and their settings, the detail catalog, patterns,
fonts, blend modes and anchors. It prints JSON. Do not guess names; look them up there.

An outfit is a list of layers per sheet, bottom to top. Ids must be unique across the whole file.

```json
{
 "format": "roblox-clothing-creator",
 "version": 1,
 "rig": "r15",
 "skin": "#c8a07a",
 "shading": true,
 "sheets": {
  "shirt": [
   { "id": "L1", "kind": "garment", "item": "tee", "params": { "color": "#2d4a6b", "color2": "#f2f2f2" } },
   { "id": "L2", "kind": "text", "text": "TEAM", "font": "bold", "size": 14, "color": "#ffffff",
     "anchor": "torso.front", "x": 0.5, "y": 0.45 }
  ],
  "pants": [
   { "id": "L3", "kind": "garment", "item": "jeans", "params": { "color": "#3b5b8c" } }
  ],
  "tshirt": []
 },
 "images": {}
}
```

- `rig` is the rig the file is meant for. `--rig` on render overrides it for the pictures.
- Garments go on the sheet they belong to (`shirt` or `pants`). Leave `tshirt` empty. `tshirt.png` is made from
  the shirt sheet's logos, text and paint.
- Garment `params`: `color`, `color2`, `pattern` (if the item has patterns), and item options. Missing ones use defaults.
- Any layer may also have `hidden`, `opacity` (0 to 1), `blend` (`normal`, `multiply`, `screen`, `overlay`) and `name`.
- Layers draw in list order. Put details and shading after the garments they sit on.
- Keep the file small and plain. Add a layer only when the request needs it.

## Layer kinds

One line each. `anchor` is `sheet` or a face such as `torso.front`, `rarm.right`, `rleg.back`. A `part.wrap`
anchor (for example `torso.wrap`) is one strip that goes all the way around the part, so a logo or stripe runs
from the front onto the side with no seam. `x` and `y` are 0 to 1 inside the anchor's area. `sym: true` also draws
the layer on the other side of the body (left arm for right arm, left side face for right side face). It uses the
body's symmetry, not a flip of the sheet.

- **garment**: a built-in item drawn by code. Shirt items: tee, hoodie, buttonup, blazer, and more. Pants items: jeans, joggers, slacks, sneakers, and more.
  `{ "id": "L1", "kind": "garment", "item": "hoodie", "params": { "color": "#1f4d36", "color2": "#e8e8e8" } }`
- **image**: your own picture. Put a PNG as a data URL in the top-level `images`, then name it `img:<name>`.
  `scale` 1 fits the picture's longer side to the anchor's width. `rot` is degrees. `mirror` flips it.
  `{ "id": "L2", "kind": "image", "src": "img:logo", "anchor": "torso.front", "x": 0.5, "y": 0.3, "scale": 0.4, "rot": 0 }`
  and `"images": { "logo": "data:image/png;base64,..." }`
  An image layer may also have `"codes": "<sheetId>"`, naming a colour code sheet in the outfit's top-level
  `codeSheets` (`{ name, tolerance, others, codes: [{ color, to, opacity }] }`; `list` describes it). Each code
  colour of the picture becomes black, white, another colour, clear or unchanged. The owner gives the values.
  `node tools/rcg.mjs codes picture.png` prints a starter sheet.
  An image layer on the whole sheet (anchor "sheet" or none) with a 585x559 picture may have `"base": "#rrggbb"`:
  inside the template faces it puts that colour under the picture; pixels a code hid stay clear. Ignored otherwise.
  With a base, `"texture": "img:<key>"` (a project picture, tiled from the sheet's top-left at its own size),
  `"textureBlend"` (`multiply` default, `overlay`, `normal`) and `"textureOpacity"` (0 to 1, default 1) lay a fabric
  texture over the base colour, under the picture. Example: `"base": "#2d4a6b", "texture": "img:denim", "textureBlend": "multiply", "textureOpacity": 0.6`
  Part tools, same conditions as `base` (whole sheet, 585x559 picture; else ignored, and `check` says so), run first,
  before codes and base, in this order. `"limbs": [{ "from": "larm", "to": "rarm", "mode": "copy" }]` mirrors one arm
  (or leg) onto the other: outer side onto outer side, every face flipped left to right; `copy` keeps the source,
  `move` clears it, `swap` exchanges the two. Clear holes in the source show what is on the target. `"shift": { "larm": -12 }`
  moves a part's four side faces together by that many rows (negative is up); top and bottom stay; vacated rows are
  clear. `"trim": [{ "part": "larm", "from": 0.7, "to": 1, "faces": ["front"] }]` clears that band of the side faces
  (fractions of the height, 0 at the top; `faces` optional, default all four sides). `check` warns when these put art
  into rows that are hidden on R15.
  An image layer may have `"keyFills": [{ "color": "#rrggbb", "fill": "#rrggbb", "tolerance": 0-255, "shade": true,
  "texture": "img:<key>", "textureBlend", "textureOpacity" }]`: each flat key colour of the picture (a pixel within
  tolerance, default the code sheet's or 0) becomes its own fill colour, keeps its alpha, and may have its own
  fabric texture. `shade` scales the fill by the pixel's lightness against the key colour. Runs before the code sheet
  and wins over it. Example: `{ "color": "#ff00ff", "fill": "#6b5b3e", "shade": true, "texture": "img:canvas" }`
  An image layer may have `"recolour": [{ "mode": "shift" | "tint", "select": { "color", "hue", "minSat" }, "hue", "saturation",
  "lightness", "to", "keepDark", "keepGrey" }]` (up to 8 steps, in order) to recolour a finished picture and keep its
  shading and outlines. `shift`: hue by degrees (-180..180), saturation and lightness by a fraction (-1..1). `tint`: the
  pixels take the hue and saturation of `to` and the median lightness lands on `to`'s lightness. `select` limits a step to
  one hue range (`hue` degrees, default 30; `minSat`, default 0.15), for example the cloth but not a metal zip. `keepDark`
  `select: { "color", "chroma": 1-100 }` instead picks by closeness in colour with lightness ignored (CIELAB a*b*),
  which tells a greyish cloth from a rich leather strap of the same hue; the page uses it by default.
  (default 0.12) and `keepGrey` (default 0 shift, 0.06 tint) protect outlines and greys. Alpha and code colours are never
  changed. Example: `"recolour": [{ "mode": "tint", "to": "#5b6236", "select": { "color": "#4f6585", "hue": 40 } }]`.
  `check` warns when a `select` matches no pixel.
  Any image, text or paint layer may have `"clip": true`: it then shows only over the cloth composed below it (its
  alpha times theirs), so a wear, dirt or pattern overlay stays off bare skin. Put the clipped layer above the garment.
- **fill**: a colour or pattern on regions (a part such as `torso`, or a face such as `rarm.front`). `band` is
  `[top, bottom]` as fractions of the part height. `color2` is the second colour of a pattern. Pattern sizes are
  fixed: `Stripes` are 12-pixel horizontal bands, `Vertical stripes` 16-pixel columns, `Pinstripe` a 1-pixel line
  every 16. For other widths or spacing, draw the stripes as `paint` lines.
  `{ "id": "L3", "kind": "fill", "regions": ["torso"], "color": "#c0392b", "color2": "#ffffff", "pattern": "Stripes", "band": [0.3, 0.5], "sym": true }`
- **text**: words in a bundled pixel font (`pixel`, `bold`, `wide`), 1 to 40 characters. `size` is the letter height
  in template pixels (4 to 128). Optional `outline`, `outlineColor`, `shadow`, `shadowColor` (0 to 8 px).
  `{ "id": "L4", "kind": "text", "text": "NORTH", "font": "bold", "size": 16, "color": "#ffffff", "outline": 1, "outlineColor": "#000000", "anchor": "torso.front", "x": 0.5, "y": 0.46 }`
- **paint**: strokes on the around-the-part strip. Each stroke has `tool` (`line`, `brush`, `fill`, `eraser`),
  `part`, `color`, `size` and `pts` as `[s, d]`: `s` is the distance around the part, `d` is the row 0 to 128 down it.
  Strips: torso is 384 wide (front 0-128, left 128-192, back 192-320, right 320-384). Arms and legs are 256 wide
  (front 0-64, left 64-128, back 128-192, right 192-256). A `line` takes 2 points. With `sym: true` each stroke gets a mirrored copy.
  `{ "id": "L5", "kind": "paint", "sym": true, "strokes": [ { "tool": "line", "part": "rleg", "color": "#ffffff", "size": 7, "pts": [[224, 0], [224, 108]] } ] }`
  That stroke is on the right face of the right leg, the outside of the leg; `sym` puts the copy on the left
  face of the left leg, which is its outside. One torso stroke list can hold front and back strokes together.
- **detail**: a parametric collar, cuffs, seams, pockets, zip or buttons. Name it in `detail`. Settings go in `params`.
  Details only draw on cloth unless `onSkin` is true.
  `{ "id": "L6", "kind": "detail", "detail": "buttons", "params": { "color": "#c9a227", "count": 3, "start": 0.3 } }`
- **shade**: code-drawn folds and edge darkening over what is under it. Put it last on the sheet.
  `{ "id": "L7", "kind": "shade", "params": { "strength": 0.5 } }`

## Layered files

`node tools/rcg.mjs import file.pdn --sheet shirt|pants [--into outfit.rcg.json] --out new.rcg.json` adds every
layer of a layered Paint.NET file (585x559) to an outfit as picture layers, with the file's names, opacity, blend
and visible flags. Most layers come in hidden. Set `hidden` to false on the ones the request needs.

## Asset packs (.zip)

`node tools/rcg.mjs pack list pack.zip [--filter text]` lists the files of a zip (size, packed size, method, CRC-32,
name; only the file list is read, so a big zip is fast). `node tools/rcg.mjs pack extract pack.zip "<name>" --out file`
writes one entry, CRC-checked, up to 64 MiB. Use the exact name from `list`. Zip64, encrypted and unusual methods are
refused. Then `import` (a .pdn) or an `images` entry (a PNG) takes the file. Do not copy a pack's art into a repo.

## What R15 hides

R15 bodies show only part of each template face. These rows (0 to 127 down a face) never show. Keep logos,
text and stripe ends off them:

- Torso: rows 94-96.
- Arms: rows 63-64 and 110-112. Rows 112-128 are the hand. A sleeve that should reach the hand must paint them.
- Legs: rows 0-19 (the lower torso covers them), 61-64 and 108-112. Rows 112-128 are the foot.

R6 shows all rows. If the owner wants both rigs, design for R15. On an `r15` outfit (or with `check --rig r15`),
`check` prints a warning when the drawn pixels of a text layer, or of an image layer on a face or strip, fall on
these rows, and names the layer. An image layer on the whole sheet (a garment picture, an imported layer) gets a
note instead, since cloth running through those rows is normal. `check --strict` exits 1 on any warning.
`check` also prints notes (never warnings) when stacked pieces do not mesh. A "not shaded the same way" or "not the
same thickness" note means pieces on one sheet are drawn in different styles (flat steps against soft gradients or
grain, 1 px against thick outlines): pick pieces from one style, or say so in the hand-back. A "stops where two faces
meet" note means a line or colour edge ends at a seam of the body (for example a stripe on the torso front that does
not reach the side); it names the part, the faces and the rows. These are hints, so look at the render before acting.

## Limits

- Garments drawn with a canvas (the `text`, `number` and `emblem` items) are skipped in Node. A warning names them.
  Use a `text` layer or an `image` layer instead.
- jpeg and webp pictures in `images` are skipped in Node. Use PNG.
- The garment list is short. When a request names something not in it, use the closest item recoloured and
  say so in the hand-back. For example, cleats are `sneakers` with both colours black.
- The tool never uploads and never calls Roblox. Uploading is the owner's job. Point to `docs/UPLOAD.md`
  and `docs/WRAPPING.md`.
- Classic clothing only. No layered (3D) clothing. Clear pixels show skin. Check that is what you want.
- Do not claim it looks right in Roblox. The preview follows measurements in `docs/WRAPPING.md`, and the owner should test in Studio.

## What to hand back

Give the owner these files, with full paths:

- the outfit file (`.rcg.json`);
- `views.png`;
- `shirt.png` and `pants.png` (and `tshirt.png` if you used logos, text or paint on the shirt);
- `spin.webp`;
- the `check` output (copy the warnings and notes), and one line on each warning you chose to ignore.

Add one short line saying it was not uploaded, and that the owner should test it in Studio first (`docs/UPLOAD.md`).

## Examples

`skill/briefs/` has three briefs and the outfit made for each: `brief-1.md` with `brief-1.rcg.json`, and so on.
`examples/` has three more outfit files. Copy one and change it.
