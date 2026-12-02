import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type FormEvent } from "react";

interface ServerHealth {
  status: string;
  version: string;
}

interface ConnectionResult {
  serverUrl: string;
  scope: string;
  encrypted: boolean;
}

type RestoreResult =
  | { status: "noSavedAccount" }
  | { status: "restored"; account: ConnectionResult }
  | { status: "needsReconnect"; serverUrl: string; message: string }
  | { status: "unavailable"; serverUrl: string | null; message: string };

function errorMessage(error: unknown, fallback: string): string {
  return typeof error === "string" ? error : fallback;
}

function accountStatus(account: ConnectionResult, prefix: string): string {
  const supportMessage = account.encrypted
    ? "Encrypted accounts are not supported for synchronization yet."
    : "Task synchronization is under development.";

  return `${prefix} Scope: ${account.scope}. ${supportMessage}`;
}

export function App() {
  const [serverUrl, setServerUrl] = useState("");
  const [serverMessage, setServerMessage] = useState("");
  const [accountMessage, setAccountMessage] = useState("");
  const [checking, setChecking] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const tokenForm = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let active = true;

    async function restoreAccount() {
      try {
        const saved = await invoke<RestoreResult>("restore_account");
        if (!active) return;

        if (saved.status === "restored") {
          setServerUrl(saved.account.serverUrl);
          setAccountMessage(accountStatus(saved.account, "Connected to saved account."));
        } else if (saved.status === "needsReconnect") {
          setServerUrl(saved.serverUrl);
          setAccountMessage(saved.message);
        } else if (saved.status === "unavailable") {
          setServerUrl(saved.serverUrl ?? "");
          setAccountMessage(saved.message);
        }
      } catch (error) {
        if (active) {
          setAccountMessage(errorMessage(error, "Could not restore the saved account."));
        }
      } finally {
        if (active) setRestoring(false);
      }
    }

    void restoreAccount();
    return () => {
      active = false;
    };
  }, []);

  async function checkServer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checking) return;

    setChecking(true);
    setServerMessage("Checking server...");
    try {
      const health = await invoke<ServerHealth>("check_server", { url: serverUrl });
      setServerMessage(`Server available · ${health.version}`);
    } catch (error) {
      setServerMessage(errorMessage(error, "Could not check the server."));
    } finally {
      setChecking(false);
    }
  }

  async function connectAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (connecting) return;

    const form = tokenForm.current;
    if (!form) {
      setAccountMessage("Could not read the token field.");
      return;
    }

    const submittedToken = new FormData(form).get("token");
    if (typeof submittedToken !== "string") {
      setAccountMessage("Could not read the token field.");
      return;
    }

    form.reset();
    setConnecting(true);
    setAccountMessage("Verifying token...");

    try {
      const account = await invoke<ConnectionResult>("connect_account", {
        url: serverUrl,
        token: submittedToken,
      });
      setServerUrl(account.serverUrl);
      setAccountMessage(accountStatus(account, "Account connected. Token saved securely."));
    } catch (error) {
      setAccountMessage(errorMessage(error, "Could not connect the account."));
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
        <input
          id="server-url"
          type="url"
          placeholder="https://todo.example.com"
          value={serverUrl}
          onChange={(event) => setServerUrl(event.currentTarget.value)}
          required
          autoComplete="url"
        />
        <button type="submit" disabled={checking || restoring}>
          {checking ? "Checking..." : "Check server"}
        </button>
      </form>
      <p className="status" role="status" aria-live="polite">{serverMessage}</p>

      <form className="form" ref={tokenForm} onSubmit={connectAccount}>
        <label htmlFor="token">API token</label>
        <input id="token" name="token" type="password" required autoComplete="off" />
        <button type="submit" disabled={connecting || restoring || !serverUrl}>
          {connecting ? "Verifying..." : "Verify and save token"}
        </button>
      </form>
      <p className="status" role="status" aria-live="polite">{accountMessage}</p>
    </main>
  );
}
