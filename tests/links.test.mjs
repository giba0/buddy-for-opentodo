import assert from "node:assert/strict";
import test from "node:test";
import { linkMarkdown, linkTrigger } from "../src/components/linkModel.ts";

test("[[ takes what is typed after it", () => {
  assert.deepEqual(linkTrigger("See [[pla"), { from: 4, query: "pla" });
  assert.deepEqual(linkTrigger("[["), { from: 0, query: "" });
});

test("a finished link or other text is not a trigger", () => {
  assert.equal(linkTrigger("[[done]] after"), null);
  assert.equal(linkTrigger("a && b"), null);
});

test("a title cannot break the link", () => {
  assert.equal(linkMarkdown({ kind: "task", id: "t1", title: "Fix [draft]\n now" }), "[Fix \\[draft\\] now](?task=t1)");
  assert.equal(linkMarkdown({ kind: "note", id: "n", title: " " }), "[Untitled](?note=n)");
});
