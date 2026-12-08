import assert from "node:assert/strict";
import { test } from "node:test";
import { anyUnsaved, CHANGED_ELSEWHERE, dropDraft, draftOf, editDraft, isUnsaved, saveDraft, watchDrafts } from "../src/components/noteDrafts.ts";

const note = { text: "one", version: "1" };

test("keeps no draft for unchanged text", () => {
  editDraft("a", note, "one");
  assert.equal(draftOf("a"), undefined);
});

test("saves with the version read, then with the one returned", async () => {
  const sent = [];
  const save = async (_, text, version) => {
    sent.push([text, version]);
    return { applied: true, version: String(Number(version) + 1) };
  };
  editDraft("b", note, "two");
  const first = saveDraft("b", save);
  // Typed while the first write was on its way.
  await Promise.resolve();
  editDraft("b", note, "three");
  await first;
  assert.equal(isUnsaved("b"), true);
  assert.deepEqual(await saveDraft("b", save), { text: "three", version: "3" });
  assert.deepEqual(sent, [["two", "1"], ["three", "2"]]);
  assert.equal(draftOf("b"), undefined);
});

test("keeps the text when the note changed elsewhere", async () => {
  editDraft("c", note, "mine");
  assert.equal(await saveDraft("c", async () => ({ applied: false, version: null })), null);
  assert.equal(draftOf("c").body, "mine");
  assert.equal(draftOf("c").problem, CHANGED_ELSEWHERE);
});

test("keeps the text when saving fails", async () => {
  editDraft("d", note, "mine");
  await saveDraft("d", async () => { throw "offline"; });
  assert.equal(isUnsaved("d"), true);
  assert.equal(draftOf("d").problem, "offline");
});

test("says whether any note still holds unsaved text", async () => {
  for (const id of "abcdefghij") dropDraft(id);
  let told = 0;
  watchDrafts(() => { told += 1; });
  assert.equal(anyUnsaved(), false);
  editDraft("z", note, "left behind");
  await saveDraft("z", async () => ({ applied: false, version: null }));
  assert.equal(anyUnsaved(), true);
  dropDraft("z");
  assert.equal(anyUnsaved(), false);
  assert.equal(told, 3);
});
