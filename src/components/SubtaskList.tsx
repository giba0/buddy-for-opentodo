import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState, type RefObject } from "react";

type Subtask = { id: string; title: string; completed: boolean; due: string | null };
type Listed = { items: Subtask[]; done: number; total: number };

const CHECK = "M5.5 10.5l3 3 6-6.5";

type Props = {
  taskId: string;
  /** Focused by the `a` key of the task screen. */
  inputRef: RefObject<HTMLInputElement | null>;
  /** Opens a subtask; without it the titles are plain text. */
  onOpen?: (id: string) => void;
  onChanged: () => void;
  onProblem: (message: string) => void;
};

/** The direct subtasks of a task, and a line to add another. */
export function SubtaskList({ taskId, inputRef, onOpen, onChanged, onProblem }: Props) {
  const [listed, setListed] = useState<Listed | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setListed(await invoke<Listed>("subtasks", { taskId }));
    } catch {
      setListed({ items: [], done: 0, total: 0 });
    }
  }, [taskId]);

  useEffect(() => {
    void load();
  }, [load]);

  const fail = (reason: unknown, fallback: string) => onProblem(typeof reason === "string" ? reason : fallback);

  const add = async () => {
    const text = title.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      await invoke("add_subtask", { taskId, title: text, idempotencyKey: crypto.randomUUID() });
      setTitle("");
      await load();
      onChanged();
    } catch (reason) {
      fail(reason, "Could not add the subtask.");
    } finally {
      setBusy(false);
      // The line stays ready for the next one.
      inputRef.current?.focus();
    }
  };

  const toggle = async (item: Subtask) => {
    setBusy(true);
    try {
      const change = await invoke<{ applied: boolean }>("set_task_completed", { taskId: item.id, completed: !item.completed, expectedDue: item.due });
      if (!change.applied) onProblem("This subtask had changed elsewhere. Nothing was written.");
      await load();
      onChanged();
    } catch (reason) {
      fail(reason, "Could not update the subtask.");
    } finally {
      setBusy(false);
    }
  };

  if (!listed) return null;
  const more = listed.total - listed.items.length;
  return (
    <section className="task-subtasks" aria-label="Subtasks">
      <h3>
        Subtasks
        {listed.total > 0 && <span>{listed.done} of {listed.total}</span>}
      </h3>
      {listed.items.map((item) => (
        <div className="subtask-row" key={item.id} data-done={item.completed || undefined}>
          <button
            type="button"
            className="tray-check"
            data-hue="slate"
            data-priority="4"
            aria-label={`${item.completed ? "Reopen" : "Complete"} ${item.title}`}
            disabled={busy}
            onClick={() => void toggle(item)}
          >
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d={CHECK} /></svg>
          </button>
          {onOpen ? (
            <button type="button" className="subtask-title" onClick={() => onOpen(item.id)}>{item.title || "Untitled"}</button>
          ) : (
            <span className="subtask-title">{item.title || "Untitled"}</span>
          )}
        </div>
      ))}
      {more > 0 && <p className="subtask-more">{more} more in OpenTodo.</p>}
      <input
        ref={inputRef}
        className="subtask-add"
        value={title}
        placeholder="Add a subtask"
        aria-label="Add a subtask"
        maxLength={500}
        disabled={busy}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void add();
        }}
      />
    </section>
  );
}
