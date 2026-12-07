import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type FormEvent } from "react";

export function ServerConnection({ onConnected }: { onConnected: () => void }) {
  const [serverUrl, setServerUrl] = useState("");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [accepted, setAccepted] = useState(false);
  // Rust decides which addresses may use it; this only asks for the confirmation.
  const plain = /^\s*http:\/\//i.test(serverUrl);

  useEffect(() => {
    void invoke<string | null>("get_saved_server_url")
      .then((savedUrl) => {
        if (savedUrl) setServerUrl(savedUrl);
      })
      .catch(() => setMessage("Could not load the saved server address."));
  }, []);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (connecting) return;

    setConnecting(true);
    setMessage("Verifying your API token…");
    try {
      await invoke("connect_account", { url: serverUrl, token, allowPlainHttp: plain && accepted });
      setToken("");
      setMessage("Connected.");
      onConnected();
    } catch (error) {
      setMessage(typeof error === "string" ? error : "Could not connect this OpenTodo account.");
    } finally {
      setConnecting(false);
    }
  }

  return (
    <main className="setup-shell">
      <section className="setup-card" aria-labelledby="setup-title">
        <div className="setup-brand">
          <span className="setup-mark" aria-hidden="true">✓</span>
          <span>BUDDY FOR OPENTODO</span>
          <span className="setup-unofficial">UNOFFICIAL</span>
        </div>
        <header className="page-header">
          <h1 id="setup-title">Connect your OpenTodo account</h1>
          <p>Capture and plan tasks from anywhere. The full OpenTodo workspace stays in your browser.</p>
        </header>
        <form className="setup-form" onSubmit={connect}>
          <label htmlFor="server-url">OpenTodo server</label>
          <input
            id="server-url"
            type="url"
            placeholder="https://todo.example.com"
            value={serverUrl}
            onChange={(event) => { setServerUrl(event.currentTarget.value); setAccepted(false); }}
            autoComplete="url"
            spellCheck={false}
            required
          />
          {plain && (
            <label className="setup-plain">
              <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.currentTarget.checked)} />
              <span><strong>This address is not encrypted.</strong> Anyone on the same network can read your token, which gives full access to your account. Use it only on a network you trust.</span>
            </label>
          )}
          <label htmlFor="api-token">Full-access API token</label>
          <input
            id="api-token"
            type="password"
            placeholder="ot_…"
            value={token}
            onChange={(event) => setToken(event.currentTarget.value)}
            autoComplete="off"
            spellCheck={false}
            required
          />
          <p className="setup-hint">Create a full-access token in OpenTodo under Settings → Integrations → API tokens. The token is stored in your system credential manager and is never sent to the webview after connection.</p>
          <button type="submit" disabled={connecting || !token.trim() || (plain && !accepted)}>
            {connecting ? "Connecting…" : "Verify and connect"}
          </button>
        </form>
        <p className="setup-status" role="status" aria-live="polite">{message}</p>
        <footer className="setup-footer">An independent community project made because we love OpenTodo. Not affiliated with or endorsed by OpenTodo.</footer>
      </section>
    </main>
  );
}
