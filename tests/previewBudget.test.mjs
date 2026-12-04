import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPreviewBudget,
  PREVIEW_DEBOUNCE_MS,
  PREVIEW_WINDOW_MS,
  PREVIEWS_PER_WINDOW,
  RATE_LIMIT_COOLDOWN_MS,
} from "../src/components/previewBudget.ts";

test("waits only for the typing pause while under the limit", () => {
  const budget = createPreviewBudget();
  for (let index = 0; index < PREVIEWS_PER_WINDOW - 1; index += 1) budget.record(index);
  assert.equal(budget.delay(1_000), PREVIEW_DEBOUNCE_MS);
});

test("waits for the oldest preview to leave a full window", () => {
  const budget = createPreviewBudget();
  for (let index = 0; index < PREVIEWS_PER_WINDOW; index += 1) budget.record(index * 100);
  assert.equal(budget.delay(10_000), PREVIEW_WINDOW_MS - 10_000);
  assert.equal(budget.delay(PREVIEW_WINDOW_MS), PREVIEW_DEBOUNCE_MS);
});

test("pauses after the server reports its rate limit", () => {
  const budget = createPreviewBudget();
  budget.coolDown(5_000);
  assert.equal(budget.delay(5_000), RATE_LIMIT_COOLDOWN_MS);
  assert.equal(budget.delay(5_000 + RATE_LIMIT_COOLDOWN_MS), PREVIEW_DEBOUNCE_MS);
});
