import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, LanguageSupport } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { previewMarks } from "../src/components/livePreview.ts";

// The cursor sits at the end of the trailing "end" line, away from the markup.
function marksFor(markup, cursor) {
  const doc = `${markup}\n\nend`;
  const state = EditorState.create({
    doc,
    selection: { anchor: cursor ?? doc.length },
    extensions: [new LanguageSupport(markdownLanguage)],
  });
  ensureSyntaxTree(state, doc.length, 5_000);
  return previewMarks(state).map((mark) => [mark.type, doc.slice(mark.from, mark.to)]);
}

test("hides heading and emphasis markers away from the cursor", () => {
  assert.deepEqual(marksFor("## Title"), [["hide", "## "]]);
  assert.deepEqual(marksFor("a **bold** word"), [["hide", "**"], ["hide", "**"]]);
});

test("reveals the markers under the cursor", () => {
  assert.deepEqual(marksFor("## Title", 4), []);
  assert.deepEqual(marksFor("a **bold** word", 5), []);
});

test("shows only a link's text", () => {
  assert.deepEqual(marksFor("[docs](https://example.com)"), [["hide", "["], ["hide", "](https://example.com)"]]);
});

test("draws rules, bullets and checklist boxes", () => {
  assert.deepEqual(marksFor("---"), [["rule", "---"]]);
  assert.deepEqual(marksFor("- item"), [["bullet", "-"]]);
  assert.deepEqual(marksFor("- [x] done"), [["hide", "- "], ["task", "[x]"]]);
});

test("leaves fenced code untouched", () => {
  assert.deepEqual(marksFor("```\n**raw**\n```"), []);
});

test("draws stored pictures and leaves remote ones as text", () => {
  assert.deepEqual(marksFor("![a](attachment:local-1)"), [["image", "![a](attachment:local-1)"]]);
  assert.ok(!marksFor("![a](https://example.com/a.png)").some(([type]) => type === "image"));
});
