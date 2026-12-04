import assert from "node:assert/strict";
import test from "node:test";
import { clock, duration } from "../src/components/timerText.ts";

test("formats elapsed time", () => {
  assert.equal(clock(4_747_000), "1:19:07");
  assert.equal(clock(-5), "0:00:00");
  assert.equal(duration(59_000), "0m");
  assert.equal(duration(4_747_000), "1h 19m");
});
