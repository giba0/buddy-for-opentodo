import { invoke } from "@tauri-apps/api/core";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { CaptureSuggestions } from "./captureSuggestions";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { MOD_KEY } from "./platform";

type TaskDetail = {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  due: string | null;
  deadline: string | null;
  priority: number;
  projectId: string | null;
  labelIds: string[];
  recurrence: string | null;
};

type TaskViewProps = {
  taskId: string;
  suggestions: CaptureSuggestions | null;
  onBack: () => void;
  onChanged: () => void;
  onOpenInWeb: (taskId: string) => void;
  onDismiss: () => void;
};

const PRIORITY_HUES = ["red", "orange", "blue", "slate"];

export function TaskView({ taskId, suggestions, onBack, onChanged, onOpenInWeb, onDismiss }: TaskViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MarkdownEditorHandle>(null);
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    rootRef.current?.focus();
    let current = true;
    void invoke<TaskDetail>("get_task", { taskId })
      .then((loaded) => { if (current) setTask(loaded); })
      .catch((reason: unknown) => { if (current) setError(typeof reason === "string" ? reason : "Could not load the task."); });
    return () => { current = false; };
  }, [taskId]);

  const toggleCompleted = useCallback(async () => {
    if (!task || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const change = await invoke<{ applied: boolean; task: TaskDetail }>("set_task_completed", {
        taskId: task.id,
        completed: !task.completed,
        expectedDue: task.due,
      });
      setTask(change.task);
      onChanged();
      if (!change.applied) setMessage("This task had changed elsewhere. Nothing was written; here is how it is now.");
      else if (change.task.completed) setMessage("Task completed.");
      else if (task.completed) setMessage("Task reopened.");
      else setMessage(`Completed this occurrence. Next: ${change.task.due ?? "no date"}.`);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not update the task.");
    } finally {
      setBusy(false);
      rootRef.current?.focus();
    }
  }, [busy, onChanged, task]);

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (event.key === "Escape") onBack();
      else if (command && key === "d") void toggleCompleted();
      else if (command && key === "o") onOpenInWeb(taskId);
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onBack, onOpenInWeb, taskId, toggleCompleted]);

  const project = suggestions?.projects.find((candidate) => candidate.id === task?.projectId);
  const labels = suggestions?.labels.filter((label) => task?.labelIds.includes(label.id)) ?? [];

  return (
    <div className="task-view" ref={rootRef} tabIndex={-1}>
      <div className="capture-input-row">
        <button className="capture-icon-button" type="button" onClick={onBack} aria-label="Back to results" title="Back (Escape)">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l-5 5 5 5" /></svg>
        </button>
        <h1 className="task-view-title" data-completed={task?.completed || undefined}>{task?.title ?? "Loading task…"}</h1>
        <button className="capture-icon-button" type="button" onClick={onDismiss} aria-label="Close Quick Add">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg>
        </button>
      </div>

      {task && (
        <div className="task-view-details">
          {task.completed && <span className="capture-chip" data-hue="green">Done</span>}
          {task.priority < 4 && <span className="capture-chip" data-hue={PRIORITY_HUES[task.priority - 1]}>p{task.priority}</span>}
          {task.due && <span className="capture-chip" data-hue="violet">{task.due}</span>}
          {task.deadline && <span className="capture-chip" data-hue="red">Deadline {task.deadline}</span>}
          {task.recurrence && <span className="capture-chip" data-hue="teal">{task.recurrence}</span>}
          {project && <span className="capture-chip" data-hue="slate">#{project.name}</span>}
          {labels.map((label) => <span className="capture-chip" data-hue="cyan" key={label.id}>@{label.name}</span>)}
        </div>
      )}

      {task?.description.trim() ? (
        <div className="task-view-description">
          <Suspense fallback={null}>
            <MarkdownEditor
              key={task.description}
              handle={editorRef}
              label="Task description"
              autoFocus={false}
              resolveImage={() => undefined}
              value={task.description}
              readOnly
              onChange={() => undefined}
              onSave={() => undefined}
            />
          </Suspense>
        </div>
      ) : task && <p className="search-hint">No description.</p>}

      {(error || message) && <p className={`search-hint${error ? " capture-inline-error" : ""}`} role="status">{error || message}</p>}

      <footer className="capture-footer">
        <button className="note-footer-button" type="button" disabled={!task || busy} onClick={() => void toggleCompleted()}>
          {task?.completed ? "Reopen" : "Complete"} <kbd>{MOD_KEY}D</kbd>
        </button>
        <button className="note-footer-button" type="button" onClick={() => onOpenInWeb(taskId)}>
          Open in OpenTodo <kbd>{MOD_KEY}O</kbd>
        </button>
        <span className="capture-spacer" />
        <span className="capture-key-help"><kbd>Esc</kbd> Back</span>
      </footer>
    </div>
  );
}
