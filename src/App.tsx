import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { DesktopShell } from "./components/DesktopShell";
import { ServerConnection } from "./components/ServerConnection";

interface ConnectionResult {
  serverUrl: string;
  accountId: string;
  scope: string;
  encrypted: boolean;
}

type RestoreResult =
  | { status: "noSavedAccount" }
  | { status: "restored"; account: ConnectionResult }
  | { status: "needsReconnect"; serverUrl: string; message: string }
  | { status: "unavailable"; serverUrl: string | null; message: string };

export function App() {
  const [account, setAccount] = useState<ConnectionResult | null>(null);
  const [serverUrl, setServerUrl] = useState("");
  const [connectionMessage, setConnectionMessage] = useState("");
  const [restoring, setRestoring] = useState(true);

  useEffect(() => {
    let active = true;

    async function restoreAccount() {
      try {
        const saved = await invoke<RestoreResult>("restore_account");
        if (!active) return;
        if (saved.status === "restored") {
          setAccount(saved.account);
          setServerUrl(saved.account.serverUrl);
        } else if (saved.status === "needsReconnect") {
          setServerUrl(saved.serverUrl);
          setConnectionMessage(saved.message);
        } else if (saved.status === "unavailable") {
          setServerUrl(saved.serverUrl ?? "");
          setConnectionMessage(saved.message);
        }
      } catch {
        if (active) setConnectionMessage("Could not restore the saved account.");
      } finally {
        if (active) setRestoring(false);
      }
    }

    void restoreAccount();
    return () => { active = false; };
  }, []);

  if (account) return <DesktopShell />;

  return (
    <ServerConnection
      initialServerUrl={serverUrl}
      initialMessage={connectionMessage}
      restoring={restoring}
      onConnected={(connected) => { setAccount(connected); setServerUrl(connected.serverUrl); }}
    />
  );
}
