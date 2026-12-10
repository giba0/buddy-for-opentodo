import assert from "node:assert/strict";
import { test } from "node:test";
import { matchingCommands, removeToken, typedCommand } from "../src/components/commands.ts";

test("stopping the timer waits to be chosen", () => {
  assert.equal(typedCommand(">s "), null);
  assert.deepEqual(matchingCommands(">s ").map((command) => command.id), ["stop"]);
  assert.equal(typedCommand(">t Review contract").rest, "Review contract");
});

test("lists commands only for lines that start with the prefix", () => {
  assert.deepEqual(matchingCommands(">").map((command) => command.id), ["note", "daily", "append", "find", "timer", "stop", "planner"]);
  assert.deepEqual(matchingCommands(">g").map((command) => command.id), ["today", "upcoming", "anytime", "agenda", "day", "week", "month", "quarter", "plan", "inbox", "workspaces", "settings"]);
  assert.deepEqual(matchingCommands(">gi").map((command) => command.id), ["inbox"]);
  assert.deepEqual(matchingCommands(">g t").map((command) => command.id), ["today"]);
  assert.deepEqual(matchingCommands(">f").map((command) => command.id), ["find"]);
  assert.deepEqual(matchingCommands(">a").map((command) => command.id), ["append"]);
  assert.deepEqual(matchingCommands(">No").map((command) => command.id), ["note"]);
  assert.deepEqual(matchingCommands(">x"), []);
  assert.deepEqual(matchingCommands("buy > sell"), []);
});

test("recognises a command followed by a space and keeps the rest", () => {
  assert.equal(typedCommand(">n ")?.rest, "");
  assert.equal(typedCommand(">note Wi-Fi details")?.rest, "Wi-Fi details");
  assert.equal(typedCommand(">n"), null);
  assert.equal(typedCommand(">nope text"), null);
});

test("removes a chosen token from the title", () => {
  assert.deepEqual(removeToken("Plan #wo", 5, 8), { line: "Plan ", caret: 5 });
  assert.deepEqual(removeToken("Plan #wo trip", 5, 8), { line: "Plan trip", caret: 5 });
});
