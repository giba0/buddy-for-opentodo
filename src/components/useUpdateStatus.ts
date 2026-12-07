import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";

export type UpdateStatus = { current: string; available: string | null; enabled: boolean; canInstall: boolean };

/** What Buddy knows about newer releases, read again when the window gets focus. */
export function useUpdateStatus() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const refresh = useCallback(() => {
    void invoke<UpdateStatus>("get_update_status").then(setStatus).catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  return [status, setStatus] as const;
}
