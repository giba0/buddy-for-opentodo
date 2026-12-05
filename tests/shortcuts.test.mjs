import assert from "node:assert/strict";
import { test } from "node:test";
import { chordStep, isTyping, nextBox } from "../src/components/shortcuts.ts";

test("goes to a view with g and a second key", () => {
  assert.deepEqual(chordStep(false, { key: "g" }), { pending: true, used: true });
  assert.equal(chordStep(true, { key: "t" }).to, "today");
  assert.equal(chordStep(true, { key: "i" }).to, "inbox");
  assert.equal(chordStep(true, { key: "n" }).to, "anytime");
  assert.equal(chordStep(true, { key: "U" }).to, "upcoming");
  assert.equal(chordStep(true, { key: "s" }).to, "settings");
  assert.equal(chordStep(true, { key: "d" }).to, "day");
  assert.equal(chordStep(true, { key: "w" }).to, "week");
  assert.equal(chordStep(true, { key: "C" }).to, "plan");
  assert.equal(chordStep(true, { key: "q" }).to, "quarter");
});

test("an unknown second key ends the chord and does nothing else", () => {
  assert.deepEqual(chordStep(true, { key: "c" }), { pending: false, used: true, to: undefined });
  assert.deepEqual(chordStep(false, { key: "t" }), { pending: false, used: false });
  assert.deepEqual(chordStep(false, { key: "g", metaKey: true }), { pending: false, used: false });
});

test("single keys stay out of text fields", () => {
  assert.equal(isTyping({ tagName: "INPUT", type: "text" }), true);
  assert.equal(isTyping({ tagName: "TEXTAREA" }), true);
  assert.equal(isTyping({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isTyping({ tagName: "INPUT", type: "checkbox" }), false);
  assert.equal(isTyping({ tagName: "BUTTON" }), false);
  assert.equal(isTyping(null), false);
});

test("arrows move to the nearest control in that direction", () => {
  const box = (left, top) => ({ left, top, width: 40, height: 20 });
  const grid = [box(0, 0), box(50, 0), box(0, 30), box(50, 30)];
  assert.equal(nextBox(grid, 0, "ArrowRight"), 1);
  assert.equal(nextBox(grid, 1, "ArrowDown"), 3);
  assert.equal(nextBox(grid, 3, "ArrowLeft"), 2);
  assert.equal(nextBox(grid, 2, "ArrowUp"), 0);
  assert.equal(nextBox(grid, 0, "ArrowUp"), -1);
  assert.equal(nextBox(grid, 1, "ArrowRight"), -1);
});
