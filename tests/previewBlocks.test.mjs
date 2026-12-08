import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { LanguageSupport } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { previewMarks } from "../src/components/livePreview.ts";
import { tableRows } from "../src/components/previewTables.ts";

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

test("reads the cells of a table as text", () => {
  assert.deepEqual(tableRows("| **A** | B \\| b |\n| --- | --- |\n| [x](https://example.com) |  |"), [["A", "B | b"], ["x", ""]]);
});
