import assert from "node:assert/strict";
import { test } from "node:test";
import { bodyChanged, openDraft, receiveTask, savedBody, titleChanged } from "../src/components/taskModel.ts";

const task = { id: "t", title: "Title", description: "saved", bodyVersion: "1:a" };

test("a newer copy replaces text that was not edited", () => {
  const draft = receiveTask(openDraft(task), { ...task, title: "New", description: "elsewhere", bodyVersion: "2:b" });
  assert.equal(draft.body, "elsewhere");
  assert.equal(draft.title, "New");
  assert.equal(draft.revision, 1);
  assert.equal(bodyChanged(draft) || titleChanged(draft), false);
});

test("unsaved text survives and cannot overwrite a change made elsewhere", () => {
  const edited = { ...openDraft(task), body: "mine", title: "My title" };
  const draft = receiveTask(edited, { ...task, description: "theirs", bodyVersion: "2:b" });
  assert.equal(draft.body, "mine");
  assert.equal(draft.title, "My title");
  assert.equal(draft.base.version, "1:a");
});

test("a new version of the same text is adopted", () => {
  const draft = receiveTask({ ...openDraft(task), body: "mine" }, { ...task, bodyVersion: "3:c" });
  assert.equal(draft.base.version, "3:c");
  assert.equal(bodyChanged(draft), true);
});

test("saving keeps text typed while the request was running", () => {
  const draft = savedBody({ ...openDraft(task), body: "sent and more" }, { ...task, description: "sent", bodyVersion: "4:d" }, "sent");
  assert.equal(draft.body, "sent and more");
  assert.equal(bodyChanged(draft), true);
  assert.equal(draft.base.version, "4:d");
});
