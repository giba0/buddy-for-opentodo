import assert from "node:assert/strict";
import test from "node:test";
import { clockText, dueTimeText, hourText, instantText, setTimeFormat, timeText, uses24Hours } from "../src/components/timeFormat.ts";

test("shows times on the account's clock", () => {
  setTimeFormat("24h");
  assert.equal(clockText(9 * 60 + 5, "en-US"), "09:05");
  assert.equal(timeText("17:30", "en-US"), "17:30");
  assert.equal(clockText(1440, "en-US"), "24:00");
  assert.equal(hourText(13, "en-US"), "13:00");
  setTimeFormat("12h");
  assert.equal(clockText(9 * 60 + 5, "en-GB").replace(/\s/g, " "), "9:05 am");
  assert.equal(timeText("17:30", "en-US").replace(/\s/g, " "), "5:30 PM");
  assert.equal(clockText(1440, "en-US").replace(/\s/g, " "), "12:00 AM");
  assert.equal(hourText(13, "en-US").replace(/\s/g, " "), "1 PM");
  setTimeFormat("system");
});

test("follows the locale when the account follows its language", () => {
  setTimeFormat("system");
  assert.equal(uses24Hours("en-US"), false);
  assert.equal(uses24Hours("de-DE"), true);
  assert.equal(timeText("17:30", "de-DE"), "17:30");
});

test("changes only the time of a stored value", () => {
  setTimeFormat("12h");
  assert.equal(dueTimeText("2026-12-10 09:00", "en-US").replace(/\s/g, " "), "2026-12-10 9:00 AM");
  assert.equal(dueTimeText("2026-12-10", "en-US"), "2026-12-10");
  assert.equal(timeText("soon", "en-US"), "soon");
  assert.equal(instantText(new Date(2026, 11, 4, 21, 5).getTime(), "en-US").replace(/\s/g, " "), "9:05 PM");
  setTimeFormat("system");
});

test("a cached formatter does not mix locales or shapes", () => {
  setTimeFormat("12h");
  const us = clockText(13 * 60 + 5, "en-US").replace(/\s/g, " ");
  const hour = hourText(13, "en-US").replace(/\s/g, " ");
  assert.equal(us, "1:05 PM");
  assert.equal(hour, "1 PM");
  assert.equal(clockText(13 * 60 + 5, "en-US").replace(/\s/g, " "), us);
  assert.notEqual(clockText(13 * 60 + 5, "ja-JP"), us);
  setTimeFormat("system");
  assert.equal(uses24Hours("en-US"), false);
  assert.equal(uses24Hours("de-DE"), true);
  assert.equal(uses24Hours("en-US"), false);
});
