import { forwardRef, Suspense, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { dayLabel } from "./calendarModel";
import { DailyCalendar } from "./DailyCalendar";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { noteGroups, notesShown, plainPreview, type NoteRow } from "./notesModel";
import { NotesWeek, type WeekActions } from "./NotesWeek";
import { MOD_KEY } from "./platform";
import { usePictures } from "./usePictures";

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
  /** The week under the calendar; none where the workspace has no calendar. */
  week: WeekActions | null;
  /** Asks for the tasks of a day's week, or for none. */
  onWeek: (day: string | null) => void;
};

/** Moving through the list quickly does not read every note on the way. */
const READ_AFTER_MS = 150;
const CALENDAR_KEY = "buddy.notesCalendar";

function localDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export const Notes = forwardRef<NotesHandle, Props>(function Notes({ stamp, projects, projectName, workspace, inDefault, actions, alert, onMessage, week, onWeek }, ref) {
  const [list, setList] = useState<{ notes: NoteRow[]; more: number } | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [problem, setProblem] = useState("");
  const editor = useRef<MarkdownEditorHandle | null>(null);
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
  const pictures = usePictures(note?.id === current?.id ? note?.text ?? "" : "");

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

  const openLink = (link: string) => void invoke("open_note_link", { link }).catch((reason) => onMessage(String(reason), true));

  useImperativeHandle(ref, () => ({
    openInWeb,
    handle: (event) => {
      // A focused button keeps its own Enter and Space.
      if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement) return false;
      if (event.key === "c") toggleCalendar();
      else if (event.key === "t") chooseDay(localDay());
      else if (event.key === "Enter" && emptyDay) writeDay(emptyDay);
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
                  <h2>{shown.title || "Untitled"}</h2>
                  <p className="notes-meta">
                    <span>{(current?.projectId && projectName(current.projectId)) || "No project"}</span>
                    <button type="button" onClick={openInWeb}>Edit in OpenTodo ({MOD_KEY}O)</button>
                  </p>
                  {shown.text ? (
                    <Suspense fallback={null}>
                      <MarkdownEditor key={`${shown.id}:${shown.text}`} handle={editor} resolveImage={pictures.resolve} pictures={pictures.version} onOpenLink={openLink} value={shown.text} readOnly autoFocus={false} label="Note text" onChange={() => undefined} onSave={() => undefined} />
                    </Suspense>
                  ) : <p className="notes-meta">This note is empty.</p>}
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
