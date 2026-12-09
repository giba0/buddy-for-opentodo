import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeFormat } from "../src/components/timeFormat.ts";
import { addMonths, arrowTarget, cascade, dueOnDeadline, cellItems, columns, dateReason, dayLoad, daysText, movedSpan, resizedSpan, onePerKey, spanNote, spanRows, monthDays, planPage, quarterStep, unplanned, firstChoice, fixedReason, isoWeek, itemsFor, meetingMinutes, monthOrder, moved, movedByDays, plannedMinutes, pressure, rangeFor, rangeTitle, resized, sizeReason, visibleItems } from "../src/components/calendarModel.ts";

const task = (id, day, start, extra = {}) => ({ id, title: id, day, start, priority: 4, estimate: null, completed: false, recurring: false, ...extra });
const event = (key, day, start, end, extra = {}) => ({ key, day, start, end, title: key, calendarId: "a", free: false, ...extra });
const data = (parts) => ({ tasks: [], events: [], repeats: [], deadlines: [], ...parts });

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
  assert.match(fixedReason(items.find((item) => item.key === "rec")), /series/);
  assert.match(fixedReason(items.find((item) => item.key === "m")), /read-only/);
});

test("a coming date acts alone; the series' own date keeps its place", () => {
  const items = itemsFor(data({
    tasks: [task("one", "2026-12-04", 540), task("series", "2026-12-04", 600, { recurring: true, occurrence: "2026-12-04" })],
    repeats: [task("series", "2026-12-05", 600, { recurring: true, occurrence: "2026-12-05" })],
  }), ["2026-12-04", "2026-12-05"], new Set());
  const [one, own, coming] = items;
  assert.equal(fixedReason(coming), null);
  assert.equal(dateReason(coming, "complete"), null);
  assert.equal(dateReason(own, "skip"), null);
  assert.match(dateReason(one, "skip"), /repeating/);
  assert.equal(sizeReason(own), null);
  assert.match(sizeReason(coming), /series/);
});

test("lengths change by quarter hours, from a quarter to a day", () => {
  assert.equal(resized(60, true), 75);
  assert.equal(resized(60, false), 45);
  assert.equal(resized(50, true), 60);
  assert.equal(resized(50, false), 45);
  assert.equal(resized(15, false), 15);
  assert.equal(resized(1440, true), 1440);
});

test("a week may start on Sunday", () => {
  assert.deepEqual(rangeFor("week", "2026-12-05", 0).days.filter((_, index) => index === 0 || index === 6), ["2026-11-29", "2026-12-05"]);
  assert.equal(rangeFor("week", "2026-12-06", 0).from, "2026-12-06");
  assert.equal(rangeTitle("week", "2026-12-09", 0), "Dec 6 – 12");
});

test("a month is shown in whole weeks and steps by months", () => {
  const december = rangeFor("month", "2026-12-05", 0);
  assert.deepEqual([december.from, december.to, december.days.length], ["2026-11-29", "2027-01-02", 35]);
  // A month that needs six weeks, and one that fits in four.
  assert.equal(rangeFor("month", "2027-05-10", 0).days.length, 42);
  assert.equal(rangeFor("month", "2027-02-10", 1).days.length, 28);
  assert.equal(rangeTitle("month", "2026-12-05"), "December 2026");
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonths("2026-12-05", 1), "2027-01-05");
  assert.equal(addMonths("2027-01-05", -1), "2026-12-05");
});

test("a day of the month reads all-day events, timed items, then the rest", () => {
  const items = itemsFor(data({
    tasks: [task("untimed", "2026-12-04", null), task("late", "2026-12-04", 900), task("early", "2026-12-04", 480)],
    events: [event("holiday", "2026-12-04", null, null), event("meeting", "2026-12-04", 600, 660)],
  }), ["2026-12-04"], new Set());
  const ordered = monthOrder(items);
  assert.deepEqual(ordered.map((item) => item.key), ["holiday", "early", "meeting", "late", "untimed"]);
  const keys = (cell) => cell.shown.map((item) => item.key);
  assert.deepEqual(keys(cellItems(ordered, null, 3)), ["holiday", "early"]);
  assert.equal(cellItems(ordered, null, 3).more, 3);
  assert.deepEqual(keys(cellItems(ordered, "untimed", 3)), ["holiday", "untimed"]);
  assert.equal(cellItems(ordered.slice(0, 3), null, 3).more, 0);
});

