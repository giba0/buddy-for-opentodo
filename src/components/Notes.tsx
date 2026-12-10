import { forwardRef, Suspense, useCallback, useEffect, useImperativeHandle, useReducer, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { dayLabel } from "./calendarModel";
import { DailyCalendar } from "./DailyCalendar";
import { Drawing } from "./LazyDrawing";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import type { LinkTarget } from "./linkModel";
import type { NoteReader } from "./noteEmbeds";
import { PRIORITY_HUES } from "./SearchPanel";
import { draftOf, dropDraft, editDraft, isUnsaved, saveDraft, type Saver, type Reader } from "./noteDrafts";
import { FormattingBar } from "./FormattingBar";
import { foldName, type CaptureSuggestions } from "./captureSuggestions";
import { NoteFiling } from "./NoteFiling";
import { NewNoteDraft, type FreshNote } from "./NewNoteDraft";
import { NoteListTools } from "./NoteListTools";
import { HistoryList } from "./HistoryList";
import { NoteMenu } from "./NoteMenu";
import { readNoteView } from "./noteSettings";
import { NoteTitle } from "./NoteTitle";
import { drawingName, DRAWING_SUFFIX, filterNotes, internalLink, noteFilters, noteGroups, notesShown, plainPreview, withDrawing, type NoteRow } from "./notesModel";
import { NotesWeek, type WeekActions } from "./NotesWeek";
import { MOD_KEY } from "./platform";
import { usePictures } from "./usePictures";

export type NotesHandle = {
  /** Whether the key was used. */
  handle: (event: KeyboardEvent) => boolean;
  openInWeb: () => void;
  save: () => void;
  /** An open drawing takes every key. */
  drawing: () => boolean;
};

type Note = { id: string; title: string; text: string; version: string | null; locked: string | null };

type Attachment = { id: string; name: string; size: number; drawing: boolean };

/** The drawing being edited; `replaces` is the stored one it started from. */
type Sketch = { noteId: string; name: string; saveAs: string; picture: Blob | null; replaces: string | null; key: string };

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
  /** The projects and labels of the workspace shown. */
  suggestions: CaptureSuggestions | null;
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
  /** A note to show on arrival, asked for from elsewhere. */
  initial: { id: string } | null;
  onOpenTask: (id: string) => void;
  onOpenProject: (id: string) => void;
};

/** Moving through the list quickly does not read every note on the way. */
const READ_AFTER_MS = 150;
const CALENDAR_KEY = "buddy.notesCalendar";
const MODE_KEY = "buddy.noteMode";

const save: Saver = (noteId, text, version) => invoke("save_note", { noteId, text, version });
const readAgain: Reader = (noteId) => invoke("read_note", { noteId });
/** A note shown inside another, without becoming the one shown. */
const peek: NoteReader = (noteId) => invoke("peek_note", { noteId });

function localDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export const Notes = forwardRef<NotesHandle, Props>(function Notes({ stamp, projects, suggestions, workspace, inDefault, actions, alert, onMessage, week, onWeek, pinned, onUnsaved, initial, onOpenTask, onOpenProject }, ref) {
  const [list, setList] = useState<{ notes: NoteRow[]; more: number } | null>(null);
  const [error, setError] = useState("");
  const [removingFile, setRemovingFile] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [problem, setProblem] = useState("");
  const editor = useRef<MarkdownEditorHandle | null>(null);
  const preview = useRef<MarkdownEditorHandle | null>(null);
  const [chosenMode, setChosenMode] = useState<Mode>(() => {
    const fixed = readNoteView();
    return MODES.find((item) => item.id === (fixed === "last" ? localStorage.getItem(MODE_KEY) : fixed))?.id ?? "preview";
  });
  /** Whether the next editor takes the keyboard: only after asking to write. */
  const focusEditor = useRef(false);
  const cursorAtEnd = useRef(false);
  const [, redrawDrafts] = useReducer((count: number) => count + 1, 0);
  const [files, setFiles] = useState<{ noteId: string; list: Attachment[] } | null>(null);
  const [sketch, setSketch] = useState<Sketch | null>(null);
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

  const [filter, setFilter] = useState("all");
  const projectList = suggestions?.projects ?? [];
  const labelList = suggestions?.labels ?? [];
  /** A note being named, not created yet. */
  const [fresh, setFresh] = useState<FreshNote | null>(null);
  /** The key of the draft on screen, and of the one being created. */
  const drafting = useRef<string | null>(null);
  drafting.current = fresh?.key ?? null;
  const creating = useRef<string | null>(null);
  /** The note just moved to the Trash, until it is brought back or another action. */
  const [trashed, setTrashed] = useState<{ id: string; title: string ; taskId?: string } | null>(null);
  const inWorkspace = list ? notesShown(list.notes, projects, workspace, inDefault) : [];
  const notes = filterNotes(inWorkspace, filter);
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
    const done = saveDraft(id, save, readAgain);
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

  const readFiles = useCallback(async (noteId: string) => {
    try {
      setFiles({ noteId, list: await invoke<Attachment[]>("note_attachments", { noteId }) });
    } catch {
      // A server with attachments turned off has none to list.
      setFiles(null);
    }
  }, []);
  useEffect(() => {
    if (!current) return;
    const wait = setTimeout(() => void readFiles(current.id), READ_AFTER_MS);
    return () => clearTimeout(wait);
  }, [current?.id, list === null, readFiles]);

  // Files dropped on the window while a note is open are attached to it.
  useEffect(() => {
    if (!current || sketch !== null) return;
    const noteId = current.id;
    const dropped = (event: Event) => {
      const { files, rejected } = (event as CustomEvent<{ files: { id: string; name: string; type: string }[]; rejected: number }>).detail;
      void (async () => {
        let attached = 0;
        let failed = rejected;
        for (const file of files) {
          try {
            const bytes = await invoke<ArrayBuffer>("read_dropped_file", { id: file.id });
            await invoke<string>("attach_note_file", new Uint8Array(bytes), {
              headers: {
                "x-note-id": noteId,
                "x-file-name": encodeURIComponent(file.name),
                "x-content-type": file.type || "application/octet-stream",
                "x-idempotency-key": crypto.randomUUID(),
              },
            });
            attached += 1;
          } catch {
            failed += 1;
          }
        }
        if (attached > 0) await readFiles(noteId);
        if (failed > 0) onMessage("Some files were not attached. Each must be a non-empty file of at most 25 MB.", true);
        else onMessage(attached === 1 ? "File attached." : "Files attached.");
      })();
    };
    window.addEventListener("buddy-for-opentodo-files", dropped);
    return () => window.removeEventListener("buddy-for-opentodo-files", dropped);
  }, [current, sketch, readFiles, onMessage]);

  const unsaved = sketch !== null || Boolean(fresh?.title.trim()) || (current !== null && isUnsaved(current.id));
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

  const newNote = () => {
    setTrashed(null);
    setEmptyDay(null);
    // It starts where the filter is looking, so that it stays in the list.
    const id = filter.slice(2);
    setFresh({ title: "", projectId: filter.startsWith("p:") ? id : null, labels: filter.startsWith("l:") ? [id] : [], key: crypto.randomUUID() });
  };

  const createNote = async (draft: FreshNote) => {
    if (creating.current === draft.key) return;
    creating.current = draft.key;
    try {
      const id = await invoke<string>("add_note", { title: draft.title.trim(), projectId: draft.projectId, labels: draft.labels, idempotencyKey: draft.key });
      await read();
      // Another note chosen meanwhile stays on screen.
      if (drafting.current !== draft.key) return;
      if (!filterNotes([{ ...draft, id } as unknown as NoteRow], filter).length) setFilter("all");
      select(id);
      chooseMode("edit", true);
    } catch (reason) {
      onMessage(String(reason), true);
    } finally {
      creating.current = null;
    }
  };

  const rename = (id: string, title: string) => {
    void invoke("rename_note", { noteId: id, title })
      .then(() => {
        setNote((open) => (open?.id === id ? { ...open, title } : open));
        setList((all) => all && { ...all, notes: all.notes.map((item) => (item.id === id ? { ...item, title } : item)) });
      })
      .catch((reason) => onMessage(String(reason), true));
  };

  const fileAs = (id: string, projectId: string | null, labels: string[]) => {
    void invoke("file_note", { noteId: id, projectId, labels })
      .then(() => setList((all) => all && { ...all, notes: all.notes.map((item) => (item.id === id ? { ...item, projectId, labels } : item)) }))
      .catch((reason) => onMessage(String(reason), true));
  };

  /** Takes a note off the list and shows its neighbour, so the reading goes on. */
  const leave = (id: string) => {
    const at = notes.findIndex((item) => item.id === id);
    const next = notes[at + 1] ?? notes[at - 1];
    setList((all) => all && { ...all, notes: all.notes.filter((item) => item.id !== id) });
    if (next) select(next.id);
    else setSelected(null);
  };

  const trash = async (row: NoteRow) => {
    await saveDraft(row.id, save, readAgain);
    // Unsaved text would be lost with the note.
    if (isUnsaved(row.id)) return onMessage("Save or discard the note's text first.", true);
    try {
      await invoke("trash_note", { noteId: row.id });
      dropDraft(row.id);
      setTrashed({ id: row.id, title: row.title });
      leave(row.id);
    } catch (reason) {
      onMessage(String(reason), true);
    }
  };

  const toTask = async (row: NoteRow) => {
    await saveDraft(row.id, save, readAgain);
    if (isUnsaved(row.id)) return onMessage("Save or discard the note's text first.", true);
    try {
      const taskId = crypto.randomUUID();
      await invoke("note_to_task", { noteId: row.id, taskId });
      dropDraft(row.id);
      setTrashed({ id: row.id, title: row.title, taskId });
      leave(row.id);
    } catch (reason) {
      onMessage(String(reason), true);
    }
  };

  const restore = async (id: string, taskId?: string) => {
    try {
      await invoke(taskId ? "undo_note_to_task" : "restore_note", { noteId: id });
      setTrashed(null);
      await read();
      select(id);
    } catch (reason) {
      onMessage(String(reason), true);
    }
  };

  const removeFile = async (noteId: string, attachmentId: string) => {
    try {
      await invoke("remove_note_file", { noteId, attachmentId });
      onMessage("File removed. Text that mentions it stays.");
      await readFiles(noteId);
    } catch (reason) {
      onMessage(String(reason), true);
    }
    setRemovingFile(null);
  };

  const openInWeb = () => {
    if (current) void invoke("open_note_in_pwa", { noteId: current.id }).catch((reason) => onMessage(String(reason), true));
  };

  const select = (id: string) => {
    // A fixed way of opening applies to each note; "as last used" keeps the choice.
    const fixed = readNoteView();
    if (fixed !== "last" && id !== selected) {
      focusEditor.current = false;
      setChosenMode(fixed);
    }
    cursorAtEnd.current = false;
    setFresh(null);
    setEmptyDay(null);
    setSelected(id);
    reading.current?.scrollTo(0, 0);
    document.getElementById(`note-${id}`)?.scrollIntoView({ block: "nearest" });
  };

  const arrived = useRef<object | null>(null);
  useEffect(() => {
    if (!initial || !list || arrived.current === initial) return;
    arrived.current = initial;
    // A filter must not hide what was asked for.
    setFilter("all");
    if (list.notes.some((item) => item.id === initial.id)) select(initial.id);
    else onMessage("That note is not in this list.");
  });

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
    else if (inside.kind === "task") void invoke("reach_task", { taskId: inside.id }).then(() => onOpenTask(inside.id)).catch((reason) => onMessage(String(reason), true));
    else if (inside.kind === "project") onOpenProject(inside.id);
    else if (notes.some((item) => item.id === inside.id)) select(inside.id);
    else onMessage("That note is not in this list.");
  };

  const findLinks = async (query: string): Promise<LinkTarget[]> => {
    const found = await invoke<{ tasks: { id: string; title: string; completed: boolean; priority: number; projectId: string | null }[]; notes: { id: string; title: string }[] }>("look_up", { query });
    const projects = suggestions?.projects ?? [];
    const named = (id: string | null | undefined) => projects.find((item) => item.id === id)?.name;
    const wanted = foldName(query.trim());
    return [
      ...found.tasks.slice(0, 6).map((task): LinkTarget => ({ kind: "task", id: task.id, title: task.title, hue: PRIORITY_HUES[task.priority - 1], detail: task.completed ? "Done" : named(task.projectId) })),
      ...found.notes.filter((item) => item.id !== selected).slice(0, 6).map((item): LinkTarget => ({ kind: "note", id: item.id, title: item.title, detail: named(list?.notes.find((row) => row.id === item.id)?.projectId) })),
      ...projects.filter((item) => foldName(item.name).includes(wanted)).slice(0, 4).map((item): LinkTarget => ({ kind: "project", id: item.id, title: item.name, color: item.color })),
    ];
  };

  const chooseMode = (next: Mode, focus = next !== "preview") => {
    focusEditor.current = focus;
    localStorage.setItem(MODE_KEY, next);
    setChosenMode(next);
    if (focus && next === chosenMode) editor.current?.focus();
  };

  // Enter on a note: write in it, with the cursor after the last line. Esc goes back to the list.
  const editNote = () => {
    cursorAtEnd.current = true;
    const mode = chosenMode === "preview" ? "edit" : chosenMode;
    if (mode === chosenMode && editor.current) {
      focusEditor.current = true;
      editor.current.focusEnd();
    } else chooseMode(mode, true);
  };

  const discard = (id: string) => {
    dropDraft(id);
    redrawDrafts();
    void invoke<Note>("read_note", { noteId: id }).then(setNote).catch((reason) => setProblem(String(reason)));
  };

  const openDrawing = async (noteId: string, file: Attachment | null) => {
    try {
      const picture = file && new Blob([await invoke<ArrayBuffer>("attachment_picture", { attachmentId: file.id })], { type: "image/png" });
      const saveAs = drawingName(new Date());
      setSketch({ noteId, name: file?.name ?? saveAs, saveAs, picture, replaces: file?.id ?? null, key: crypto.randomUUID() });
    } catch (reason) {
      onMessage(String(reason), true);
    }
  };

  /** Stores the drawing, puts it in the text, and only then removes the one it replaces. */
  const storeDrawing = async (open: Sketch, png: Blob) => {
    const { noteId } = open;
    await saveDraft(noteId, save, readAgain);
    const waiting = draftOf(noteId);
    if (waiting) throw `Save the note's text first. ${waiting.problem}`;
    const name = open.saveAs;
    const bytes = new Uint8Array(await png.arrayBuffer());
    const content = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const attached = await invoke<string>("save_note_drawing", bytes, {
      headers: { "x-note-id": noteId, "x-file-name": encodeURIComponent(name), "x-idempotency-key": `${open.key}-${content}` },
    });
    const fresh = await invoke<Note>("read_note", { noteId });
    const text = withDrawing(fresh.text, name, attached, open.replaces);
    if (text !== fresh.text) {
      if (fresh.locked || !fresh.version) throw `The drawing is attached, but the text could not be changed. ${fresh.locked ?? ""}`;
      const written = await save(noteId, text, fresh.version);
      if (!written.applied) throw "The drawing is attached, but the note changed meanwhile. Save again to put it in the text.";
      setNote({ ...fresh, text, version: written.version });
    }
    // Never remove a file the text still points at.
    if (open.replaces && !text.includes(`attachment:${open.replaces}`)) {
      await invoke("remove_note_drawing", { noteId, attachmentId: open.replaces })
        .catch((reason) => onMessage(`Saved. The previous version stays attached: ${String(reason)}`, true));
    }
    void readFiles(noteId);
  };

  useImperativeHandle(ref, () => ({
    openInWeb,
    drawing: () => sketch !== null,
    save: () => {
      if (current) keep(current.id);
    },
    handle: (event) => {
      // A focused button keeps its own Enter and Space.
      // The row of the open note is no exception: Enter there writes in the note.
      const onOpenRow = event.target instanceof HTMLButtonElement && event.target.id === `note-${current?.id}`;
      if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement && !(event.key === "Enter" && onOpenRow)) return false;
      if (event.key === "c") toggleCalendar();
      else if (event.key === "t") chooseDay(localDay());
      else if (event.key === "Enter" && emptyDay) writeDay(emptyDay);
      else if (event.key === "Enter" && writable && !event.metaKey && !event.ctrlKey && !(event.target instanceof HTMLAnchorElement || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) editNote();
      else if (current && MODES.some((item) => item.key === event.key)) chooseMode(MODES.find((item) => item.key === event.key)!.id);
      else return move(event);
      return true;
    },
  }));

  const hint = (does: string, ...names: string[]) => (
    <span>{names.map((text) => <kbd key={text}>{text}</kbd>)} {does}</span>
  );

  const move = (event: KeyboardEvent): boolean => {
      if (!current) {
        if (!emptyDay || !notes[0] || !["j", "k", "ArrowDown", "ArrowUp"].includes(event.key)) return false;
        focusEditor.current = false;
        cursorAtEnd.current = false;
        select(notes[0].id);
        return true;
      }
      const down = event.key === "ArrowDown" || event.key === "j";
      if (down || event.key === "ArrowUp" || event.key === "k") {
        // Moving along the list must not pull the cursor into the next note's text.
        focusEditor.current = false;
        cursorAtEnd.current = false;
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
  const attached = files && files.noteId === current?.id ? files.list : [];
  const openPicture = (id: string) => {
    const file = attached.find((item) => item.id === id && item.drawing);
    if (file && shown && writable) void openDrawing(shown.id, file);
  };

  const pane = (kind: "edit" | "preview" | "source", handle: typeof editor) => shown && (
    <Suspense fallback={null}>
      <MarkdownEditor
        key={`${shown.id}:${kind}`}
        handle={handle}
        resolveImage={pictures.resolve}
        pictures={pictures.version}
        onOpenLink={openLink}
        links={findLinks}
        readNote={peek}
        onOpenPicture={openPicture}
        shortcuts={kind !== "preview"}
        actions={kind === "preview" ? [] : [{ name: "Drawing", icon: "drawing", run: () => void openDrawing(shown.id, null) }]}
        value={shownText}
        // Unsaved text is the editor's own; anything else shows what was last read.
        follow={kind === "preview" || !draft}
        source={kind === "source"}
        readOnly={kind === "preview"}
        autoFocus={kind !== "preview" && focusEditor.current}
        cursorAtEnd={cursorAtEnd.current}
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
      {!list ? (!error && <p className="planner-loading">Loading your notes…</p>) : (
          <div className="notes-panes" data-calendar={calendar || undefined}>
            <div className="notes-column">
            <NoteListTools
              filter={filter}
              filters={noteFilters(inWorkspace, projectList, labelList, filter)}
              suggestions={suggestions}
              onFilter={setFilter}
              onNew={newNote}
            />
            {trashed && (
              <p className="note-trashed" role="status">
                <span title={trashed.title || "Untitled"}>{trashed.taskId ? "Turned into a task." : "Moved to the Trash."}</span>
                {trashed.taskId && <button type="button" onClick={() => onOpenTask(trashed.taskId!)}>Open</button>}
                <button type="button" onClick={() => void restore(trashed.id, trashed.taskId)}>Undo</button>
              </p>
            )}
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
              {notes.length === 0 && <p>{filter === "all" ? "No notes yet." : "No notes with this filter."}</p>}
              {list.more > 0 && <p>{list.more} older notes in OpenTodo.</p>}
            </nav>
            </div>
            <article className="notes-reading" ref={reading} aria-label="Note">
              {problem && <p className="planner-error" role="alert">{problem}</p>}
              {fresh && (
                <NewNoteDraft
                  key={fresh.key}
                  draft={fresh}
                  suggestions={suggestions}
                  elsewhere={workspace !== null && !inDefault}
                  onChange={setFresh}
                  onCreate={() => void createNote(fresh)}
                  onDiscard={() => setFresh(null)}
                />
              )}
              {emptyDay && !fresh && (
                <div className="tray-empty">
                  <strong>No daily note for {dayLabel(emptyDay, { weekday: "long", month: "long", day: "numeric" })}</strong>
                  <p>OpenTodo writes it, with your template, when you start typing.</p>
                  <button type="button" onClick={() => writeDay(emptyDay)}>Write it in OpenTodo (Enter)</button>
                </div>
              )}
              {shown && !emptyDay && !fresh && (
                <>
                  <div className="notes-bar">
                    <div className="notes-modes" role="group" aria-label="View">
                      {MODES.map((item) => (
                        <button type="button" key={item.id} aria-pressed={mode === item.id} title={`${item.name} (${item.key})`} disabled={!writable && !draft && item.id !== "preview"} onClick={() => chooseMode(item.id)}>{item.name}</button>
                      ))}
                    </div>
                    <button type="button" className="notes-draw" disabled={!writable} onClick={() => void openDrawing(shown.id, null)}>New drawing</button>
                    <span role="status" title={unsaved ? `${MOD_KEY}S saves` : undefined}>{unsaved ? "Not saved" : ""}</span>
                  </div>
                  <NoteTitle key={`title:${shown.id}`} value={shown.title} onCommit={(title) => rename(shown.id, title)} />
                  <div className="notes-meta">
                    {current && <NoteFiling note={current} suggestions={suggestions} onChange={(projectId, labels) => fileAs(current.id, projectId, labels)} />}
                    <button type="button" onClick={openInWeb}>Open in OpenTodo ({MOD_KEY}O)</button>
                    {current && <NoteMenu attachments={attached.length} onToTask={() => void toTask(current)} onDelete={() => void trash(current)} />}
                  </div>
                  {shown.locked && <p className="search-hint">{shown.locked}</p>}
                  {mode !== "preview" && writable && <FormattingBar onChoose={(id) => editor.current?.format(id)} />}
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
                  {attached.length > 0 && (
                    <section className="notes-files" aria-label="Attachments">
                      <h3>Attachments {attached.length}</h3>
                      {attached.map((file) => (
                        <div className="notes-file" key={file.id}>
                          <button type="button" onClick={() => (file.drawing && writable ? void openDrawing(shown.id, file) : openInWeb())}>
                            <span>{file.name.endsWith(DRAWING_SUFFIX) ? file.name.slice(0, -DRAWING_SUFFIX.length) : file.name}</span>
                            <small>{file.drawing && writable ? "Edit drawing" : "Open in OpenTodo"} · {Math.max(1, Math.round(file.size / 1024))} KB</small>
                          </button>
                          {removingFile === file.id ? (
                            <span className="notes-file-ask">
                              Remove from OpenTodo?
                              <button type="button" className="notes-file-yes" onClick={() => void removeFile(shown.id, file.id)}>Remove</button>
                              <button type="button" onClick={() => setRemovingFile(null)}>Keep</button>
                            </span>
                          ) : (
                            <button type="button" className="notes-file-x" aria-label={`Remove ${file.name}`} title="Remove from the note" onClick={() => setRemovingFile(file.id)}>×</button>
                          )}
                        </div>
                      ))}
                    </section>
                  )}
                  {current && <HistoryList key={`history:${shown.id}`} entity="note" id={shown.id} />}
                </>
              )}
            </article>
            {calendar && <DailyCalendar today={localDay()} chosen={emptyDay ?? current?.day ?? null} written={new Set(daily.keys())} onChoose={chooseDay}>
              {week && <NotesWeek day={weekDay} today={localDay()} week={week} />}
            </DailyCalendar>}
          </div>
        )}
      {list && (
        <footer className="cal-hints">
          {hint("Move", "j", "k")}
          {hint("Write", "Enter")}
          {hint("Leave", "Esc")}
          {hint("Mode", "e", "s", "p")}
          <span className="cal-space" />
          {hint("Calendar", "c")}
          {hint("Today", "t")}
          {hint("OpenTodo", MOD_KEY, "O")}
          {hint("All keys", "?")}
        </footer>
      )}
      {sketch && (
        <Suspense fallback={<div className="drawing"><p>Opening the drawing…</p></div>}>
          <Drawing name={sketch.name.slice(0, -DRAWING_SUFFIX.length)} picture={sketch.picture} onSave={(png) => storeDrawing(sketch, png)} onClose={() => setSketch(null)} />
        </Suspense>
      )}
    </main>
  );
});
