import assert from "node:assert/strict";
import { test } from "node:test";
import { columns, firstChoice, fixedReason, isoWeek, itemsFor, meetingMinutes, moved, plannedMinutes, rangeFor, rangeTitle } from "../src/components/calendarModel.ts";

const task = (id, day, start, extra = {}) => ({ id, title: id, day, start, priority: 4, estimate: null, completed: false, recurring: false, ...extra });
const event = (key, day, start, end, extra = {}) => ({ key, day, start, end, title: key, calendarId: "a", free: false, ...extra });
const data = (parts) => ({ tasks: [], events: [], repeats: [], ...parts });

test("weeks start on Monday and cross months and years", () => {
  assert.deepEqual(rangeFor("week", "2026-12-04").days.slice(0, 2), ["2026-11-30", "2026-12-01"]);
  assert.equal(rangeFor("week", "2026-12-06").from, "2026-11-30");
  assert.equal(rangeFor("week", "2027-01-01").to, "2027-01-03");
  assert.deepEqual(rangeFor("day", "2026-12-04").days, ["2026-12-04"]);
  assert.equal(rangeTitle("week", "2026-12-04"), "Nov 30 – Dec 6");
  assert.equal(rangeTitle("week", "2026-12-09"), "Dec 7 – 13");
  assert.deepEqual(isoWeek("2026-12-04"), { week: 49, year: 2026 });
  assert.deepEqual(isoWeek("2027-01-01"), { week: 53, year: 2026 });
});

test("orders a day: all-day first, then by time, without hidden calendars", () => {
  const items = itemsFor(data({
    tasks: [task("late", "2026-12-04", 900), task("anytime", "2026-12-04", null), task("next", "2026-12-05", 60)],
    events: [event("meeting", "2026-12-04", 600, 660), event("holiday", "2026-12-04", null, null), event("secret", "2026-12-04", 0, 60, { calendarId: "b" })],
    repeats: [task("study", "2026-12-04", 1080)],
  }), ["2026-12-04", "2026-12-05"], new Set(["b"]));
  assert.deepEqual(items.map((item) => item.key), ["holiday", "anytime", "meeting", "late", "repeat-study-2026-12-04", "next"]);
  assert.equal(items[3].end, 930);
});

test("puts overlapping blocks side by side and reuses freed columns", () => {
  const placed = columns([
    { key: "a", start: 600, end: 720 },
    { key: "b", start: 615, end: 660 },
    { key: "c", start: 660, end: 690 },
    { key: "d", start: 720, end: 750 },
  ]);
  assert.deepEqual(placed.get("a"), { column: 0, columns: 2 });
  assert.deepEqual(placed.get("b"), { column: 1, columns: 2 });
  assert.deepEqual(placed.get("c"), { column: 1, columns: 2 });
  assert.deepEqual(placed.get("d"), { column: 0, columns: 1 });
});

test("adds up open work and counts overlapping meetings once", () => {
  const items = itemsFor(data({
    tasks: [task("a", "2026-12-04", 600, { estimate: 60 }), task("done", "2026-12-04", 700, { estimate: 60, completed: true })],
    repeats: [task("r", "2026-12-04", 800, { estimate: 45 })],
    events: [event("m", "2026-12-04", 600, 660), event("n", "2026-12-04", 630, 690), event("free", "2026-12-04", 900, 960, { free: true })],
  }), ["2026-12-04"], new Set());
  assert.equal(plannedMinutes(items), 105);
  assert.equal(meetingMinutes(items), 90);
});

test("arrows move a quarter hour or a day, within the day", () => {
  const place = { day: "2026-12-04", start: 840 };
  assert.deepEqual(moved(place, "ArrowDown"), { day: "2026-12-04", start: 855 });
  assert.deepEqual(moved({ ...place, start: 847 }, "ArrowUp"), { day: "2026-12-04", start: 840 });
  assert.deepEqual(moved({ ...place, start: 847 }, "ArrowDown"), { day: "2026-12-04", start: 855 });
  assert.deepEqual(moved(place, "ArrowRight"), { day: "2026-12-05", start: 840 });
  assert.equal(moved({ ...place, start: 0 }, "ArrowUp").start, 0);
  assert.equal(moved({ ...place, start: 1425 }, "ArrowDown").start, 1425);
  assert.equal(moved({ ...place, start: null }, "ArrowDown").start, 540);
  assert.equal(moved({ ...place, start: null }, "ArrowUp", 810).start, 810);
});

test("only open one-off tasks can be moved, and what is next is chosen first", () => {
  const items = itemsFor(data({
    tasks: [task("past", "2026-12-04", 540), task("next", "2026-12-04", 900), task("rec", "2026-12-04", 960, { recurring: true })],
    events: [event("m", "2026-12-04", 600, 660)],
  }), ["2026-12-04"], new Set());
  assert.equal(firstChoice(items, "2026-12-04", 800), "next");
  assert.equal(fixedReason(items.find((item) => item.key === "next")), null);
  assert.match(fixedReason(items.find((item) => item.key === "rec")), /repeating/);
  assert.match(fixedReason(items.find((item) => item.key === "m")), /read-only/);
});
