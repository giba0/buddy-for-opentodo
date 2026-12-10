import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { PRIORITY_HUES, type SearchResult } from "./SearchPanel";
import type { CaptureSuggestions } from "./captureSuggestions";
import { dueTimeText } from "./timeFormat";

type FoundNote = { id: string; title: string; projectId: string | null };
type Matches = { tasks: SearchResult[]; notes: FoundNote[] };
type Target = { kind: "task" | "note"; id: string; title: string };
type Row = Target & { detail: string; hue?: string };

const LIST_ID = "append-results";
const PER_GROUP = 6;

/** Adds a line at the end of a note, or of a task's note, without opening it. */
export function AppendPanel({ initialQuery, accountConnected, suggestions, onExit, onDismiss }: {
  initialQuery: string;
  accountConnected: boolean;
  suggestions: CaptureSuggestions | null;
  onExit: (status?: string) => void;
  onDismiss: () => Promise<boolean>;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [found, setFound] = useState<Matches | null>(null);
  const [active, setActive] = useState(0);
  const [target, setTarget] = useState<Target | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const latest = useRef(0);
  const appendId = useRef(crypto.randomUUID());
  const added = useRef(false);

  useEffect(() => { inputRef.current?.focus(); }, [target]);

  useEffect(() => {
    if (!accountConnected || target) return;
    const request = ++latest.current;
    const wait = setTimeout(() => {
      void invoke<Matches>("look_up", { query })
        .then((matches) => {
          if (request !== latest.current) return;
          setFound(matches);
          setError("");
          setActive(0);
        })
        .catch((reason) => { if (request === latest.current) setError(typeof reason === "string" ? reason : "Could not search."); });
    }, query ? 120 : 0);
    return () => clearTimeout(wait);
  }, [accountConnected, query, target]);

  const projects = suggestions?.projects ?? [];
  const named = (id: string | null) => projects.find((project) => project.id === id)?.name;
  const rows: Row[] = !found || !query.trim() ? [] : [
    ...found.tasks.filter((task) => !task.completed).slice(0, PER_GROUP).map((task): Row => ({
      kind: "task", id: task.id, title: task.title, hue: PRIORITY_HUES[task.priority - 1],
      detail: ["Task", named(task.projectId), task.due && dueTimeText(task.due)].filter(Boolean).join(" · "),
    })),
    ...found.notes.slice(0, PER_GROUP).map((note): Row => ({
      kind: "note", id: note.id, title: note.title || "Untitled", detail: ["Note", named(note.projectId)].filter(Boolean).join(" · "),
    })),
  ];
  const current = Math.min(active, rows.length - 1);

  useEffect(() => {
    document.getElementById(`${LIST_ID}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // Once a line is in, Esc is "done"; before that it steps back to the choice.
      if (target && !added.current) {
        setTarget(null);
        setNotice("");
        return;
      }
      onExit();
      void onDismiss();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [onDismiss, onExit, target]);

  async function add() {
    if (!target || busy || !text.trim()) return;
    setBusy(true);
    try {
      await invoke("append_text", { ownerKind: target.kind, ownerId: target.id, text: text.trim(), appendId: appendId.current });
      appendId.current = crypto.randomUUID();
      added.current = true;
      setText("");
      setError("");
      setNotice(`Added to “${target.title}”. Write another line, or press Esc to finish.`);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "Could not add the line.");
    } finally {
      setBusy(false);
    }
  }

  function pickKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Backspace" && query === "") {
      event.preventDefault();
      onExit();
    } else if (rows.length === 0) return;
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => (index + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const { kind, id, title } = rows[current]!;
      setNotice("");
      setTarget({ kind, id, title });
    }
  }

  const hint = error || notice || (target ? "" : !accountConnected ? "Connect your account first."
    : !query.trim() ? "Type the name of a note or task." : !found ? "Searching…" : rows.length === 0 ? "No open task or note matches." : "");

  return (
    <>
      <div className="capture-input-row">
        <span className="capture-mode-badge">{target ? "Add" : "Add to"}</span>
        <div className="capture-input-wrap">
          {target ? (
            <input
              ref={inputRef}
              className="note-title-input"
              value={text}
              disabled={busy}
              placeholder={`A line for “${target.title}”…`}
              aria-label={`A line to add to ${target.title}`}
              maxLength={2000}
              autoComplete="off"
              onChange={(event) => { setNotice(""); setText(event.currentTarget.value); }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") { event.preventDefault(); void add(); }
                else if (event.key === "Backspace" && text === "") { event.preventDefault(); added.current = false; setTarget(null); }
              }}
            />
          ) : (
            <input
              ref={inputRef}
              className="note-title-input"
              value={query}
              onChange={(event) => { setError(""); setQuery(event.currentTarget.value); }}
              onKeyDown={pickKeys}
              placeholder="Find a note or a task…"
              aria-label="Find a note or a task to add a line to"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={rows.length > 0}
              aria-controls={LIST_ID}
              aria-activedescendant={rows.length > 0 ? `${LIST_ID}-${current}` : undefined}
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
            />
          )}
        </div>
        <button className="capture-icon-button" type="button" onClick={() => { onExit(); void onDismiss(); }} aria-label="Close Quick Add" title="Close (Escape)">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg>
        </button>
      </div>
      {hint && <p className={`search-hint${error ? " capture-inline-error" : ""}`} role="status">{hint}</p>}
      <ul className="search-results" id={LIST_ID} role="listbox" aria-label="Matching notes and tasks" hidden={target !== null || rows.length === 0}>
        {rows.map((row, index) => (
          <li key={`${row.kind}:${row.id}`} role="presentation" className="search-row">
            <button
              id={`${LIST_ID}-${index}`}
              className="search-result"
              type="button"
              role="option"
              aria-selected={index === current}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => { setNotice(""); setTarget({ kind: row.kind, id: row.id, title: row.title }); }}
            >
              <i aria-hidden="true" data-hue={row.hue} />
              <span>{row.title}</span>
              <small>{row.detail}</small>
            </button>
          </li>
        ))}
      </ul>
      <footer className="capture-footer">
        <button className="note-footer-button" type="button" onClick={() => { if (target) { setTarget(null); added.current = false; } else onExit(); }}>{target ? "Choose another" : "Back to new task"}</button>
        <span className="capture-spacer" />
        {target ? <span className="capture-key-help"><kbd>Enter</kbd> Add the line</span> : <span className="capture-key-help"><kbd>Enter</kbd> Choose</span>}
        <span className="capture-key-help"><kbd>Esc</kbd> {target && !added.current ? "Back" : "Close"}</span>
      </footer>
    </>
  );
}
