import assert from "node:assert/strict";
import test from "node:test";
import { barInset } from "../src/components/pageMotion.ts";

test("uncovers a page from where the bar is", () => {
  assert.equal(barInset({ width: 700, height: 150 }), "inset(0px calc(50% - 350px) calc(100% - 150px) calc(50% - 350px) round 14px)");
});

test("follows the bar when the window had to move", () => {
  assert.equal(barInset({ width: 700, height: 150 }, { dx: 20, dy: 60 }), "inset(60px calc(50% - 370px) calc(100% - 210px) calc(50% - 330px) round 14px)");
});
