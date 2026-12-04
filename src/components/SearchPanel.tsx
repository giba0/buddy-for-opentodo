import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { CaptureProject } from "./captureSuggestions";

type SearchResult = {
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
  projects: readonly CaptureProject[];
  onExit: (status?: string) => void;
  onDismiss: () => Promise<boolean>;
};

const LIST_ID = "task-search-results";
const PRIORITY_HUES = ["red", "orange", "blue", "slate"];

export function SearchPanel({ initialQuery, accountConnected, projects, onExit, onDismiss }: SearchPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const latestRequest = useRef(0);
  const [query, setQuery] = useState(initialQuery);
  const [count, setCount] = useState<number | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState("");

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
  }, [accountConnected]);

  // A search has nothing to keep, so Quick Add always reopens ready for a new task.
  useEffect(() => {
    const reset = () => onExit();
    window.addEventListener("opentodo-desktop-activate-capture", reset);
    return () => window.removeEventListener("opentodo-desktop-activate-capture", reset);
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
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onExit();
      void onDismiss();
    };
    window.addEventListener("keydown", handleEscape, true);
    return () => window.removeEventListener("keydown", handleEscape, true);
  }, [onDismiss, onExit]);

  useEffect(() => {
    document.getElementById(`${LIST_ID}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  async function open(result: SearchResult) {
    try {
      await invoke("open_task_in_pwa", { taskId: result.id });
      onExit();
      await onDismiss();
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not open the task.");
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
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index + (event.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      void open(results[Math.min(activeIndex, results.length - 1)]!);
    }
  }

  const hint = error
    || (count === null ? "Loading your tasks…"
      : !query.trim() ? `Type to search ${count.toLocaleString("en")} ${count === 1 ? "task" : "tasks"}.`
        : results.length === 0 ? "No task matches." : "");

  return (
    <>
      <div className="capture-input-row">
        <span className="capture-mode-badge">Find</span>
        <div className="capture-input-wrap">
          <input
            ref={inputRef}
            className="note-title-input"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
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

      {hint && <p className={`search-hint${error ? " capture-inline-error" : ""}`} role="status">{hint}</p>}
      <ul className="search-results" id={LIST_ID} role="listbox" aria-label="Matching tasks" hidden={results.length === 0}>
        {results.map((result, index) => (
          <li key={result.id} role="presentation">
            <button
              id={`${LIST_ID}-${index}`}
              className="search-result"
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              data-completed={result.completed || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => void open(result)}
            >
              <i aria-hidden="true" data-hue={PRIORITY_HUES[result.priority - 1]} />
              <span>{result.title}</span>
              <small>
                {[projects.find((project) => project.id === result.projectId)?.name, result.due, result.completed ? "Done" : null]
                  .filter(Boolean).join(" · ")}
              </small>
            </button>
          </li>
        ))}
      </ul>

      <footer className="capture-footer">
        <button className="note-footer-button" type="button" onClick={() => onExit()}>Back to new task</button>
        <span className="capture-spacer" />
        <span className="capture-key-help"><kbd>↑</kbd><kbd>↓</kbd> Select</span>
        <span className="capture-key-help"><kbd>Enter</kbd> Open</span>
        <span className="capture-key-help"><kbd>Esc</kbd> Close</span>
      </footer>
    </>
  );
}
