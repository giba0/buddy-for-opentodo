<script lang="ts">
  import { onMount } from "svelte";
  import { invoke } from "@tauri-apps/api/core";

  let status = $state("Checking application status...");
  onMount(async () => {
    try {
      const result = await invoke<string>("application_status");
      status = result === "ready" ? "Application core is ready." : "Application core returned an unexpected status.";
    } catch {
      status = "Application core is unavailable.";
    }
  });
</script>

<main>
  <h1>OpenTodo Desktop</h1>
  <p role="status">{status}</p>
  <p>Server connection and task synchronization are under development.</p>
</main>

<style>
  :global(body) { font-family: system-ui, sans-serif; margin: 0; color: #172033; background: #f7f8fb; }
  main { max-width: 48rem; margin: 10vh auto; padding: 2rem; }
</style>