test("month arrows move a day or a week and keep the time", () => {
  const place = { day: "2026-12-30", start: 600 };
  assert.deepEqual(movedByDays(place, "ArrowDown"), { day: "2027-01-06", start: 600 });
  assert.deepEqual(movedByDays(place, "ArrowUp"), { day: "2026-12-23", start: 600 });
  assert.deepEqual(movedByDays({ ...place, start: null }, "ArrowRight"), { day: "2026-12-31", start: null });
});

test("capacity and the view menu", () => {
  assert.equal(pressure(500, 0, 480), "over");
  assert.equal(pressure(450, 60, 480), "tight");
  assert.equal(pressure(0, 600, 480), undefined);
  assert.equal(pressure(400, 60, 480), undefined);
  const items = itemsFor(data({
    tasks: [task("open", "2026-12-04", 600), task("done", "2026-12-04", 700, { completed: true })],
    repeats: [task("r", "2026-12-04", 800)],
    events: [event("m", "2026-12-04", 900, 960)],
  }), ["2026-12-04"], new Set());
  assert.deepEqual(visibleItems(items, { completed: false, repeats: false, deadlines: true }).map((item) => item.key), ["open", "m"]);
  assert.equal(visibleItems(items, { completed: true, repeats: true, deadlines: true }).length, 4);
});

test("the plan covers the coming days and pages by its length", () => {
  assert.deepEqual(rangeFor("plan", "2026-12-05", 1, 3).days, ["2026-12-05", "2026-12-06", "2026-12-07"]);
  assert.equal(rangeFor("plan", "2026-12-05").to, "2026-12-18");
  assert.equal(rangeTitle("plan", "2026-12-05", 1, 21), "Dec 5 – 25");
  assert.equal(planPage("2026-12-05", 14, "2026-12-19"), "2026-12-19");
  assert.equal(planPage("2026-12-05", 3, "2026-12-15"), "2026-12-14");
  assert.equal(planPage("2026-12-05", 14, "2026-12-04"), "2026-11-21");
});

test("a planned day adds tasks, meetings, and repeating dates", () => {
  const items = itemsFor(data({
    tasks: [task("a", "2026-12-04", 600, { estimate: 60 }), task("done", "2026-12-04", 700, { estimate: 60, completed: true })],
    repeats: [task("r", "2026-12-04", 800, { estimate: 45 })],
    events: [event("m", "2026-12-04", 600, 660), event("n", "2026-12-04", 630, 690)],
  }), ["2026-12-04"], new Set());
  assert.deepEqual(dayLoad(items), { tasks: 60, meetings: 90, repeats: 45, total: 195 });
});

test("only open one-off tasks without a do date wait to be planned", () => {
  const row = (id, extra = {}) => ({ id, due: null, completed: false, recurring: false, ...extra });
  const rows = [row("free"), row("dated", { due: "2026-12-04" }), row("done", { completed: true }), row("series", { recurring: true })];
  assert.deepEqual(unplanned(rows).map((item) => item.id), ["free"]);
});

test("the quarter holds its three calendar months", () => {
  const range = rangeFor("quarter", "2026-12-08");
  assert.deepEqual([range.from, range.to, range.days.length], ["2026-10-01", "2026-12-31", 92]);
  assert.equal(rangeFor("quarter", "2027-03-31").days.length, 90);
  assert.equal(rangeTitle("quarter", "2026-12-08"), "Q4 2026");
  assert.equal(monthDays("2026-10", 0).blank, 4);
  assert.equal(monthDays("2026-11", 1).blank, 6);
  assert.equal(monthDays("2027-02").days.length, 28);
});

