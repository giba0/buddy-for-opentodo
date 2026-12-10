import test from "node:test";
import assert from "node:assert/strict";
import { trashAge, trashKindName } from "../src/components/trashModel.ts";

test("says how long ago an item was deleted", () => {
  const now = 1_000_000_000_000;
  assert.equal(trashAge(now - 20_000, now), "just now");
  assert.equal(trashAge(now - 5 * 60_000, now), "5 min ago");
  assert.equal(trashAge(now - 3 * 3_600_000, now), "3 h ago");
  assert.equal(trashAge(now - 30 * 3_600_000, now), "yesterday");
  assert.equal(trashAge(now - 5 * 86_400_000, now), "5 days ago");
  assert.equal(trashAge(now + 5000, now), "just now");
});

test("names the kinds", () => {
  assert.equal(trashKindName("task"), "Task");
  assert.equal(trashKindName("note"), "Note");
});
