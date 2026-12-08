import { forwardRef, Suspense, useCallback, useEffect, useImperativeHandle, useReducer, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { dayLabel } from "./calendarModel";
import { DailyCalendar } from "./DailyCalendar";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { draftOf, dropDraft, editDraft, isUnsaved, saveDraft, type Saver } from "./noteDrafts";
import { internalLink, noteGroups, notesShown, plainPreview, type NoteRow } from "./notesModel";
import { NotesWeek, type WeekActions } from "./NotesWeek";
import { MOD_KEY } from "./platform";
import { usePictures } from "./usePictures";

export type NotesHandle = {
  /** Whether the key was used. */
  handle: (event: KeyboardEvent) => boolean;
  openInWeb: () => void;
  save: () => void;
};

type Note = { id: string; title: string; text: string; version: string | null; locked: string | null };

const MODES = [
  { id: "edit", name: "Edit", key: "e" },
  { id: "split", name: "Split", key: "s" },
  { id: "preview", name: "Preview", key: "p" },
] as const;
type Mode = (typeof MODES)[number]["id"];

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
  /** The week under the calendar; none where the workspace has no calendar. */
  week: WeekActions | null;
  /** Asks for the tasks of a day's week, or for none. */
  onWeek: (day: string | null) => void;
  pinned: boolean;
  /** Unsaved text holds the window open. */
  onUnsaved: (unsaved: boolean) => void;
  onOpenTask: (id: string) => void;
  onOpenProject: (id: string) => void;
};

/** Moving through the list quickly does not read every note on the way. */
const READ_AFTER_MS = 150;
const CALENDAR_KEY = "buddy.notesCalendar";
const MODE_KEY = "buddy.noteMode";

const save: Saver = (noteId, text, version) => invoke("save_note", { noteId, text, version });

function localDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export const Notes = forwardRef<NotesHandle, Props>(function Notes({ stamp, projects, projectName, workspace, inDefault, actions, alert, onMessage, week, onWeek, pinned, onUnsaved, onOpenTask, onOpenProject }, ref) {
  const [list, setList] = useState<{ notes: NoteRow[]; more: number } | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [problem, setProblem] = useState("");
  const editor = useRef<MarkdownEditorHandle | null>(null);
  const preview = useRef<MarkdownEditorHandle | null>(null);
  const [chosenMode, setChosenMode] = useState<Mode>(() => MODES.find((item) => item.id === localStorage.getItem(MODE_KEY))?.id ?? "preview");
  /** Whether the next editor takes the keyboard: only after asking to write. */
  const focusEditor = useRef(false);
  const [, redrawDrafts] = useReducer((count: number) => count + 1, 0);
  const reading = useRef<HTMLElement>(null);
  const sequence = useRef(0);
  const [calendar, setCalendar] = useState(() => localStorage.getItem(CALENDAR_KEY) !== "hidden");
  /** A day without a note, asked for in the calendar. */
  const [emptyDay, setEmptyDay] = useState<string | null>(null);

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
  const current = emptyDay ? null : notes.find((item) => item.id === selected) ?? notes[0] ?? null;
  const daily = new Map(notes.flatMap((item) => (item.day ? [[item.day, item.id] as const] : [])));
  const shownText = note && note.id === current?.id ? draftOf(note.id)?.body ?? note.text : "";
  const pictures = usePictures(shownText);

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

  const keep = useCallback((id: string) => {
    if (!draftOf(id)) return;
    const done = saveDraft(id, save);
    void done.then((saved) => {
      if (saved) {
        setNote((open) => (open?.id === id ? { ...open, text: saved.text, version: saved.version } : open));
        setList((all) => all && { ...all, notes: all.notes.map((item) => (item.id === id ? { ...item, excerpt: saved.text.slice(0, 300) } : item)) });
      }
      redrawDrafts();
    });
  }, []);

  // Leaving a note, or the page, saves it.
  useEffect(() => {
    const id = current?.id;
    return id ? () => keep(id) : undefined;
  }, [current?.id, keep]);

  const unsaved = current !== null && isUnsaved(current.id);
  useEffect(() => {
    onUnsaved(unsaved);
    void invoke("set_capture_pinned", { pinned: pinned || unsaved }).catch(() => undefined);
  }, [onUnsaved, pinned, unsaved]);
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  useEffect(() => () => {
    onUnsaved(false);
    if (!pinnedRef.current) void invoke("set_capture_pinned", { pinned: false }).catch(() => undefined);
  }, [onUnsaved]);

  const weekDay = emptyDay ?? current?.day ?? localDay();
  // Moving through daily notes quickly reads one week, not each on the way.
  useEffect(() => {
    const wait = setTimeout(() => onWeek(calendar && week ? weekDay : null), READ_AFTER_MS * 2);
    return () => clearTimeout(wait);
  }, [calendar, weekDay, Boolean(week)]);

  const openInWeb = () => {
    if (current) void invoke("open_note_in_pwa", { noteId: current.id }).catch((reason) => onMessage(String(reason), true));
  };

  const select = (id: string) => {
    setEmptyDay(null);
    setSelected(id);
    reading.current?.scrollTo(0, 0);
    document.getElementById(`note-${id}`)?.scrollIntoView({ block: "nearest" });
  };

  const chooseDay = (day: string) => {
    const id = daily.get(day);
    if (id) select(id);
    else setEmptyDay(day);
  };

  const toggleCalendar = () => {
    localStorage.setItem(CALENDAR_KEY, calendar ? "hidden" : "shown");
    setCalendar(!calendar);
  };

  const writeDay = (day: string) => void invoke("open_daily_note", { day }).catch((reason) => onMessage(String(reason), true));

  const openLink = (link: string) => {
    const inside = internalLink(link);
    if (!inside) void invoke("open_note_link", { link }).catch((reason) => onMessage(String(reason), true));
    else if (inside.kind === "task") onOpenTask(inside.id);
    else if (inside.kind === "project") onOpenProject(inside.id);
    else if (notes.some((item) => item.id === inside.id)) select(inside.id);
    else onMessage("That note is not in this list.");
  };

  const chooseMode = (next: Mode, focus = next !== "preview") => {
    focusEditor.current = focus;
    localStorage.setItem(MODE_KEY, next);
    setChosenMode(next);
    if (focus && next === chosenMode) editor.current?.focus();
  };

  const discard = (id: string) => {
    dropDraft(id);
    redrawDrafts();
    void invoke<Note>("read_note", { noteId: id }).then(setNote).catch((reason) => setProblem(String(reason)));
  };

  useImperativeHandle(ref, () => ({
    openInWeb,
    save: () => {
      if (current) keep(current.id);
    },
    handle: (event) => {
      // A focused button keeps its own Enter and Space.
      if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement) return false;
      if (event.key === "c") toggleCalendar();
      else if (event.key === "t") chooseDay(localDay());
      else if (event.key === "Enter" && emptyDay) writeDay(emptyDay);
      else if (current && MODES.some((item) => item.key === event.key)) chooseMode(MODES.find((item) => item.key === event.key)!.id);
      else return move(event);
      return true;
    },
  }));

  const move = (event: KeyboardEvent): boolean => {
      if (!current) {
        if (!emptyDay || !notes[0] || !["j", "k", "ArrowDown", "ArrowUp"].includes(event.key)) return false;
        select(notes[0].id);
        return true;
      }
      const down = event.key === "ArrowDown" || event.key === "j";
      if (down || event.key === "ArrowUp" || event.key === "k") {
        select(notes[Math.max(0, Math.min(notes.indexOf(current) + (down ? 1 : -1), notes.length - 1))]!.id);
      } else if (event.key === " ") {
        reading.current?.scrollBy({ top: (event.shiftKey ? -0.8 : 0.8) * reading.current.clientHeight });
      } else return false;
      return true;
  };

  const shown = note && note.id === current?.id ? note : null;
  const draft = shown ? draftOf(shown.id) : undefined;
  const writable = Boolean(shown && !shown.locked && shown.version);
  const mode: Mode = writable || draft ? chosenMode : "preview";

  const pane = (kind: "edit" | "preview" | "source", handle: typeof editor) => shown && (
    <Suspense fallback={null}>
      <MarkdownEditor
        key={`${shown.id}:${kind}`}
        handle={handle}
        resolveImage={pictures.resolve}
        pictures={pictures.version}
        onOpenLink={openLink}
        value={shownText}
        // Unsaved text is the editor's own; anything else shows what was last read.
        follow={kind === "preview" || !draft}
        source={kind === "source"}
        readOnly={kind === "preview"}
        autoFocus={kind !== "preview" && focusEditor.current}
        label={kind === "preview" ? "Note preview" : "Note text"}
        onChange={(body) => {
          if (kind === "preview" || !shown.version) return;
          editDraft(shown.id, { text: shown.text, version: shown.version }, body);
          redrawDrafts();
        }}
        onSave={() => keep(shown.id)}
        onEscape={kind === "preview" ? undefined : () => keep(shown.id)}
        onBlur={kind === "preview" ? undefined : () => keep(shown.id)}
      />
    </Suspense>
  );

  return (
    <main className="planner-main notes-main">
      <header className="planner-header" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 data-tauri-drag-region>Notes</h1>
          <p data-tauri-drag-region>{list ? `${notes.length} ${notes.length === 1 ? "note" : "notes"}` : ""}</p>
        </div>
        <button type="button" className="notes-calendar-toggle" aria-pressed={calendar} title="Daily notes calendar (c)" onClick={toggleCalendar}>Calendar</button>
        {actions}
      </header>
      {alert}
      {error && <p className="planner-error" role="alert">{error} <button type="button" onClick={() => void read()}>Try again</button></p>}
      {!list ? (!error && <p className="planner-loading">Loading your notes…</p>)
        : notes.length === 0 && !emptyDay ? (
          <div className="tray-empty planner-empty">
            <strong>No notes</strong>
            <p>Write one from Quick Add with &gt;n, or in OpenTodo.</p>
          </div>
        ) : (
          <div className="notes-panes" data-calendar={calendar || undefined}>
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
              {emptyDay && (
                <div className="tray-empty">
                  <strong>No daily note for {dayLabel(emptyDay, { weekday: "long", month: "long", day: "numeric" })}</strong>
                  <p>OpenTodo writes it, with your template, when you start typing.</p>
                  <button type="button" onClick={() => writeDay(emptyDay)}>Write it in OpenTodo (Enter)</button>
                </div>
              )}
              {shown && !emptyDay && (
                <>
                  <div className="notes-bar">
                    <div className="notes-modes" role="group" aria-label="View">
                      {MODES.map((item) => (
                        <button type="button" key={item.id} aria-pressed={mode === item.id} title={`${item.name} (${item.key})`} disabled={!writable && !draft && item.id !== "preview"} onClick={() => chooseMode(item.id)}>{item.name}</button>
                      ))}
                    </div>
                    <span role="status">{unsaved ? `Not saved yet · ${MOD_KEY}S saves` : ""}</span>
                  </div>
                  <h2>{shown.title || "Untitled"}</h2>
                  <p className="notes-meta">
                    <span>{(current?.projectId && projectName(current.projectId)) || "No project"}</span>
                    <button type="button" onClick={openInWeb}>Open in OpenTodo ({MOD_KEY}O)</button>
                  </p>
                  {shown.locked && <p className="search-hint">{shown.locked}</p>}
                  {draft?.problem && (
                    <p className="planner-error" role="alert">
                      {draft.problem}{" "}
                      <button type="button" onClick={() => keep(shown.id)}>Try again</button>{" "}
                      <button type="button" onClick={() => void navigator.clipboard.writeText(draft.body)}>Copy my text</button>{" "}
                      <button type="button" onClick={() => discard(shown.id)}>Discard my changes</button>
                    </p>
                  )}
                  {mode === "split" ? (
                    <div className="notes-split">
                      <div className="notes-source">{pane("source", editor)}</div>
                      <div>{pane("preview", preview)}</div>
                    </div>
                  ) : mode === "edit" ? pane("edit", editor)
                    : shownText ? pane("preview", preview) : <p className="notes-meta">This note is empty.</p>}
                </>
              )}
            </article>
            {calendar && <DailyCalendar today={localDay()} chosen={emptyDay ?? current?.day ?? null} written={new Set(daily.keys())} onChoose={chooseDay}>
              {week && <NotesWeek day={weekDay} today={localDay()} week={week} />}
            </DailyCalendar>}
          </div>
        )}
    </main>
  );
});
