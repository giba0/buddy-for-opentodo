import assert from "node:assert/strict";
import test from "node:test";
import { recordedSeconds, recordingFormat, withDictation } from "../src/components/dictationModel.ts";

test("the first supported recording format is chosen", () => {
  assert.equal(recordingFormat(() => true), "audio/webm;codecs=opus");
  assert.equal(recordingFormat((type) => type === "audio/mp4"), "audio/mp4");
  assert.equal(recordingFormat(() => false), null);
});

test("a recording lasts one to sixty whole seconds", () => {
  assert.equal(recordedSeconds(0), 1);
  assert.equal(recordedSeconds(1200), 2);
  assert.equal(recordedSeconds(90_000), 60);
});

test("dictated words follow what is already written", () => {
  assert.equal(withDictation("", " Call Ana "), "Call Ana");
  assert.equal(withDictation("Call Ana ", "tomorrow at 9"), "Call Ana tomorrow at 9");
  assert.equal(withDictation("keep", "  "), "keep");
});
