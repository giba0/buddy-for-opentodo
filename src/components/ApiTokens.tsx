import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { lastUsedText, scopeText } from "./tokenModel";

type Token = { id: string; name: string; scope: string; createdAt: number | null; lastUsedAt: number | null; current: boolean };

/** The account's API tokens, read from the server only when asked for, with a way to revoke one. */
export function ApiTokens() {
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setState("loading");
    setError("");
    try {
      setTokens(await invoke<Token[]>("list_api_tokens"));
      setState("idle");
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not read the tokens.");
      setState("failed");
    }
  };

  const revoke = async (token: Token) => {
    setBusy(true);
    try {
      await invoke("revoke_api_token", { tokenId: token.id });
      setTokens((current) => current?.filter((item) => item.id !== token.id) ?? null);
      setConfirming(null);
      setError("");
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not revoke the token.");
    } finally {
      setBusy(false);
    }
  };

  const now = Date.now();
  return (
    <section className="shortcut-setting api-tokens" aria-labelledby="tokens-title">
      <div>
        <h2 id="tokens-title">API tokens</h2>
        <p>See what has access to your account, and revoke what you no longer use. New tokens are created in OpenTodo.</p>
        {error && <p className="capture-inline-error" role="alert">{error}</p>}
        {tokens && (
          tokens.length === 0 ? <p>No tokens.</p> : (
            <ul className="token-list">
              {tokens.map((token) => (
                <li key={token.id} data-current={token.current || undefined}>
                  <div>
                    <strong>{token.name}</strong>
                    <small>{[scopeText(token.scope), token.current ? "This app" : null, lastUsedText(token.lastUsedAt, now)].filter(Boolean).join(" · ")}</small>
                  </div>
                  {token.current ? null : confirming === token.id ? (
                    <span className="settings-actions">
                      <button type="button" className="settings-danger" disabled={busy} onClick={() => void revoke(token)}>Revoke</button>
                      <button type="button" disabled={busy} onClick={() => setConfirming(null)}>Cancel</button>
                    </span>
                  ) : (
                    <span className="settings-actions"><button type="button" onClick={() => setConfirming(token.id)}>Revoke…</button></span>
                  )}
                </li>
              ))}
            </ul>
          )
        )}
      </div>
      <div className="settings-actions">
        <button type="button" disabled={state === "loading"} onClick={() => void load()}>
          {state === "loading" ? "Loading…" : tokens ? "Refresh" : "Show tokens"}
        </button>
      </div>
    </section>
  );
}
