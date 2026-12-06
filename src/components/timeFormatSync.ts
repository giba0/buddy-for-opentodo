import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { onTimeFormat, setTimeFormat, timeFormat, type TimeFormat } from "./timeFormat";

/** Re-renders the caller when the account's time format changes. */
export function useTimeFormat(): TimeFormat {
  return useSyncExternalStore(onTimeFormat, timeFormat);
}

/**
 * Asks the native side for the time format it keeps (no request to the
 * server), now and whenever this window is shown or focused again.
 */
export function followTimeFormat(): void {
  const read = () => {
    invoke<unknown>("time_format").then((value) => {
      if (value === "12h" || value === "24h" || value === "system") setTimeFormat(value);
    }, () => undefined);
  };
  read();
  window.addEventListener("focus", read);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) read();
  });
}
