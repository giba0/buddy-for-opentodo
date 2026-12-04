import assert from "node:assert/strict";
import { test } from "node:test";
import { retainPreviewChips } from "../src/components/quickAddChips.ts";

const priority = { kind: "priority", text: "P1", start: 5, end: 7 };

test("keeps a recognised chip while the user types another word", () => {
  assert.deepEqual(retainPreviewChips("task p1", "task p1 now", [priority]), [priority]);
});

test("moves a chip when text is inserted before it", () => {
  assert.deepEqual(retainPreviewChips("task p1", "new task p1", [priority]), [{ ...priority, start: 9, end: 11 }]);
});

test("drops a chip when its word changes", () => {
  assert.deepEqual(retainPreviewChips("task p1", "task p2", [priority]), []);
  assert.deepEqual(retainPreviewChips("task p1", "task p12", [priority]), []);
  assert.deepEqual(retainPreviewChips("task p1", "taskp1", [priority]), []);
});

test("keeps a chip without a source range until the next preview", () => {
  const chip = { kind: "due", text: "Today" };
  assert.deepEqual(retainPreviewChips("task today", "task today x", [chip]), [chip]);
  assert.deepEqual(retainPreviewChips("task today", "", [chip]), []);
});
