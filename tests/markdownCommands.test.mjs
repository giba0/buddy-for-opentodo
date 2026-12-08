import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { LanguageSupport } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { fitting, GROUPS } from "../src/components/formattingLayout.ts";
import { COMMANDS, formatting } from "../src/components/markdownCommands.ts";

const run = (doc, id, from = doc.length, to = from) => {
  const state = EditorState.create({ doc, selection: { anchor: from, head: to }, extensions: [new LanguageSupport(markdownLanguage)] });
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
  assert.deepEqual(run("text", "codeblock"), ["text\n\n```\n\n```\n", ""]);
});

test("numbers footnotes and writes the date", () => {
  assert.equal(run("a[^1] b\n\n[^1]: x", "footnote", 7)[0], "a[^1] b[^2]\n\n[^1]: x\n\n[^2]: ");
  assert.equal(run("on ", "date")[0], "on 2026-12-08");
});

test("every choice writes something", () => {
  for (const { id } of COMMANDS) assert.notEqual(run("word", id, 0, 4)[0], "word", id);
});

test("never splits a table or a code block", () => {
  const table = "| Column | Column |\n| --- | --- |\n|  |  |";
  assert.equal(run(table, "table", 2, 8)[0], `${table}\n\n| Column | Column |\n| --- | --- |\n|  |  |\n`);
  assert.equal(run(table, "h1", 2)[0], table);
  assert.equal(run("```\ncode\n```", "divider", 5)[0], "```\ncode\n```\n\n---\n\n");
});

test("shows as many choices as fit, and all of them in the order's groups", () => {
  const all = GROUPS.flat();
  assert.deepEqual([...all].sort(), COMMANDS.map((command) => command.id).sort());
  assert.equal(fitting(1200).size, COMMANDS.length);
  const narrow = fitting(314);
  assert.ok(narrow.size >= 6 && narrow.size < all.length && narrow.has("bold"));
  assert.ok(fitting(450).size > narrow.size);
});
