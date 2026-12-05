import assert from "node:assert/strict";
import test from "node:test";
import { agendaOrder, nowOrNext, rangeFor, rangeTitle, timeState } from "../src/components/calendarModel.ts";
import { chordStep } from "../src/components/shortcuts.ts";

const task = (id, start, extra = {}) => ({ id, title: id, priority: 4, completed: false, estimate: null, start, ...extra });
const timed = (key, start, end, day = "2026-12-05") => ({ kind: "task", key, day, start, end, task: task(key, start) });

test("lists a week from its first day", () => {
  assert.deepEqual(rangeFor("agenda", "2026-12-05").days.length, 7);
  assert.equal(rangeFor("agenda", "2026-12-05").to, "2026-12-11");
  assert.equal(rangeTitle("agenda", "2026-12-05"), "Dec 5 – 11");
  assert.equal(chordStep(true, { key: "A" }).to, "agenda");
});

test("puts whole days first, then times, then tasks at any time", () => {
  const any = { ...timed("any", null, null) };
  const deadline = { kind: "deadline", key: "dl", day: "2026-12-05", start: null, end: null, task: task("dl", null) };
  const span = { ...timed("span", null, null), span: { first: "2026-12-04", last: "2026-12-06" } };
  const next = timed("next", 600, 630, "2026-12-06");
  assert.deepEqual(agendaOrder([next, any, timed("late", 900, 930), deadline, timed("early", 540, 570), span]).map((item) => item.key),
    ["dl", "span", "early", "late", "any", "next"]);
});

test("tells what ended and what is under way today", () => {
  assert.equal(timeState(timed("a", 540, 600), "2026-12-05", 620), "past");
  assert.equal(timeState(timed("a", 600, 660), "2026-12-05", 620), "now");
  assert.equal(timeState(timed("a", 700, 730), "2026-12-05", 620), undefined);
  assert.equal(timeState(timed("a", 540, 600, "2026-12-06"), "2026-12-05", 620), undefined);
});

test("offers what is under way, then what comes next", () => {
  const events = [{ title: "Sync", start: 600, end: 660, calendarId: "c" }, { title: "Lunch", start: 720, end: 780, calendarId: "c" }];
  const tasks = [task("Write", 690, { estimate: 15 }), task("Done", 600, { completed: true })];
  assert.deepEqual(nowOrNext(tasks, events, new Set(), 620), { when: "now", title: "Sync", start: 600, end: 660 });
  assert.equal(nowOrNext(tasks, events, new Set(), 670).title, "Write");
  assert.equal(nowOrNext(tasks, events, new Set(["c"]), 620).title, "Write");
  assert.equal(nowOrNext(tasks, events, new Set(), 800), null);
});
