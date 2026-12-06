import assert from "node:assert/strict";
import test from "node:test";
import { DRAG_THRESHOLD, dropDay, pulled } from "../src/components/dragModel.ts";

test("a press becomes a drag only after the threshold", () => {
  const at = { x: 10, y: 10 };
  assert.equal(pulled(at, { x: 10, y: 10 }), false);
  assert.equal(pulled(at, { x: 12, y: 12 }), false);
  assert.equal(pulled(at, { x: 10 + DRAG_THRESHOLD, y: 10 }), true);
  assert.equal(pulled(at, { x: 10, y: 10 - DRAG_THRESHOLD }), true);
  assert.equal(pulled(at, { x: 13, y: 13 }), true);
});

test("a drop gives today or a later day and nothing else", () => {
  assert.equal(dropDay("2026-12-06", "2026-12-06"), "2026-12-06");
  assert.equal(dropDay("2026-12-09", "2026-12-06"), "2026-12-09");
  assert.equal(dropDay("2026-12-05", "2026-12-06"), null);
  assert.equal(dropDay(null, "2026-12-06"), null);
  assert.equal(dropDay(undefined, "2026-12-06"), null);
  assert.equal(dropDay("tomorrow", "2026-12-06"), null);
  assert.equal(dropDay("2027-1-1", "2026-12-06"), null);
});

test("the pointer height gives a quarter hour inside the day", async () => {
  const { minuteAt } = await import("../src/components/dragModel.ts");
  assert.equal(minuteAt(0, 41), 0);
  assert.equal(minuteAt(41, 41), 60);
  assert.equal(minuteAt(41 * 9 + 10, 41), 9 * 60);
  assert.equal(minuteAt(41 * 9 + 11, 41), 9 * 60 + 15);
  assert.equal(minuteAt(-20, 41), 0);
  assert.equal(minuteAt(41 * 24 + 500, 41), 24 * 60 - 15);
});

test("the bottom edge gives whole quarter hours, within the day", async () => {
  const { lengthAt } = await import("../src/components/dragModel.ts");
  assert.equal(lengthAt(41, 41, 600), 60);
  assert.equal(lengthAt(41 * 1.5, 41, 600), 90);
  assert.equal(lengthAt(2, 41, 600), 15);
  assert.equal(lengthAt(-30, 41, 600), 15);
  assert.equal(lengthAt(41 * 3 + 5, 41, 600), 180);
  assert.equal(lengthAt(41 * 10, 41, 23 * 60), 60);
});
