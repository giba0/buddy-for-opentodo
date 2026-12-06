import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { CaptureSuggestions } from "./captureSuggestions";
import { PRIORITY_HUES, type SearchResult } from "./SearchPanel";
import { dueTimeText } from "./timeFormat";

export const TIMER_MATCHES_ID = "timer-matches";
const MAX_MATCHES = 5;
const NONE: SearchResult[] = [];

/** Open tasks matching what is being typed after `>t`. */
export function useTimerMatches(active: boolean, query: string): SearchResult[] {
  const [activation, setActivation] = useState(0);
  const [loadedAt, setLoadedAt] = useState(0);
  const [found, setFound] = useState<{ query: string; results: SearchResult[] }>({ query: "", results: NONE });

  useEffect(() => {
    if (!active) return;
    // Closing Quick Add releases the list, so it is read again on return.
    const again = () => setActivation((current) => current + 1);
    window.addEventListener("buddy-for-opentodo-activate-capture", again);
    return () => {
      window.removeEventListener("buddy-for-opentodo-activate-capture", again);
      setLoadedAt(0);
      setFound({ query: "", results: NONE });
      void invoke("clear_search_index").catch(() => undefined);
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    // Without the list, `>t` still adds a new task.
    void invoke("load_search_index").then(() => setLoadedAt(Date.now())).catch(() => undefined);
  }, [activation, active]);

  const wanted = active && loadedAt > 0 && query.trim().length >= 2 ? query.trim() : "";

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    void invoke<SearchResult[]>("search_tasks", { query: wanted })
      .then((results) => {
        if (current) setFound({ query: wanted, results: results.filter((result) => !result.completed).slice(0, MAX_MATCHES) });
      })
      .catch(() => {
        if (current) setFound({ query: wanted, results: NONE });
      });
    return () => { current = false; };
  }, [loadedAt, wanted]);

  // Matches of an earlier line are never offered for the present one.
  return wanted && found.query === wanted ? found.results : NONE;
}

export function TimerMatches({ line, matches, activeIndex, suggestions, onActivate, onAdd, onStart }: {
  line: string;
  matches: SearchResult[];
  /** -1 stands for adding the line as a new task. */
  activeIndex: number;
  suggestions: CaptureSuggestions | null;
  onActivate: (index: number) => void;
  onAdd: () => void;
  onStart: (task: SearchResult) => void;
}) {
  const row = (index: number) => ({
    id: `${TIMER_MATCHES_ID}-${index + 1}`,
    className: "search-result",
    type: "button" as const,
    role: "option",
    "aria-selected": index === activeIndex,
    onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
    onMouseMove: () => onActivate(index),
  });
  return (
    <ul className="search-results timer-matches" id={TIMER_MATCHES_ID} role="listbox" aria-label="Start a timer on">
      <li role="presentation">
        <button {...row(-1)} onClick={onAdd}>
          <b aria-hidden="true">+</b>
          <span>New task “{line.trim()}”</span>
          <small>Add and start</small>
        </button>
      </li>
      {matches.map((task, index) => (
        <li key={task.id} role="presentation">
          <button {...row(index)} onClick={() => onStart(task)}>
            <i aria-hidden="true" data-hue={PRIORITY_HUES[task.priority - 1]} />
            <span>{task.title}</span>
            <small>{[suggestions?.projects.find((project) => project.id === task.projectId)?.name, task.due && dueTimeText(task.due)].filter(Boolean).join(" · ")}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}
