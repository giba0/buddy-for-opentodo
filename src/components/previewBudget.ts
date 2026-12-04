// OpenTodo allows 60 Quick Add parse requests a minute per account. Previews stay
// below that so task creation and the user's other clients keep some headroom.
export const PREVIEW_DEBOUNCE_MS = 200;
export const PREVIEWS_PER_WINDOW = 50;
export const PREVIEW_WINDOW_MS = 60_000;
export const RATE_LIMIT_COOLDOWN_MS = 10_000;

export function createPreviewBudget() {
  let starts: number[] = [];
  let blockedUntil = 0;

  return {
    /** How long to wait, from `now`, before the next preview may start. */
    delay(now: number): number {
      starts = starts.filter((start) => now - start < PREVIEW_WINDOW_MS);
      const windowWait = starts.length < PREVIEWS_PER_WINDOW ? 0 : starts[0]! + PREVIEW_WINDOW_MS - now;
      return Math.max(PREVIEW_DEBOUNCE_MS, windowWait, blockedUntil - now);
    },
    record(now: number): void {
      starts.push(now);
    },
    /** The server refused a preview for exceeding its limit. */
    coolDown(now: number): void {
      blockedUntil = now + RATE_LIMIT_COOLDOWN_MS;
    },
  };
}
