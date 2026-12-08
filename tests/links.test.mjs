import assert from "node:assert/strict";
import test from "node:test";
import { linkMarkdown, linkTrigger } from "../src/components/linkModel.ts";

test("[[ finds everything and && only tasks", () => {
  assert.deepEqual(linkTrigger("See [[pla"), { from: 4, query: "pla", tasksOnly: false });
  assert.deepEqual(linkTrigger("&&call the"), { from: 0, query: "call the", tasksOnly: true });
  assert.deepEqual(linkTrigger("do &&"), { from: 3, query: "", tasksOnly: true });
});

test("a space may come before the name", () => {
  assert.deepEqual(linkTrigger("do && call"), { from: 3, query: " call", tasksOnly: true });
});

test("a lone space, glued text, or a finished link is not a trigger", () => {
  assert.equal(linkTrigger("a && "), null);
  assert.equal(linkTrigger("a&&b"), null);
  assert.equal(linkTrigger("[[done]] after"), null);
});

test("a title cannot break the link", () => {
  assert.equal(linkMarkdown({ kind: "task", id: "t1", title: "Fix [draft]\n now" }), "[Fix \\[draft\\] now](?task=t1)");
  assert.equal(linkMarkdown({ kind: "note", id: "n", title: " " }), "[Untitled](?note=n)");
});
