import { forwardRef, Suspense, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { noteGroups, notesShown, plainPreview, type NoteRow } from "./notesModel";
import { MOD_KEY } from "./platform";

export type NotesHandle = {
  /** Whether the key was used. */
  handle: (event: KeyboardEvent) => boolean;
  openInWeb: () => void;
};

type Note = { id: string; title: string; text: string };

type Props = {
  /** Changes whenever the Planner reads again. */
  stamp: unknown;
  projects: ReadonlySet<string>;
  projectName: (id: string) => string | undefined;
  /** The workspace shown, or none to show every note. */
  workspace: string | null;
  inDefault: boolean;
  actions: ReactNode;
  alert: ReactNode;
  onMessage: (text: string, failed?: boolean) => void;
};

/** Moving through the list quickly does not read every note on the way. */
const READ_AFTER_MS = 150;

export const Notes = forwardRef<NotesHandle, Props>(function Notes({ stamp, projects, projectName, workspace, inDefault, actions, alert, onMessage }, ref) {
  const [list, setList] = useState<{ notes: NoteRow[]; more: number } | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [problem, setProblem] = useState("");
  const editor = useRef<MarkdownEditorHandle | null>(null);
  const reading = useRef<HTMLElement>(null);
  const sequence = useRef(0);

  const read = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const next = await invoke<{ notes: NoteRow[]; more: number }>("list_notes");
      if (mine !== sequence.current) return;
      setList(next);
      setError("");
    } catch (reason) {
      if (mine === sequence.current) setError(String(reason));
    }
  }, []);
  useEffect(() => void read(), [read, stamp]);

  const notes = list ? notesShown(list.notes, projects, workspace, inDefault) : [];
  const current = notes.find((item) => item.id === selected) ?? notes[0] ?? null;

  useEffect(() => {
    if (!current) return setNote(null);
    let stale = false;
    const wait = setTimeout(() => {
      void invoke<Note>("read_note", { noteId: current.id })
        .then((found) => {
          if (stale) return;
          setNote(found);
          setProblem("");
        })
        .catch((reason) => { if (!stale) setProblem(String(reason)); });
    }, READ_AFTER_MS);
    return () => {
      stale = true;
      clearTimeout(wait);
    };
  }, [current?.id, list]);

  const openInWeb = () => {
    if (current) void invoke("open_note_in_pwa", { noteId: current.id }).catch((reason) => onMessage(String(reason), true));
  };

  const select = (id: string) => {
    setSelected(id);
    reading.current?.scrollTo(0, 0);
    document.getElementById(`note-${id}`)?.scrollIntoView({ block: "nearest" });
  };

  useImperativeHandle(ref, () => ({
    openInWeb,
    handle: (event) => {
      if (!current) return false;
      const down = event.key === "ArrowDown" || event.key === "j";
      if (down || event.key === "ArrowUp" || event.key === "k") {
        select(notes[Math.max(0, Math.min(notes.indexOf(current) + (down ? 1 : -1), notes.length - 1))]!.id);
      } else if (event.key === " ") {
        reading.current?.scrollBy({ top: (event.shiftKey ? -0.8 : 0.8) * reading.current.clientHeight });
      } else return false;
      return true;
    },
  }));

  const shown = note && note.id === current?.id ? note : null;

  return (
    <main className="planner-main notes-main">
      <header className="planner-header" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 data-tauri-drag-region>Notes</h1>
          <p data-tauri-drag-region>{list ? `${notes.length} ${notes.length === 1 ? "note" : "notes"}` : ""}</p>
        </div>
        {actions}
      </header>
      {alert}
      {error && <p className="planner-error" role="alert">{error} <button type="button" onClick={() => void read()}>Try again</button></p>}
      {!list ? (!error && <p className="planner-loading">Loading your notes…</p>)
        : notes.length === 0 ? (
          <div className="tray-empty planner-empty">
            <strong>No notes</strong>
            <p>Write one from Quick Add with &gt;n, or in OpenTodo.</p>
          </div>
        ) : (
          <div className="notes-panes">
            <nav className="notes-list" aria-label="Notes">
              {noteGroups(notes, new Date()).map((group) => (
                <section key={group.name}>
                  <h2>{group.name}</h2>
                  {group.notes.map((item) => (
                    <button type="button" key={item.id} id={`note-${item.id}`} aria-current={item.id === current?.id ? "true" : undefined} onClick={() => select(item.id)}>
                      <strong>{item.title || "Untitled"}</strong>
                      <small>{plainPreview(item.excerpt) || "Empty"}</small>
                    </button>
                  ))}
                </section>
              ))}
              {list.more > 0 && <p>{list.more} older notes in OpenTodo.</p>}
            </nav>
            <article className="notes-reading" ref={reading} aria-label="Note">
              {problem && <p className="planner-error" role="alert">{problem}</p>}
              {shown && (
                <>
                  <h2>{shown.title || "Untitled"}</h2>
                  <p className="notes-meta">
                    <span>{(current?.projectId && projectName(current.projectId)) || "No project"}</span>
                    <button type="button" onClick={openInWeb}>Edit in OpenTodo ({MOD_KEY}O)</button>
                  </p>
                  {shown.text ? (
                    <Suspense fallback={null}>
                      <MarkdownEditor key={`${shown.id}:${shown.text}`} handle={editor} resolveImage={() => undefined} value={shown.text} readOnly autoFocus={false} label="Note text" onChange={() => undefined} onSave={() => undefined} />
                    </Suspense>
                  ) : <p className="notes-meta">This note is empty.</p>}
                </>
              )}
            </article>
          </div>
        )}
    </main>
  );
});
