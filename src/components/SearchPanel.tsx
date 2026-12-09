import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { CaptureSuggestions } from "./captureSuggestions";
import { MOD_KEY } from "./platform";
import { TaskView } from "./TaskView";
import { dueTimeText } from "./timeFormat";

export type SearchResult = {
  id: string;
  title: string;
  completed: boolean;
  due: string | null;
  priority: number;
  projectId: string | null;
};

type SearchPanelProps = {
  initialQuery: string;
  accountConnected: boolean;
  suggestions: CaptureSuggestions | null;
  /** The task a timer runs on. */
  timedTaskId: string | null;
  onTimerChanged: () => void;
  pinned: boolean;
  onTogglePin: () => void;
  /** Reports whether an open task has unsaved text. */
  onUnsaved: (unsaved: boolean) => void;
  onExit: (status?: string) => void;
  onDismiss: () => Promise<boolean>;
};

const LIST_ID = "task-search-results";
export const PRIORITY_HUES = ["red", "orange", "blue", "slate"];

export function SearchPanel({ initialQuery, accountConnected, suggestions, timedTaskId, onTimerChanged, pinned, onTogglePin, onUnsaved, onExit, onDismiss }: SearchPanelProps) {
  const unsavedRef = useRef(false);
  const refreshResults = useCallback(() => setLoadedAt(Date.now()), []);
  const reportUnsaved = useCallback((unsaved: boolean) => {
    unsavedRef.current = unsaved;
    onUnsaved(unsaved);
  }, [onUnsaved]);
  // Fetches the tasks again when the list was released behind an open task.
  const [generation, setGeneration] = useState(0);
  const projects = suggestions?.projects ?? [];
  const [viewing, setViewing] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const latestRequest = useRef(0);
  const [query, setQuery] = useState(initialQuery);
  const [count, setCount] = useState<number | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  /** The task just moved to the Trash, which Undo brings back. */
  const [trashed, setTrashed] = useState<string | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    if (!accountConnected) {
      setError("Connect your OpenTodo account before searching.");
      return;
    }
    // Tasks are fetched each time search opens.
    setError("");
    void invoke<number>("load_search_index")
      .then((total) => {
        setCount(total);
        setLoadedAt(Date.now());
      })
      .catch((reason: unknown) => setError(typeof reason === "string" ? reason : "Could not load your tasks."));
    return () => void invoke("clear_search_index").catch(() => undefined);
  }, [accountConnected, generation]);

  // A search has nothing to keep, so Quick Add reopens ready for a new task
  // unless a task still has unsaved text.
  useEffect(() => {
    const reset = () => {
      if (unsavedRef.current) setGeneration((current) => current + 1);
      else onExit();
    };
    window.addEventListener("buddy-for-opentodo-activate-capture", reset);
    return () => window.removeEventListener("buddy-for-opentodo-activate-capture", reset);
  }, [onExit]);

  useEffect(() => {
    const request = ++latestRequest.current;
    void invoke<SearchResult[]>("search_tasks", { query })
      .then((found) => {
        if (request !== latestRequest.current) return;
        setResults(found);
        setActiveIndex(0);
      })
      .catch((reason: unknown) => setError(typeof reason === "string" ? reason : "Could not search."));
  }, [loadedAt, query]);

  useEffect(() => {
    if (viewing !== null) return;
    inputRef.current?.focus();
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onExit();
      void onDismiss();
    };
    window.addEventListener("keydown", handleEscape, true);
    return () => window.removeEventListener("keydown", handleEscape, true);
  }, [onDismiss, onExit, viewing]);

  useEffect(() => {
    document.getElementById(`${LIST_ID}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  async function openInWeb(taskId: string) {
    try {
      await invoke("open_task_in_pwa", { taskId });
      onExit();
      await onDismiss();
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not open the task.");
    }
  }

  async function toggleTimer(task: SearchResult) {
    const running = task.id !== timedTaskId;
    // A finished task is not offered a new timer.
    if (running && task.completed) return;
    try {
      await invoke("set_task_timer", { taskId: task.id, running });
      setError("");
      setNotice(running ? `Timer started on “${task.title}”.` : "Timer stopped.");
      onTimerChanged();
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not switch the timer.");
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Backspace" && query === "") {
      event.preventDefault();
      onExit();
      return;
    }
    if (results.length === 0) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "t") {
      event.preventDefault();
      void toggleTimer(results[Math.min(activeIndex, results.length - 1)]!);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index + (event.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const { id } = results[Math.min(activeIndex, results.length - 1)]!;
      if (event.metaKey || event.ctrlKey) void openInWeb(id);
      else setViewing(id);
    }
  }

  const hint = error || notice
    || (count === null ? "Loading your tasks…"
      : !query.trim() ? `Type to search ${count.toLocaleString("en")} ${count === 1 ? "task" : "tasks"}.`
        : results.length === 0 ? "No task matches." : "");

  if (viewing !== null) {
    return (
      <TaskView
        taskId={viewing}
        suggestions={suggestions}
        pinned={pinned}
        onTogglePin={onTogglePin}
        onUnsaved={reportUnsaved}
        onBack={() => { setViewing(null); onTimerChanged(); }}
        onChanged={refreshResults}
        onDeleted={(id, count) => {
          setViewing(null);
          setTrashed(id);
          setNotice(count > 1 ? `Task and ${count - 1} ${count === 2 ? "subtask" : "subtasks"} moved to the Trash.` : "Task moved to the Trash.");
          refreshResults();
          onTimerChanged();
        }}
        onOpenInWeb={(taskId) => void openInWeb(taskId)}
        onDismiss={() => { onExit(); void onDismiss(); }}
      />
    );
  }

  return (
    <>
      <div className="capture-input-row">
        <span className="capture-mode-badge">Find</span>
        <div className="capture-input-wrap">
          <input
            ref={inputRef}
            className="note-title-input"
            value={query}
            onChange={(event) => { setNotice(""); setTrashed(null); setQuery(event.currentTarget.value); }}
            onKeyDown={handleKeyDown}
            placeholder="Search tasks…"
            aria-label="Search tasks"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={results.length > 0}
            aria-controls={LIST_ID}
            aria-activedescendant={results.length > 0 ? `${LIST_ID}-${activeIndex}` : undefined}
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
          />
        </div>
        <button className="capture-icon-button" type="button" onClick={() => { onExit(); void onDismiss(); }} aria-label="Close Quick Add" title="Close (Escape)">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg>
        </button>
      </div>

      {hint && (
        <p className={`search-hint${error ? " capture-inline-error" : ""}`} role="status">
          {hint}
          {trashed && notice && !error && (
            <button
              type="button"
              className="search-undo"
              onClick={() => {
                const id = trashed;
                setTrashed(null);
                setNotice("");
                invoke("restore_task", { taskId: id })
                  .then(() => { setNotice("Task restored."); refreshResults(); })
                  .catch(() => setError("Could not restore the task."));
              }}
            >
              Undo
            </button>
          )}
        </p>
      )}
      <ul className="search-results" id={LIST_ID} role="listbox" aria-label="Matching tasks" hidden={results.length === 0}>
        {results.map((result, index) => (
          <li key={result.id} role="presentation" className="search-row">
            <button
              id={`${LIST_ID}-${index}`}
              className="search-result"
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              data-completed={result.completed || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => setViewing(result.id)}
            >
              <i aria-hidden="true" data-hue={PRIORITY_HUES[result.priority - 1]} />
              <span>{result.title}</span>
              <small>
                {[result.id === timedTaskId ? "● Timing" : null, projects.find((project) => project.id === result.projectId)?.name, result.due && dueTimeText(result.due), result.completed ? "Done" : null]
                  .filter(Boolean).join(" · ")}
              </small>
            </button>
            {(!result.completed || result.id === timedTaskId) && (
              <button
                type="button"
                className="search-play"
                data-timed={result.id === timedTaskId || undefined}
                data-active={index === activeIndex || undefined}
                aria-label={result.id === timedTaskId ? `Stop the timer on ${result.title}` : `Start a timer on ${result.title}`}
                title={`${result.id === timedTaskId ? "Stop" : "Start"} timer (${MOD_KEY}T)`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => void toggleTimer(result)}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d={result.id === timedTaskId ? "M6.500 6.500h7v7h-7z" : "M7.500 5.500 14 10l-6.500 4.500Z"} /></svg>
              </button>
            )}
          </li>
        ))}
      </ul>

      <footer className="capture-footer">
        <button className="note-footer-button" type="button" onClick={() => onExit()}>Back to new task</button>
        <span className="capture-spacer" />
        <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>T</kbd> Timer</span>
        <span className="capture-key-help"><kbd>Enter</kbd> View</span>
        <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>Enter</kbd> Open in web</span>
        <span className="capture-key-help"><kbd>Esc</kbd> Close</span>
      </footer>
    </>
  );
}
