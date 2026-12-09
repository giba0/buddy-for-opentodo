import assert from "node:assert/strict";
import { test } from "node:test";
import { forgetAccountChoices } from "../src/components/signOut.ts";

test("forgets the account's choices and keeps this computer's preferences", () => {
  const items = new Map([
    ["buddy.workspaces", "[]"],
    ["buddy.hiddenCalendars", "[]"],
    ["buddy.weekStart", "1"],
    ["buddy.sidebar", JSON.stringify({ hidden: true, favourites: ["project:p1"], folded: ["p2"] })],
  ]);
  forgetAccountChoices({ getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), removeItem: (key) => items.delete(key) });
  assert.deepEqual([...items.keys()], ["buddy.weekStart", "buddy.sidebar"]);
  assert.deepEqual(JSON.parse(items.get("buddy.sidebar")), { hidden: true, favourites: [], folded: [] });
});
