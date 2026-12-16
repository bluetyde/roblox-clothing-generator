// Asset pack picker: which sheet a file name points at. Names are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
globalThis.RCG = globalThis.RCG || {};
require("../js/codes.js");
require("../js/zip.js");
require("../js/pdn.js");
require("../js/packs.js");
const { sheetFromName, signKey } = globalThis.RCG.packs;

test("sheet from name: end markers, and a mid-name sign only with an opposite-sign twin in the folder", () => {
  const folder = ["Field Coat +(Worn)", "Field Coat - (Worn)", "Vest - Edited 2", "Scarf + Hat", "Boots"];
  const twins = new Set(folder.map(signKey));
  assert.equal(sheetFromName("Parka +.png"), "shirt");
  assert.equal(sheetFromName("Parka [-].png"), "pants");
  assert.equal(sheetFromName("Field Coat - (Worn).png", twins), "pants");   // twin "Field Coat +(Worn)" exists
  assert.equal(sheetFromName("Field Coat +(Worn).png", twins), "shirt");
  assert.equal(sheetFromName("Field Coat - (Worn).png"), null);             // no folder given: no guess
  assert.equal(sheetFromName("Vest - Edited 2.png", twins), null);          // a separator dash, no twin
  assert.equal(sheetFromName("Scarf + Hat.png", twins), null);              // "+" meaning "and"
  assert.equal(sheetFromName("T-Shirt.png", twins), null);                  // a dash inside a word
  assert.equal(sheetFromName("Vest v2.0 +"), "shirt");                      // a title with no file type: ".0 +" is not one
});
