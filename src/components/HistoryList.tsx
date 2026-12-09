import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { instantText } from "./timeFormat";

type Entry = { at: number | null; who: string; lines: string[] };
type History = { entries: Entry[]; more: boolean };

function when(ms: number | null): string {
  if (ms === null) return "";
  const day = new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${day}, ${instantText(ms)}`;
}

/** What changed in a task or a note, read from the server only when asked for. */
export function HistoryList({ entity = "task", id }: { entity?: "task" | "note"; id: string }) {
  const [history, setHistory] = useState<History | null>(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");

  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (history) return;
    setState("loading");
    try {
      setHistory(await invoke<History>(entity === "note" ? "note_history" : "task_history", entity === "note" ? { noteId: id } : { taskId: id }));
      setState("idle");
    } catch {
      setState("failed");
    }
  };

  return (
    <section className="task-history" aria-label="History">
      <button type="button" className="history-toggle" aria-expanded={open} onClick={() => void toggle()}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> History
      </button>
      {open && state === "loading" && <p className="history-note" role="status">Loading…</p>}
      {open && state === "failed" && (
        <p className="history-note" role="status">
          Could not read the history.{" "}
          <button type="button" className="history-retry" onClick={() => { setOpen(false); void toggle(); }}>Try again</button>
        </p>
      )}
      {open && history && (
        history.entries.length === 0 ? (
          <p className="history-note">No changes recorded.</p>
        ) : (
          <ol className="history-list">
            {history.entries.map((entry, index) => (
              <li key={`${entry.at}:${index}`}>
                <div className="history-head">
                  <strong>{entry.who}</strong>
                  <small>{when(entry.at)}</small>
                </div>
                {entry.lines.map((line, row) => <p key={row}>{line}</p>)}
              </li>
            ))}
          </ol>
        )
      )}
      {open && history?.more && <p className="history-note">Older changes are in OpenTodo.</p>}
    </section>
  );
}
