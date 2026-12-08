import assert from "node:assert/strict";
import { test } from "node:test";
import { noteGroups, notesShown, plainPreview } from "../src/components/notesModel.ts";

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
