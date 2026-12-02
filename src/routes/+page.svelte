<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";

  interface ServerHealth { status: string; version: string }
  let serverUrl = $state("");
  let message = $state("");
  let checking = $state(false);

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
</script>

<main>
  <h1>OpenTodo Desktop</h1>
  <p>Connect to your OpenTodo server to get started.</p>
  <form onsubmit={checkServer}>
    <label for="server-url">Server URL</label>
    <input id="server-url" type="url" placeholder="https://todo.example.com" bind:value={serverUrl} required autocomplete="url" />
    <button type="submit" disabled={checking}>{checking ? "Checking..." : "Check server"}</button>
  </form>
  <p role="status" aria-live="polite">{message}</p>
  <p>Sign-in and task synchronization are under development.</p>
</main>

<style>
  :global(body) { font-family: system-ui, sans-serif; margin: 0; color: #172033; background: #f7f8fb; }
  main { max-width: 40rem; margin: 10vh auto; padding: 2rem; }
  form { display: flex; flex-direction: column; gap: .75rem; align-items: flex-start; }
  input { box-sizing: border-box; width: 100%; padding: .7rem; font: inherit; }
  button { padding: .7rem 1rem; font: inherit; cursor: pointer; }
  :focus-visible { outline: 3px solid #2859ad; outline-offset: 3px; }
</style>
