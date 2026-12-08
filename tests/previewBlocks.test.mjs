import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { LanguageSupport } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { previewMarks } from "../src/components/livePreview.ts";
import { blocks, cellPieces, tableRows } from "../src/components/previewBlocks.ts";

const marks = (doc, type) => {
  const state = EditorState.create({ doc, extensions: [new LanguageSupport(markdownLanguage), EditorState.readOnly.of(true)] });
  return previewMarks(state).filter((mark) => mark.type === type);
};
const slices = (doc, type) => marks(doc, type).map((mark) => doc.slice(mark.from, mark.to));

test("highlights outside code only", () => {
  assert.deepEqual(slices("a ==b c== d `==e==`", "highlight"), ["b c"]);
  assert.deepEqual(slices("x == y and a === b", "highlight"), []);
});

test("marks footnotes and their definitions", () => {
  assert.deepEqual(marks("Text[^1].\n\n[^1]: Source", "footnote").map((mark) => [mark.label, mark.definition]), [["1", false], ["1", true]]);
});

test("draws a callout, also as the web writes it back", () => {
  for (const first of ["> [!note]", "> \\[!note]"]) {
    const doc = `${first}\n> Body`;
    assert.deepEqual(marks(doc, "callout").map((mark) => [mark.kind, mark.first]), [["note", true], ["note", false]]);
    assert.deepEqual(slices(doc, "calloutTitle"), [first.slice(2)]);
  }
  assert.deepEqual(marks("> [!other] text", "callout"), []);
  assert.deepEqual(marks("> plain", "callout"), []);
});

test("reads the cells of a table", () => {
  assert.deepEqual(tableRows("| **A** | B \\| b |\n| --- | --- |\n| [x](https://example.com) |  |"), [["**A**", "B \\| b"], ["[x](https://example.com)", ""]]);
});

test("keeps the simple formatting of a cell as data", () => {
  assert.deepEqual(cellPieces("a **b** _c_ `d` [e](?task=1) f\\|g"), [
    { text: "a " }, { text: "b", style: "strong" }, { text: " " }, { text: "c", style: "em" }, { text: " " },
    { text: "d", style: "code" }, { text: " " }, { text: "e", link: "?task=1" }, { text: " f|g" },
  ]);
  assert.deepEqual(cellPieces("snake_case_name"), [{ text: "snake_case_name" }]);
});

test("finds tables, formula blocks, and diagrams, but not inside code", () => {
  const found = (doc) => blocks(EditorState.create({ doc, extensions: [new LanguageSupport(markdownLanguage)] })).map((block) => [block.type, block.source]);
  assert.deepEqual(found("$$\na | b\n$$\n\n```mermaid\nflowchart LR\n```\n\n$$x^2$$"), [["math", "a | b"], ["mermaid", "flowchart LR"], ["math", "x^2"]]);
  assert.deepEqual(found("| A |\n| - |\n| 1 |"), [["table", "| A |\n| - |\n| 1 |"]]);
  assert.deepEqual(found("```\n$$\nx\n$$\n```\n\n```js\n| A |\n```\n\n$$\nunclosed"), []);
});

test("reads inline formulas and leaves prices alone", () => {
  assert.deepEqual(marks("so $a^2 + b$ holds", "math").map((mark) => mark.source), ["a^2 + b"]);
  assert.deepEqual(marks("$5 and $10, or \\$x\\$, or `$y$`", "math"), []);
});
