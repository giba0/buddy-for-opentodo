import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("every page of What's new ships its clip and its still", () => {
  const clips = [...read("src/components/WhatsNew.tsx").matchAll(/clip: "([a-z-]+)"/g)].map((found) => found[1]);
  assert.ok(clips.length > 0);
  for (const clip of clips) {
    for (const extension of ["gif", "jpg"]) {
      const file = new URL(`public/whats-new/${clip}.${extension}`, root);
      assert.ok(existsSync(file) && statSync(file).size > 0, `${clip}.${extension} is missing`);
    }
  }
});
