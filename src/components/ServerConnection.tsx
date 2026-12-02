import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type FormEvent } from "react";

interface ServerHealth {
  status: string;
  version: string;
}

interface ConnectionResult {
  serverUrl: string;
  accountId: string;
  scope: string;
  encrypted: boolean;
}

export function ServerConnection({
  initialServerUrl,
  initialMessage,
  restoring,
  onConnected,
}: {
  initialServerUrl: string;
  initialMessage: string;
  restoring: boolean;
  onConnected: (account: ConnectionResult) => void;
}) {
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [serverMessage, setServerMessage] = useState("");
  const [accountMessage, setAccountMessage] = useState(initialMessage);
  const [checking, setChecking] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const tokenForm = useRef<HTMLFormElement>(null);

  useEffect(() => setServerUrl(initialServerUrl), [initialServerUrl]);
  useEffect(() => setAccountMessage(initialMessage), [initialMessage]);

  async function checkServer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checking) return;
    setChecking(true);
    setServerMessage("Checking server...");
    try {
      const health = await invoke<ServerHealth>("check_server", { url: serverUrl });
      setServerMessage(`Server available · ${health.version}`);
    } catch (error) {
      setServerMessage(typeof error === "string" ? error : "Could not check the server.");
    } finally {
      setChecking(false);
    }
  }

  async function connectAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (connecting) return;
    const form = tokenForm.current;
    if (!form) return;
    const submittedToken = new FormData(form).get("token");
    if (typeof submittedToken !== "string") return;
    form.reset();
    setConnecting(true);
    setAccountMessage("Verifying token...");
    try {
      const connected = await invoke<ConnectionResult>("connect_account", { url: serverUrl, token: submittedToken });
      onConnected(connected);
    } catch (error) {
      setAccountMessage(typeof error === "string" ? error : "Could not connect the account.");
    } finally {
      setConnecting(false);
    }
  }

  return (
    <main className="connection-panel">
      <header className="page-header">
        <h1>Connect to your OpenTodo server</h1>
        <p>Enter your server address and API token to get started.</p>
      </header>
      <form className="form" onSubmit={checkServer}>
        <label htmlFor="server-url">Server URL</label>
        <input id="server-url" type="url" placeholder="https://todo.example.com" value={serverUrl} onChange={(event) => setServerUrl(event.currentTarget.value)} required autoComplete="url" />
        <button type="submit" disabled={checking || restoring}>{checking ? "Checking..." : "Check server"}</button>
      </form>
      <p className="status" role="status" aria-live="polite">{serverMessage}</p>
      <form className="form" ref={tokenForm} onSubmit={connectAccount}>
        <label htmlFor="token">API token</label>
        <input id="token" name="token" type="password" required autoComplete="off" />
        <button type="submit" disabled={connecting || restoring || !serverUrl}>{connecting ? "Verifying..." : "Verify and save token"}</button>
      </form>
      <p className="status" role="status" aria-live="polite">{restoring ? "Restoring the saved account…" : accountMessage}</p>
    </main>
  );
}
