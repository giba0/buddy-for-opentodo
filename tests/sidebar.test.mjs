import assert from "node:assert/strict";
import test from "node:test";
import { findLists, listToken, pathText, projectTree } from "../src/components/sidebarModel.ts";
import { chordStep } from "../src/components/shortcuts.ts";

const project = (id, name, parentId = null) => ({ id, name, parentId, color: null });
const suggestions = {
  projects: [project("w", "Work"), project("d", "Design", "w"), project("h", "Home"), project("r", "Release 2.0", "w"), project("o", "Orphan", "gone"), project("d2", "Design", "h")],
  labels: [{ id: "c", name: "call", color: null }, { id: "dw", name: "deep work", color: null }],
};
const shape = (rows) => rows.map((row) => [row.project.id, row.depth, row.count]);

test("draws projects as a tree in the server's order", () => {
  assert.deepEqual(shape(projectTree(suggestions.projects, { w: 1, d: 2, r: 3 }, new Set())),
    [["w", 0, 1], ["d", 1, 2], ["r", 1, 3], ["h", 0, 0], ["d2", 1, 0], ["o", 0, 0]]);
});

test("a folded project counts its sub-projects", () => {
  assert.deepEqual(shape(projectTree(suggestions.projects, { w: 1, d: 2, r: 3 }, new Set(["w", "o"]))),
    [["w", 0, 6], ["h", 0, 0], ["d2", 1, 0], ["o", 0, 0]]);
});

test("finds projects by their path and labels by name", () => {
  assert.equal(pathText(suggestions.projects, "r"), "Work › Release 2.0");
  assert.deepEqual(findLists(suggestions, "find", "de").map((found) => found.id), ["d", "d2", "dw"]);
  assert.deepEqual(findLists(suggestions, "projects", "work").map((found) => found.id), ["w", "d", "r"]);
  assert.deepEqual(findLists(suggestions, "labels", "").map((found) => found.id), ["c", "dw"]);
});

test("files a new line into the open list", () => {
  assert.equal(listToken(suggestions, { kind: "project", id: "w" }), "#Work");
  assert.equal(listToken(suggestions, { kind: "project", id: "d2" }), "#Home/Design");
  assert.equal(listToken(suggestions, { kind: "label", id: "dw" }), "@deep-work");
  assert.equal(listToken(suggestions, { kind: "label", id: "gone" }), undefined);
});

test("g reaches the lists", () => {
  assert.equal(chordStep(true, { key: "/" }).to, "find");
  assert.equal(chordStep(true, { key: "P" }).to, "projects");
  assert.equal(chordStep(true, { key: "l" }).to, "labels");
  assert.equal(chordStep(true, { key: "p" }).to, undefined);
});
