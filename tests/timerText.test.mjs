import assert from "node:assert/strict";
import test from "node:test";
import { clock, duration, timeOfDay } from "../src/components/timerText.ts";

test("formats a local time of day", () => {
  assert.equal(timeOfDay(new Date(2026, 11, 4, 9, 5).getTime()), "09:05");
});

test("formats elapsed time", () => {
  assert.equal(clock(4_747_000), "1:19:07");
  assert.equal(clock(-5), "0:00:00");
  assert.equal(duration(59_000), "0m");
  assert.equal(duration(4_747_000), "1h 19m");
});
