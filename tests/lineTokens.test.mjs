import assert from "node:assert/strict";
import { test } from "node:test";
import { isoDate, monthGrid, setDue, setPriority, setProject, toggleToken } from "../src/components/lineTokens.ts";

const range = (line, text) => ({ start: line.indexOf(text), end: line.indexOf(text) + text.length });

test("writes a date and keeps the time the line already has", () => {
  const line = "Call Ana tomorrow 17:00";
  const due = [range(line, "tomorrow"), range(line, "17:00")];
  assert.equal(setDue(line, due, { date: "2026-12-10" }), "Call Ana 2026-12-10 17:00 ");
  assert.equal(setDue(line, due, { time: "09:00" }), "Call Ana tomorrow 09:00 ");
  assert.equal(setDue(line, due, { time: null }), "Call Ana tomorrow ");
  assert.equal(setDue(line, due, { date: null, time: null }), "Call Ana ");
  assert.equal(setDue("Call Ana", [], { date: "today" }), "Call Ana today ");
});

test("replaces the priority and project", () => {
  assert.equal(setPriority("Pay p1 rent", "p2"), "Pay rent p2 ");
  assert.equal(setPriority("Pay rent p1", "p4"), "Pay rent ");
  assert.equal(setProject("Pay #Old rent", "#Home/Docs"), "Pay rent #Home/Docs ");
});

test("toggles a label and builds a calendar month", () => {
  assert.equal(toggleToken("Buy milk", "@grocery"), "Buy milk @grocery ");
  assert.equal(toggleToken("Buy @Grocery milk", "@grocery"), "Buy milk ");
  const days = monthGrid(2026, 11);
  assert.equal(isoDate(days[0]), "2026-11-29");
  assert.equal(days.length, 42);
});
