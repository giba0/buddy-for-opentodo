import assert from "node:assert/strict";
import test from "node:test";
import { byDay, inboxGroups, minutesText, movable, shortened } from "../src/components/plannerModel.ts";

const row = (id, date, extra = {}) => ({ id, date, due: date, recurring: false, ...extra });

test("groups ordered rows by day", () => {
  const groups = byDay([row("a", "2026-12-05"), row("b", "2026-12-05"), row("c", "2026-12-08")]);
  assert.deepEqual(groups.map((group) => [group.date, group.rows.map((item) => item.id)]), [["2026-12-05", ["a", "b"]], ["2026-12-08", ["c"]]]);
});

test("moves only do dates that can be rewritten", () => {
  const rows = [
    row("plain", "2026-12-01"),
    row("repeats", "2026-12-01", { recurring: true }),
    row("deadline", "2026-12-01", { due: null }),
    row("planned", "2026-12-01", { due: "2026-12-10 09:00" }),
  ];
  assert.deepEqual(movable(rows, "2026-12-04").map((item) => item.id), ["plain"]);
});

test("formats planned time", () => {
  assert.equal(minutesText(45), "45m");
  assert.equal(minutesText(120), "2h");
  assert.equal(minutesText(90), "1h 30m");
});

test("shows the first tasks of a long project until asked for all", () => {
  const rows = [1, 2, 3, 4, 5, 6, 7];
  assert.deepEqual(shortened(rows, false), { shown: [1, 2, 3, 4, 5], more: 2 });
  assert.deepEqual(shortened(rows, true), { shown: rows, more: 0 });
  assert.equal(shortened([1], false).more, 0);
});

test("groups the Inbox by section, what has none first", () => {
  const rows = [row("a", null, { section: "work" }), row("b", null), row("c", null, { section: "gone" })];
  const ids = (groups) => groups.map((group) => [group.key, group.rows.map((item) => item.id)]);
  assert.deepEqual(ids(inboxGroups(rows, [{ id: "work", name: "Work" }])), [["none", ["b", "c"]], ["work", ["a"]]]);
  assert.deepEqual(ids(inboxGroups(rows, [])), [["inbox", ["a", "b", "c"]]]);
});
