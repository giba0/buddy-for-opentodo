import assert from "node:assert/strict";
import { test } from "node:test";
import { matchingCommands, removeToken, typedCommand } from "../src/components/commands.ts";

test("lists commands only for lines that start with the prefix", () => {
  assert.deepEqual(matchingCommands(">").map((command) => command.id), ["note", "find"]);
  assert.deepEqual(matchingCommands(">f").map((command) => command.id), ["find"]);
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