test("keys move the chosen day of the quarter", () => {
  assert.equal(quarterStep("2026-12-31", "ArrowRight"), "2027-01-01");
  assert.equal(quarterStep("2026-12-08", "ArrowUp"), "2026-12-01");
  assert.equal(quarterStep("2026-12-31", "PageUp"), "2026-11-30");
  assert.equal(quarterStep("2026-12-08", "Home"), "2026-12-01");
  assert.equal(quarterStep("2026-02-08", "End"), "2026-02-28");
  assert.equal(quarterStep("2026-12-08", "j"), null);
});

test("a task over several days has a piece on each shown day and counts once", () => {
  const days = rangeFor("week", "2026-12-02").days;
  const items = itemsFor(data({ tasks: [task("trip", "2026-12-02", 1020, { first: "2026-11-27", estimate: 60 })] }), days, new Set());
  assert.deepEqual(items.map((item) => item.day), ["2026-11-30", "2026-12-01", "2026-12-02"]);
  assert.ok(items.every((item) => item.start === null && item.key === "trip"));
  assert.equal(onePerKey(items).length, 1);
  assert.equal(plannedMinutes(items), 60);
  assert.equal(spanNote(items[0]), "Day 4 of 6");
  setTimeFormat("24h");
  assert.equal(spanNote(items[2]), "Day 6 of 6 · until 17:00");
  setTimeFormat("12h");
  assert.equal(spanNote(items[2]), "Day 6 of 6 · until 5:00 PM");
  setTimeFormat("system");
  assert.equal(daysText(items[0].span), "Nov 27 – Dec 2");
  assert.equal(sizeReason(items[0]), "A task over several days has no block to stretch.");
});

test("rows of several-day tasks line up and are reused", () => {
  const days = rangeFor("week", "2026-12-02").days;
  const items = itemsFor(data({ tasks: [
    task("a", "2026-12-02", null, { first: "2026-11-30" }),
    task("b", "2026-12-04", null, { first: "2026-12-01" }),
    task("c", "2026-12-06", null, { first: "2026-12-03" }),
  ] }), days, new Set());
  const { rows, count } = spanRows(items, days);
  assert.deepEqual([rows.get("a"), rows.get("b"), rows.get("c"), count], [0, 1, 0, 2]);
});

test("arrows move the days of a task or one of its ends", () => {
  const span = { first: "2026-12-01", last: "2026-12-02" };
  assert.deepEqual(movedSpan(span, "ArrowRight", "all", false), { first: "2026-12-02", last: "2026-12-03" });
  assert.deepEqual(movedSpan(span, "ArrowDown", "all", true), { first: "2026-12-08", last: "2026-12-09" });
  assert.equal(movedSpan(span, "ArrowDown", "all", false), null);
  assert.deepEqual(movedSpan(span, "ArrowLeft", "last", true), { first: "2026-12-01", last: "2026-12-01" });
  assert.deepEqual(movedSpan({ first: "2026-12-01", last: "2026-12-01" }, "ArrowLeft", "last", true), { first: "2026-12-01", last: "2026-12-01" });
  assert.deepEqual(movedSpan(span, "ArrowRight", "first", false), { first: "2026-12-02", last: "2026-12-02" });
});

test("a dragged end stops at the other one", () => {
  const span = { first: "2026-12-02", last: "2026-12-04" };
  assert.deepEqual(resizedSpan(span, "last", "2026-12-07"), { first: "2026-12-02", last: "2026-12-07" });
  assert.deepEqual(resizedSpan(span, "last", "2026-12-01"), { first: "2026-12-02", last: "2026-12-02" });
  assert.deepEqual(resizedSpan(span, "first", "2026-11-30"), { first: "2026-11-30", last: "2026-12-04" });
  assert.deepEqual(resizedSpan(span, "first", "2026-12-09"), { first: "2026-12-04", last: "2026-12-04" });
});

