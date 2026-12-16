// Run from the project folder: node --test tests/syntax.test.mjs
// The page loads every js/ file as a classic script, and some (the editor) are never imported by the other tests.
// A file that does not parse stops the whole page, so each one is parsed here.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { Script } from "node:vm";

test("every page script parses", () => {
  const dir = new URL("../js/", import.meta.url), files = readdirSync(dir).filter(f => f.endsWith(".js"));
  assert.ok(files.length > 10);
  for (const f of files) assert.doesNotThrow(() => new Script(readFileSync(new URL(f, dir), "utf8"), { filename: f }), f);
});
