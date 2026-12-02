<script lang="ts">
  import { onMount } from "svelte";
  import { invoke } from "@tauri-apps/api/core";

  interface ServerHealth { status: string; version: string }
  interface ConnectionResult { serverUrl: string; scope: string; encrypted: boolean }
  type RestoreResult =
    | { status: "noSavedAccount" }
    | { status: "restored"; account: ConnectionResult }
    | { status: "needsReconnect"; serverUrl: string; message: string }
    | { status: "unavailable"; serverUrl: string | null; message: string };
  let serverUrl = $state("");
  let message = $state("");
  let checking = $state(false);
  let accountMessage = $state("");
  let connecting = $state(false);
  let restoring = $state(true);

  onMount(async () => {
    try {
      const saved = await invoke<RestoreResult>("restore_account");
      if (saved.status === "restored") {
        serverUrl = saved.account.serverUrl;
        accountMessage = `Connected to saved account. Scope: ${saved.account.scope}. ${saved.account.encrypted ? "Encrypted account: synchronization is not yet supported." : "Synchronization is under development."}`;
      } else if (saved.status === "needsReconnect") {
        serverUrl = saved.serverUrl;
        accountMessage = saved.message;
      } else if (saved.status === "unavailable") {
        serverUrl = saved.serverUrl ?? "";
        accountMessage = saved.message;
      }
    } catch (error) {
      accountMessage = typeof error === "string" ? error : "Could not restore the saved account.";
    } finally {
      restoring = false;
    }
  });

  async function checkServer(event: SubmitEvent) {
    event.preventDefault();
    if (checking) return;
    checking = true;
    message = "Checking server...";
    try {
      const health = await invoke<ServerHealth>("check_server", { url: serverUrl });
      message = `Server available · ${health.version}`;
    } catch (error) {
      message = typeof error === "string" ? error : "Could not check the server.";
    } finally {
      checking = false;
    }
  }
  async function connectAccount(event: SubmitEvent) {
    event.preventDefault();
    if (connecting) return;
    connecting = true;
    accountMessage = "Verifying token...";
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) {
      connecting = false;
      accountMessage = "Could not read the token field.";
      return;
    }
    const submittedToken = new FormData(form).get("token");
    if (typeof submittedToken !== "string") {
      connecting = false;
      accountMessage = "Could not read the token field.";
      return;
    }
    form.reset();
    try {
      const account = await invoke<ConnectionResult>("connect_account", { url: serverUrl, token: submittedToken });
      serverUrl = account.serverUrl;
      accountMessage = `Account connected. Token saved securely. Scope: ${account.scope}. ${account.encrypted ? "Encrypted account: synchronization is not yet supported." : "Synchronization is under development."}`;
    } catch (error) {
      accountMessage = typeof error === "string" ? error : "Could not connect the account.";
    } finally {
      connecting = false;
    }
  }
</script>

<main>
  <h1>OpenTodo Desktop</h1>
  <p>Connect to your OpenTodo server to get started.</p>
  <form onsubmit={checkServer}>
    <label for="server-url">Server URL</label>
    <input id="server-url" type="url" placeholder="https://todo.example.com" bind:value={serverUrl} required autocomplete="url" />
    <button type="submit" disabled={checking || restoring}>{checking ? "Checking..." : "Check server"}</button>
  </form>
  <p role="status" aria-live="polite">{message}</p>
  <form onsubmit={connectAccount}>
    <label for="token">API token</label>
    <input id="token" name="token" type="password" required autocomplete="off" />
    <button type="submit" disabled={connecting || restoring || !serverUrl}>{connecting ? "Verifying..." : "Verify and save token"}</button>
  </form>
  <p role="status" aria-live="polite">{accountMessage}</p>
  <p>Task synchronization is under development.</p>
</main>

<style>
  :global(body) { font-family: system-ui, sans-serif; margin: 0; color: #172033; background: #f7f8fb; }
  main { max-width: 40rem; margin: 10vh auto; padding: 2rem; }
  form { display: flex; flex-direction: column; gap: .75rem; align-items: flex-start; }
  input { box-sizing: border-box; width: 100%; padding: .7rem; font: inherit; }
  button { padding: .7rem 1rem; font: inherit; cursor: pointer; }
  :focus-visible { outline: 3px solid #2859ad; outline-offset: 3px; }
</style>
