import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { COMMANDS, formatting } from "../src/components/markdownCommands.ts";

const run = (doc, id, from = doc.length, to = from) => {
  const state = EditorState.create({ doc, selection: { anchor: from, head: to } });
  const next = state.update(formatting(state, id, "2026-12-08")).state;
  const { from: start, to: end } = next.selection.main;
  return [next.doc.toString(), next.sliceDoc(start, end)];
};

test("wraps the selection and takes the mark off again", () => {
  assert.deepEqual(run("a b c", "bold", 2, 3), ["a **b** c", "b"]);
  assert.deepEqual(run("a **b** c", "bold", 4, 5), ["a b c", "b"]);
});

test("changes the mark of whole lines", () => {
  assert.equal(run("one\ntwo", "bullet", 0, 7)[0], "- one\n- two");
  assert.equal(run("- one\n- two", "number", 0, 11)[0], "1. one\n2. two");
  assert.equal(run("1. one\n2. two", "number", 0, 13)[0], "one\ntwo");
  assert.equal(run("- one", "check", 5)[0], "- [ ] one");
  assert.equal(run("## Title", "h2", 8)[0], "Title");
});

test("puts blocks on their own lines and selects what to type over", () => {
  assert.deepEqual(run("", "table"), ["| Column | Column |\n| --- | --- |\n|  |  |\n", "Column"]);
  assert.deepEqual(run("text", "mathblock"), ["text\n\n$$\nE = mc^2\n$$\n", "E = mc^2"]);
  assert.equal(run("text\n", "mermaid")[0], "text\n\n```mermaid\nflowchart LR\n  A[Start] --> B[Done]\n```\n");
});

test("numbers footnotes and writes the date", () => {
  assert.equal(run("a[^1] b\n\n[^1]: x", "footnote", 7)[0], "a[^1] b[^2]\n\n[^1]: x\n\n[^2]: ");
  assert.equal(run("on ", "date")[0], "on 2026-12-08");
});

test("every choice writes something", () => {
  for (const { id } of COMMANDS) assert.notEqual(run("word", id, 0, 4)[0], "word", id);
});
