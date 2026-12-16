# Upload check list

The page and the command-line tool only make the pictures. They never upload anything, never sign in
and never call Roblox. You do the upload yourself. Roblox may change these rules, so check its pages too.

## 1. Look at the export checks first

Run the checks (the page shows them next to the export buttons; the tool prints them with
`node tools/rcg.mjs check outfit.rcg.json`, and `--strict` makes any warning exit with code 1).

- Fix every error. Read every warning.
- On an R15 body some template rows never show (see `WRAPPING.md`). A warning that names a layer means
  that layer crosses one of those rows, so part of it will be cut.
- Pixels outside the template's squares are ignored by Roblox.
- Clear pixels show the avatar's skin. That is normal for a shirt, but check that it is what you want.

## 2. Test in Studio first (free)

A test in Studio costs nothing and is not moderated.

1. Export `shirt.png` or `pants.png` (585 x 559) or `tshirt.png` (512 x 512).
2. Copy the PNG into Studio's content folder, in a folder of your own (for example a `textures` folder
   inside `content`). `WRAPPING.md` shows the exact way it was done for the tests.
3. In Studio, put a Shirt or Pants object on a character and set its template to
   `rbxasset://textures/<your folder>/<file>.png`.
4. Look at the front, back and both sides, on R6 and on R15.

## 3. What an upload needs

- **ID check.** Uploading needs a verified account: a government ID check, or a linked parent account.
- **Fee.** Each upload costs 80 Robux. The fee is usually not paid back if moderation rejects the item.
- **Moderation.** Roblox looks at every upload and can reject it. Text, logos and brand marks are the
  usual causes. Do not copy another creator's item, and do not use Roblox's own art or brands.
- **Template.** The upload must keep to the template. The page's PNGs already use the right sizes.

## 4. What selling needs

Wearing your own upload is one thing. Selling it needs more:

- 2-step verification on the account;
- a publishing advance that you pay in Robux (the amount is between 10 and 2500 Robux, and it can be
  paid back);
- a Roblox Plus or Premium subscription (the 1000 or 2200 plan).

## Roblox's own pages

This project bundles no Roblox template images. Download them from Roblox:

- Classic clothing (templates, sizes, how to upload): https://create.roblox.com/docs/avatar/classic-clothing
- Marketplace rules and fees: see the Marketplace pages on https://create.roblox.com/docs

The rules above were read from Roblox's creator documents on 2026-12-16. Check the pages for the
current numbers before you pay.
