import { invoke } from "@tauri-apps/api/core";
import { useState, type FormEvent } from "react";

export function ServerConnection() {
  const [serverUrl, setServerUrl] = useState("");
  const [message, setMessage] = useState("");
  const [connecting, setConnecting] = useState(false);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (connecting) return;

    setConnecting(true);
    setMessage("Opening your OpenTodo server…");
    try {
      await invoke("connect_server", { url: serverUrl });
    } catch (error) {
      setMessage(typeof error === "string" ? error : "Could not open this OpenTodo server.");
    } finally {
      setConnecting(false);
    }
  }

  return (
    <main className="setup-shell">
      <section className="setup-card" aria-labelledby="setup-title">
        <div className="setup-brand">
          <span className="setup-mark" aria-hidden="true">O</span>
          <span>OPENTODO DESKTOP</span>
          <span className="setup-unofficial">UNOFFICIAL</span>
        </div>
        <header className="page-header">
          <h1 id="setup-title">Connect to your OpenTodo server</h1>
          <p>Use your own server to open the full OpenTodo experience in a native desktop window.</p>
        </header>
        <form className="setup-form" onSubmit={connect}>
          <label htmlFor="server-url">Server address</label>
          <input
            id="server-url"
            type="url"
            placeholder="https://todo.example.com"
            value={serverUrl}
            onChange={(event) => setServerUrl(event.currentTarget.value)}
            autoComplete="url"
            spellCheck={false}
            required
          />
          <p className="setup-hint">Enter the HTTPS server address only. Sign-in, tasks, and synchronization stay on your OpenTodo server.</p>
          <button type="submit" disabled={connecting}>
            {connecting ? "Connecting…" : "Continue to OpenTodo"}
          </button>
        </form>
        <p className="setup-status" role="status" aria-live="polite">{message}</p>
        <footer className="setup-footer">An independent community project built because its owner loves OpenTodo. Not affiliated with or endorsed by OpenTodo.</footer>
      </section>
    </main>
  );
}
