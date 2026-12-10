import assert from "node:assert/strict";
import test from "node:test";
import { lastUsedText, scopeText } from "../src/components/tokenModel.ts";

const now = Date.UTC(2026, 11, 10, 12, 0);

test("when a token was last used reads in words", () => {
  assert.equal(lastUsedText(null, now), "Never used");
  assert.equal(lastUsedText(now - 30_000, now), "Used just now");
  assert.equal(lastUsedText(now - 5 * 60_000, now), "Used 5 minutes ago");
  assert.equal(lastUsedText(now - 3 * 3_600_000, now), "Used 3 hours ago");
  assert.equal(lastUsedText(now - 86_400_000, now), "Used 1 day ago");
});

test("a scope reads as what it allows", () => {
  assert.equal(scopeText("read"), "Read only");
  assert.equal(scopeText("agent"), "Assistant");
  assert.equal(scopeText("future"), "future");
});
