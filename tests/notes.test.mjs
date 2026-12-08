import assert from "node:assert/strict";
import { test } from "node:test";
import { drawingName, filterNotes, internalLink, noteFilters, monthWeeks, noteGroups, notesShown, pictureIds, plainPreview, withDrawing } from "../src/components/notesModel.ts";

test("shows the first words without Markdown", () => {
  assert.equal(plainPreview("# Plan\n\n- [ ] Send **the** ==summary==\n> [!note]\n> See [[Atlas|the map]] and [docs](https://example.com)"), "Plan Send the summary See the map and docs");
  assert.equal(plainPreview("![a](attachment:1)\n---\n`ot task`"), "ot task");
});

const note = (id, createdAt, extra = {}) => ({ id, title: id, excerpt: "", projectId: null, workspaceId: null, createdAt, ...extra });

test("groups by the day a note was created", () => {
  const now = new Date(2026, 11, 20, 12);
  const groups = noteGroups([note("a", new Date(2026, 11, 20, 1).getTime()), note("b", new Date(2026, 11, 14).getTime()), note("c", new Date(2026, 10, 2).getTime()), note("d", new Date(2025, 4, 2).getTime())], now);
  assert.deepEqual(groups.map((group) => group.name), ["Today", "Previous 7 days", "November", "May 2025"]);
});

test("keeps the notes of the workspace shown", () => {
  const all = [note("a", 0, { projectId: "p1" }), note("b", 0, { projectId: "p2" }), note("c", 0, { workspaceId: "w2" }), note("d", 0)];
  const ids = (workspace, inDefault) => notesShown(all, new Set(["p1"]), workspace, inDefault).map((item) => item.id);
  assert.deepEqual(ids(null, true), ["a", "b", "c", "d"]);
  assert.deepEqual(ids("w1", true), ["a", "d"]);
  assert.deepEqual(ids("w2", false), ["a", "c"]);
});

test("finds the stored pictures of a text once", () => {
  assert.deepEqual(pictureIds("![a](attachment:x-1) [b](attachment:y) ![c](https://example.com/c.png) ![d](attachment:x-1)"), ["x-1"]);
});

test("lays out the weeks of a month", () => {
  const sunday = monthWeeks("2026-12-08", 0);
  assert.equal(sunday[0].days[0], "2026-11-29");
  assert.deepEqual(sunday.map((row) => row.week), [49, 50, 51, 52, 53]);
  assert.equal(monthWeeks("2026-12-08", 1)[0].days[0], "2026-11-30");
});

test("reads a link to something in OpenTodo", () => {
  assert.deepEqual(internalLink("?note=ab-1"), { kind: "note", id: "ab-1" });
  assert.equal(internalLink("?note=a&x=1"), null);
  assert.equal(internalLink("https://example.com/?task=1"), null);
});

test("puts a drawing in the text", () => {
  const name = drawingName(new Date(2026, 11, 8, 9, 5, 7));
  assert.equal(name, "Drawing 2026-12-08 09.05.07.excalidraw.png");
  assert.equal(withDrawing("Plan\n", name, "a1", null), `Plan\n\n![${name}](attachment:a1)`);
  assert.equal(withDrawing("", name, "a1", null), `![${name}](attachment:a1)`);
  assert.equal(withDrawing("![d](attachment:a1) and ![e](attachment:a12)", name, "b2", "a1"), "![d](attachment:b2) and ![e](attachment:a12)");
  assert.equal(withDrawing("No picture", name, "b2", "a1"), "No picture");
});

test("filters by project or label and offers only what has notes", () => {
  const notes = [{ id: "1", projectId: "p", labels: ["l"] }, { id: "2", projectId: null, labels: [] }];
  assert.deepEqual(filterNotes(notes, "p:p").map((note) => note.id), ["1"]);
  assert.deepEqual(filterNotes(notes, "l:l").map((note) => note.id), ["1"]);
  assert.equal(filterNotes(notes, "all").length, 2);
  const named = [{ id: "p", name: "Work" }, { id: "q", name: "Home" }];
  assert.deepEqual(noteFilters(notes, named, [], "all").map(([id]) => id), ["all", "p:p"]);
  assert.deepEqual(noteFilters(notes, named, [], "p:q").map(([id]) => id), ["all", "p:p", "p:q"]);
});
