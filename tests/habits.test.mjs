import assert from "node:assert/strict";
import { test } from "node:test";
import { habitStatus, habitsShown, parseAmount } from "../src/components/habitsModel.ts";

const habit = (extra) => ({ id: "h", title: "Read", unit: "", projectId: null, amount: null, step: null, todayAmount: null, current: "2026-12-07", pending: true, target: null, period: null, kept: 0, days: [], ...extra });
const status = (extra) => habitStatus(habit(extra), "2026-12-07", (day) => day);

test("says where a habit stands today", () => {
  assert.deepEqual(status({}), { text: "To do", tone: "due" });
  assert.deepEqual(status({ current: "2026-12-05" }), { text: "Due since 2026-12-05", tone: "late" });
  assert.deepEqual(status({ current: "2026-12-08", days: [{ date: "2026-12-07", state: "done", amount: null }] }), { text: "Done", tone: "done" });
  assert.deepEqual(status({ current: "2026-12-09" }), { text: "Next: 2026-12-09", tone: "quiet" });
  assert.deepEqual(status({ amount: 8, todayAmount: 3, unit: "glasses" }), { text: "3 of 8 glasses", tone: "due" });
  assert.equal(status({ amount: 8, todayAmount: 8 }).tone, "done");
  assert.equal(status({ target: 3, period: "week", kept: 2 }).text, "To do · 2 of 3 this week");
});

test("reads a typed amount", () => {
  assert.equal(parseAmount(" 1,5 "), 1.5);
  assert.equal(parseAmount("0"), 0);
  for (const bad of ["", "-1", "1e3", "two", "."]) assert.equal(parseAmount(bad), null);
});

test("keeps the habits of the workspace shown", () => {
  const all = [habit({ id: "a", projectId: "p1" }), habit({ id: "b", projectId: "p2" }), habit({ id: "c" })];
  const ids = (narrowed, inDefault) => habitsShown(all, new Set(["p1"]), narrowed, inDefault).map((item) => item.id);
  assert.deepEqual(ids(false, false), ["a", "b", "c"]);
  assert.deepEqual(ids(true, true), ["a", "c"]);
  assert.deepEqual(ids(true, false), ["a"]);
});