test("deadlines mark their day unless the task is planned on it, and never count", () => {
  const items = itemsFor(data({
    tasks: [task("same", "2026-12-04", null, { deadline: "2026-12-04", estimate: 30 })],
    deadlines: [task("same", "2026-12-04", null), task("other", "2026-12-04", null, { estimate: 60 })],
  }), ["2026-12-04"], new Set());
  assert.deepEqual(items.map((item) => item.key), ["deadline-other", "same"]);
  assert.deepEqual(monthOrder(items).map((item) => item.key), ["same", "deadline-other"]);
  assert.ok(dueOnDeadline(items[1]));
  assert.equal(plannedMinutes(items), 30);
  assert.equal(fixedReason(items[0]), "Deadlines are not moved on the calendar. Press d to change it.");
  assert.equal(visibleItems(items, { completed: true, repeats: true, deadlines: false }).length, 1);
});

test("stacks overlapping blocks, keeping the title below readable", () => {
  const layers = cascade([
    { key: "long", start: 540, end: 720 },
    { key: "inside", start: 600, end: 660 },
    { key: "after", start: 720, end: 750 },
  ]);
  assert.deepEqual(layers.get("long"), { left: 0, clear: 60, room: 1, order: 0 });
  assert.equal(layers.get("inside").left, 22);
  assert.equal(layers.get("after").left, 0);
  const near = cascade([{ key: "a", start: 600, end: 660 }, { key: "b", start: 615, end: 690 }]);
  assert.deepEqual([near.get("a").room, near.get("b").left], [0.4, 40]);
});

test("dragging a bar moves both ends by the same days and keeps its length", async () => {
  const { shifted, daysBetween } = await import("../src/components/calendarModel.ts");
  const span = { first: "2026-12-08", last: "2026-12-11" };
  assert.deepEqual(shifted(span, 0), span);
  assert.deepEqual(shifted(span, 3), { first: "2026-12-11", last: "2026-12-14" });
  assert.deepEqual(shifted(span, -9), { first: "2026-11-29", last: "2026-12-02" });
  assert.equal(daysBetween(shifted(span, 5).first, shifted(span, 5).last), 3);
});

test("arrows walk the calendar without moving anything", () => {
  const item = (key, day, start) => ({ kind: "task", key, day, start, end: start === null ? null : start + 30, task: task(key, day, start) });
  const mon = item("mon", "2026-12-07", 540);
  const monLate = item("monLate", "2026-12-07", 840);
  const wed = item("wed", "2026-12-09", 600);
  const wedLate = item("wedLate", "2026-12-09", 900);
  const next = item("next", "2026-12-14", 540);
  const items = [mon, monLate, wed, wedLate, next];
  // Sideways: the nearest day with something, at the nearest time.
  assert.equal(arrowTarget(items, monLate, "ArrowRight", false), wedLate);
  assert.equal(arrowTarget(items, wedLate, "ArrowLeft", false), monLate);
  // Past the last day there is nowhere to go.
  assert.equal(arrowTarget(items, next, "ArrowRight", false), next);
  // Up and down walk the items in order in Day and Week.
  assert.equal(arrowTarget(items, mon, "ArrowDown", false), monLate);
  assert.equal(arrowTarget(items, mon, "ArrowUp", false), mon);
  // In Month a vertical arrow goes a week away, and a horizontal one a day.
  assert.equal(arrowTarget(items, mon, "ArrowDown", true), next);
  assert.equal(arrowTarget(items, next, "ArrowUp", true), mon);
  assert.equal(arrowTarget(items, mon, "ArrowRight", true), wed);
  // With nothing selected, the first item is chosen; with nothing at all, none.
  assert.equal(arrowTarget(items, undefined, "ArrowDown", false), mon);
  assert.equal(arrowTarget([], undefined, "ArrowDown", false), undefined);
});
