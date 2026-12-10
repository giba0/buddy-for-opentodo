import assert from "node:assert/strict";
import test from "node:test";
import { manualOrder, siblings, slotForStep, slotNear } from "../src/components/reorderModel.ts";

const rows = (...spec) => spec.map((item) => ({ id: item.replace(/^-+/, ""), depth: item.match(/^-*/)[0].length }));
const list = rows("a", "-a1", "-a2", "b", "-b1", "c");

test("tasks are ordered only among their siblings", () => {
  assert.deepEqual(siblings(list, "b"), ["a", "b", "c"]);
  assert.deepEqual(siblings(list, "a2"), ["a1", "a2"]);
  assert.deepEqual(siblings(list, "b1"), ["b1"]);
});

test("a keyboard move goes one place, or to the top or bottom", () => {
  assert.deepEqual(slotForStep(list, "b", "up"), { previous: null, next: "a" });
  assert.deepEqual(slotForStep(list, "b", "down"), { previous: "c", next: null });
  assert.deepEqual(slotForStep(list, "a1", "down"), { previous: "a2", next: null });
  assert.deepEqual(slotForStep(list, "c", "top"), { previous: null, next: "a" });
  assert.deepEqual(slotForStep(list, "a", "bottom"), { previous: "c", next: null });
});

test("a move that changes nothing is no move", () => {
  assert.equal(slotForStep(list, "a", "top"), null);
  assert.equal(slotForStep(list, "c", "down"), null);
  assert.equal(slotForStep(list, "b1", "up"), null);
});

test("a drop lands before or after another task of the list", () => {
  assert.deepEqual(slotNear(list, "c", "b", false), { previous: "a", next: "b" });
  assert.deepEqual(slotNear(list, "a", "b", true), { previous: "b", next: "c" });
  assert.deepEqual(slotNear(list, "a", "c", true), { previous: "c", next: null });
});

test("a drop that moves nothing, or lands among other siblings, is refused", () => {
  assert.equal(slotNear(list, "a", "b", false), null);
  assert.equal(slotNear(list, "b", "b", true), null);
  assert.equal(slotNear(list, "a1", "b1", false), null);
});

test("the manual order follows position, then title, and puts the unplaced last", () => {
  const tasks = [{ title: "b", position: 2 }, { title: "z" }, { title: "a", position: 2 }, { title: "c", position: 1 }];
  assert.deepEqual(manualOrder(tasks).map((task) => task.title), ["c", "a", "b", "z"]);
  assert.equal(tasks[0].title, "b");
});
