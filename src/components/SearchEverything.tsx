import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { foldName, type CaptureSuggestions } from "./captureSuggestions";
import { ICONS } from "./commandIcons";
import { notesShown, type NoteRow } from "./notesModel";
import { PRIORITY_HUES, type SearchResult } from "./SearchPanel";
import { dueTimeText } from "./timeFormat";

type FoundNote = { id: string; title: string; snippet: string | null; projectId: string | null; workspaceId: string | null };
type Matches = { tasks: (SearchResult & { workspaceId: string | null })[]; notes: FoundNote[] };
export type Hit = { kind: "task" | "note" | "project" | "label"; id: string };
type Row = Hit & { title: string; detail?: string; snippet?: string | null; hue?: string; color?: string | null; done?: boolean };

const GROUPS = { task: "Tasks", note: "Notes", project: "Projects and labels", label: "Projects and labels" } as const;
const PER_GROUP = 7;
const LIST_ID = "everything-results";

/** One search over tasks, note titles and text, projects, and labels. */
export function SearchEverything({ suggestions, workspace, inDefault, tasksOnly, onOpen, onClose }: {
  suggestions: CaptureSuggestions | null;
  /** The workspace shown, or null when there is only one. */
  workspace: string | null;
  inDefault: boolean;
  /** All workspaces shows tasks only, as its views do. */
  tasksOnly: boolean;
  onOpen: (hit: Hit) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Matches | null>(null);
  const [active, setActive] = useState(0);
  const [error, setError] = useState("");
  const latest = useRef(0);

  useEffect(() => {
    const request = ++latest.current;
    const wait = setTimeout(() => {
      void invoke<Matches>("look_up", { query })
        .then((matches) => {
          if (request !== latest.current) return;
          setFound(matches);
          setError("");
          setActive(0);
        })
        .catch((reason) => { if (request === latest.current) setError(String(reason)); });
    }, query ? 120 : 0);
    return () => clearTimeout(wait);
  }, [query]);

  const rows = useMemo(() => {
    const wanted = foldName(query.trim());
    if (!found || !wanted) return [];
    const projects = suggestions?.projects ?? [];
    const projectIds = new Set(projects.map((project) => project.id));
    const here = <T extends { projectId: string | null; workspaceId: string | null }>(items: T[]): T[] =>
      tasksOnly ? items : notesShown(items as unknown as NoteRow[], projectIds, workspace, inDefault) as unknown as T[];
    const named = (id: string | null) => projects.find((project) => project.id === id)?.name;
    const tasks: Row[] = here(found.tasks).slice(0, PER_GROUP).map((task) => ({
      kind: "task", id: task.id, title: task.title, done: task.completed, hue: PRIORITY_HUES[task.priority - 1],
      detail: [named(task.projectId), task.due && dueTimeText(task.due), task.completed ? "Done" : null].filter(Boolean).join(" · "),
    }));
    if (tasksOnly) return tasks;
    const notes: Row[] = here(found.notes).slice(0, PER_GROUP).map((note) => ({ kind: "note", id: note.id, title: note.title || "Untitled", snippet: note.snippet, detail: named(note.projectId) }));
    const lists: Row[] = [
      ...projects.map((item) => ({ kind: "project" as const, id: item.id, title: item.name, color: item.color, detail: "Project" })),
      ...(suggestions?.labels ?? []).map((item) => ({ kind: "label" as const, id: item.id, title: item.name, color: item.color, detail: "Label" })),
    ].filter((item) => foldName(item.title).includes(wanted)).slice(0, PER_GROUP);
    return [...tasks, ...notes, ...lists];
  }, [found, query, suggestions, workspace, inDefault, tasksOnly]);

  const current = Math.min(active, rows.length - 1);
  useEffect(() => {
    document.getElementById(`${LIST_ID}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const hint = error || (!query.trim() ? (tasksOnly ? "Search tasks in all workspaces." : "Search tasks, notes and their text, projects, and labels.")
    : !found ? "Searching…" : rows.length === 0 ? "Nothing matches." : "");

  return (
    <div className="planner-modal" role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="capture-card search-everything">
        <div className="capture-input-row">
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") onClose();
              else if (event.key === "Enter") { if (rows[current]) onOpen(rows[current]!); }
              else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                if (rows.length) setActive((current + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
              } else return;
              event.preventDefault();
              event.stopPropagation();
            }}
            placeholder="Search…"
            aria-label="Search"
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-controls={LIST_ID}
            aria-activedescendant={rows.length > 0 ? `${LIST_ID}-${current}` : undefined}
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
          />
          <kbd>Esc</kbd>
        </div>
        {hint && <p className={`search-hint${error ? " capture-inline-error" : ""}`} role="status">{hint}</p>}
        <ul className="search-results" id={LIST_ID} role="listbox" aria-label="Results" hidden={rows.length === 0}>
          {rows.map((row, index) => (
            <li key={`${row.kind}:${row.id}`} role="presentation">
              {GROUPS[row.kind] !== (rows[index - 1] && GROUPS[rows[index - 1]!.kind]) && <h3 aria-hidden="true">{GROUPS[row.kind]}</h3>}
              <button
                id={`${LIST_ID}-${index}`}
                className="search-result"
                type="button"
                role="option"
                aria-selected={index === current}
                data-completed={row.done || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(index)}
                onClick={() => onOpen(row)}
              >
                {row.kind === "note"
                  ? <svg viewBox="0 0 20 20" aria-hidden="true"><path d={"path" in ICONS.note ? ICONS.note.path : ""} /></svg>
                  : <i aria-hidden="true" data-hue={row.hue} style={row.color?.startsWith("#") ? { background: row.color } : undefined} />}
                <span>
                  {row.title}
                  {row.snippet && <em>{row.snippet}</em>}
                </span>
                {row.detail && <small>{row.detail}</small>}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
