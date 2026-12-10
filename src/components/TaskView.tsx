import { invoke } from "@tauri-apps/api/core";
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AttachmentChips, AttachmentControls } from "./AttachmentControls";
import type { CaptureSuggestions } from "./captureSuggestions";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import { ICONS } from "./commandIcons";
import { usePictures } from "./usePictures";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { MOD_KEY } from "./platform";
import { ShortcutSheet } from "./ShortcutHelp";
import { CommentList } from "./CommentList";
import { ActivityList } from "./ActivityList";
import { HistoryList } from "./HistoryList";
import { SubtaskList } from "./SubtaskList";
import { TimeLog } from "./TimeLog";
import { ReminderList } from "./ReminderList";
import { isTyping, taskShortcuts } from "./shortcuts";
import { assignable, EDIT_ROWS, PropertyList, PropertySheet, ROW_NAMES, type TaskChange, type TaskMenu } from "./TaskProperties";
import { bodyChanged, openDraft, receiveTask, savedBody, titleChanged, type Person, type TaskDetail, type TaskDraft, type TaskEdit } from "./taskModel";
import { useAttachments, type Attachment } from "./useAttachments";

const MAX_EDITABLE_CHARS = 20_000;

type TaskViewProps = {
  /** Opens a note that links here; without it, notes open in OpenTodo. */
  onOpenNote?: (id: string) => void;
  taskId: string;
  /** Opens straight on a picker or the title, and returns once it is done. */
  start?: TaskMenu | "title";
  suggestions: CaptureSuggestions | null;
  pinned: boolean;
  onTogglePin: () => void;
  /** Reports unsaved text, which must survive Quick Add being summoned again. */
  onUnsaved: (unsaved: boolean) => void;
  onBack: () => void;
  onChanged: () => void;
  /** Opens a subtask in this same screen; without it the subtasks are listed only. */
  onOpenSubtask?: (taskId: string) => void;
  /** Offers Delete; the caller shows the Undo, so Quick Add leaves it out. */
  onDeleted?: (taskId: string, count: number) => void;
  onOpenInWeb: (taskId: string) => void;
  onDismiss: () => void;
  /** In the Planner's own window, which has the system's close button. */
  windowed?: boolean;
};

const NOTE_ICON = "path" in ICONS.note ? ICONS.note.path : "";

function problem(reason: unknown, fallback: string): string {
  return typeof reason === "string" ? reason : fallback;
}

export function TaskView({ taskId, onOpenNote, start, suggestions, pinned, onTogglePin, onUnsaved, onBack, onChanged, onOpenSubtask, onDeleted, onOpenInWeb, onDismiss, windowed = false }: TaskViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<MarkdownEditorHandle>(null);
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const draftRef = useRef(draft);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const [menu, setMenu] = useState<TaskMenu | null>(null);
  const [help, setHelp] = useState(false);
  const startRef = useRef(start);
  // The picker whose closing returns to where the shortcut was pressed.
  const quickMenu = useRef<TaskMenu | null>(null);
  const lastEdit = useRef<Promise<boolean>>(Promise.resolve(true));
  const [timer, setTimer] = useState<boolean | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const peopleRef = useRef(people);
  peopleRef.current = people;
  const timerRef = useRef(timer);
  timerRef.current = timer;
  const [pending, setPending] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [changed, setChanged] = useState<TaskChange | null>(null);
  // Offers to discard unsaved text only once saving it has failed.
  const [saveFailed, setSaveFailed] = useState(false);
  const pictures = usePictures(draft?.body ?? "");
  const subtaskInput = useRef<HTMLInputElement>(null);
  const [linked, setLinked] = useState<{ id: string; title: string }[]>([]);

  const update = useCallback((change: (current: TaskDraft | null) => TaskDraft | null) => {
    draftRef.current = change(draftRef.current);
    setDraft(draftRef.current);
  }, []);

  const load = useCallback(async () => {
    setError("");
    setSaveFailed(false);
    try {
      const task = await invoke<TaskDetail>("get_task", { taskId });
      // Shown when it arrives; the task does not wait for it.
      void invoke<{ id: string; title: string }[]>("linked_notes", { taskId }).then(setLinked).catch(() => setLinked([]));
      update((current) => ({ ...openDraft(task), revision: (current?.revision ?? -1) + 1 }));
    } catch (reason) {
      setError(problem(reason, "Could not load the task."));
    }
  }, [taskId, update]);

  useEffect(() => {
    rootRef.current?.focus();
    void load();
  }, [load]);

  useEffect(() => {
    void invoke<boolean>("task_timer", { taskId }).then(setTimer).catch(() => setTimer(null));
  }, [taskId]);

  // Who the task can go to depends on its project; the names arrive after the task is shown.
  const projectOfTask = draft?.task.projectId ?? null;
  const hasTask = draft !== null;
  useEffect(() => {
    if (!hasTask) return;
    let current = true;
    void invoke<Person[]>("task_people", { taskId }).then((list) => current && setPeople(list)).catch(() => current && setPeople(null));
    return () => { current = false; };
  }, [taskId, projectOfTask, hasTask]);

  /** Runs writes one after another, so quick successive choices are all kept. */
  const enqueue = useCallback((work: () => Promise<void>, fallback: string): Promise<boolean> => {
    const result = queueRef.current.then(async () => {
      setPending((count) => count + 1);
      setError("");
      setMessage("");
      try {
        await work();
        return true;
      } catch (reason) {
        setError(problem(reason, fallback));
        return false;
      } finally {
        setPending((count) => count - 1);
      }
    });
    queueRef.current = result;
    return result;
  }, []);

  const send = useCallback(async (edit: TaskEdit) => {
    const task = await invoke<TaskDetail>("update_task", { taskId, edit });
    onChanged();
    return task;
  }, [onChanged, taskId]);

  const edit = useCallback((change: TaskEdit) => void (lastEdit.current = enqueue(async () => {
    const row = EDIT_ROWS[change.field];
    if (row) setChanged({ row, saved: false });
    try {
      const task = await send(change);
      update((current) => current && receiveTask(current, task));
    } catch (reason) {
      setChanged(null);
      throw reason;
    }
    if (!row) return;
    setChanged({ row, saved: true });
    setMessage(`✓ ${ROW_NAMES[row]} saved.`);
  }, "Could not save the task.")), [enqueue, send, update]);

  // The confirmation on a row fades after a moment.
  useEffect(() => {
    if (!changed?.saved) return;
    const timer = window.setTimeout(() => {
      setChanged(null);
      setMessage((current) => current.startsWith("✓") ? "" : current);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [changed]);

  const writeText = useCallback(() => enqueue(async () => {
    const before = draftRef.current;
    if (!before) return;
    if (!before.title.trim()) update((current) => current && { ...current, title: current.task.title });
    else if (titleChanged(before)) {
      const sent = before.title;
      const task = await send({ field: "title", value: sent });
      update((current) => current && receiveTask(current.title === sent ? { ...current, title: current.task.title } : current, task));
    }
    const latest = draftRef.current!;
    if (bodyChanged(latest)) {
      const version = latest.base.version;
      if (!version) throw "OpenTodo did not return the text version. Edit it in OpenTodo.";
      const sent = latest.body;
      const task = await send({ field: "description", value: sent, bodyVersion: version });
      update((current) => current && savedBody(current, task, sent));
      setMessage("Saved.");
    }
  }, "Could not save the task."), [enqueue, send, update]);

  const saveText = useCallback(async () => {
    const saved = await writeText();
    setSaveFailed(!saved);
    return saved;
  }, [writeText]);

  const unsaved = draft !== null && (titleChanged(draft) || bodyChanged(draft));

  // Unsaved text holds the window open when another one takes focus.
  useEffect(() => {
    onUnsaved(unsaved);
    void invoke("set_capture_pinned", { pinned: pinned || unsaved }).catch(() => undefined);
  }, [onUnsaved, pinned, unsaved]);
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  // Leaving releases a hold that was only there for unsaved text.
  useEffect(() => () => {
    onUnsaved(false);
    if (!pinnedRef.current) void invoke("set_capture_pinned", { pinned: false }).catch(() => undefined);
  }, [onUnsaved]);

  const leave = useCallback(async (then: () => void) => {
    if (await saveText()) then();
  }, [saveText]);

  const trash = useCallback(() => {
    if (!onDeleted) return;
    void leave(() => void enqueue(async () => {
      const { count } = await invoke<{ count: number }>("delete_task", { taskId });
      onDeleted(taskId, count);
    }, "Could not delete the task."));
  }, [enqueue, leave, onDeleted, taskId]);

  const toggleCompleted = useCallback(() => void enqueue(async () => {
    const task = draftRef.current?.task;
    if (!task) return;
    const change = await invoke<{ applied: boolean; task: TaskDetail; progress: string | null; subtasks: number }>("set_task_completed", {
      taskId,
      completed: !task.completed,
      expectedDue: task.due,
    });
    update((current) => current && receiveTask(current, change.task));
    onChanged();
    if (!change.applied) setMessage("This task had changed elsewhere. Nothing was written; here is how it is now.");
    else if (change.progress) setMessage(`Checked in: ${change.progress}.`);
    else if (change.task.completed) setMessage(change.subtasks > 0 ? `Task and ${change.subtasks} ${change.subtasks === 1 ? "subtask" : "subtasks"} completed.` : "Task completed.");
    else if (task.completed) setMessage("Task reopened.");
    else setMessage(`Completed this occurrence. Next: ${change.task.due ?? "no date"}.`);
  }, "Could not update the task."), [enqueue, onChanged, taskId, update]);

  const { attachments, addFiles, remove, upload } = useAttachments({
    active: draft !== null,
    count: (list) => list.filter((attachment) => !attachment.serverId).length,
    onAdded: (added: Attachment[]) => void enqueue(async () => {
      const { failures } = await upload("task", taskId, added);
      if (failures.length > 0) throw failures.join(" ");
      setMessage(added.length === 1 ? "File attached." : "Files attached.");
    }, "Could not attach the file."),
    onProblem: setError,
  });

  const addLink = useCallback((url: string, idempotencyKey: string) => enqueue(async () => {
    await invoke("add_task_link", { taskId, url, idempotencyKey });
    setMessage("Link added.");
  }, "Could not add the link."), [enqueue, taskId]);

  const toggleTimer = useCallback(() => void enqueue(async () => {
    if (timerRef.current === null) return;
    const running = await invoke<boolean>("set_task_timer", { taskId, running: !timerRef.current });
    timerRef.current = running;
    setTimer(running);
    setMessage(running ? "Timer started." : "Timer stopped.");
  }, "Could not switch the timer."), [enqueue, taskId]);

  const openMenu = useCallback((next: TaskMenu) => {
    setError("");
    setMessage("");
    if (next === "date" && draftRef.current?.task.recurrence) setMessage("Change the dates of a repeating task in OpenTodo.");
    else setMenu(next);
  }, []);

  const loaded = draft !== null;
  useEffect(() => {
    const wanted = startRef.current;
    if (!loaded || !wanted) return;
    startRef.current = undefined;
    if (wanted === "title") {
      titleRef.current?.focus();
      titleRef.current?.select();
    } else {
      quickMenu.current = wanted;
      openMenu(wanted);
    }
  }, [loaded, openMenu]);

  const closeMenu = useCallback(() => {
    setMenu(null);
    const quick = quickMenu.current;
    quickMenu.current = null;
    // A shortcut from the list goes back once its change is written.
    if (quick) void lastEdit.current.then((saved) => { if (saved) void leave(onBack); });
  }, [leave, onBack]);

  // Keys keep working after a picker leaves the document.
  useEffect(() => {
    if (menu === null && !isTyping(document.activeElement)) rootRef.current?.focus();
  }, [menu]);

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (event.isComposing) return;
      const typing = isTyping(event.target);
      const plain = !command && !event.altKey && !typing && !menu;
      const choose = (next: TaskMenu) => { if (draftRef.current) openMenu(next); };
      if (help) {
        if (event.key === "Escape" || event.key === "?") setHelp(false);
        else if (!command) event.preventDefault();
        else return;
      } else if (event.key === "Escape") {
        if (menu) closeMenu();
        else if (typing) {
          // The first Escape leaves the field, so that single keys work again.
          rootRef.current?.focus();
          void saveText();
        } else void leave(onBack);
      } else if (plain && event.key === "?") setHelp(true);
      else if (plain && event.key === "c") toggleCompleted();
      else if (plain && event.key === "y") toggleTimer();
      else if (plain && ["1", "2", "3", "4"].includes(event.key)) {
        if (draftRef.current) edit({ field: "priority", value: Number(event.key) });
      } else if (plain && event.key === "s") choose("date");
      else if (plain && event.key === "d") choose("deadline");
      else if (plain && event.key === "S") choose("start");
      else if (plain && event.key === "r") choose("repeat");
      else if (plain && event.key === "L") choose("label");
      else if (plain && event.key === "m") choose("project");
      else if (plain && event.key === "A" && draftRef.current && assignable(peopleRef.current, draftRef.current.task)) choose("assignee");
      else if (plain && event.key === "+") choose("add");
      else if (plain && event.key === "a") subtaskInput.current?.focus();
      else if (plain && event.key === "F2") {
        titleRef.current?.focus();
        titleRef.current?.select();
      } else if (plain && event.key === "Enter" && event.target === rootRef.current) editorRef.current?.focus();
      else if (command && event.key === "Enter") void saveText();
      else if (command && key === "d") toggleCompleted();
      else if (command && key === "t") toggleTimer();
      else if (command && key === "o") void leave(() => onOpenInWeb(taskId));
      else if (command && onDeleted && (event.key === "Backspace" || event.key === "Delete")) trash();
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [closeMenu, edit, help, leave, menu, onBack, onDeleted, onOpenInWeb, openMenu, saveText, trash, taskId, toggleCompleted, toggleTimer]);

  useLayoutEffect(() => {
    const title = titleRef.current;
    if (!title) return;
    title.style.height = "auto";
    title.style.height = `${title.scrollHeight}px`;
  }, [draft?.title]);

  const task = draft?.task;
  const editable = task !== undefined && task.descriptionEditable && draft!.base.text.length <= MAX_EDITABLE_CHARS;

  return (
    <div className="task-view" ref={rootRef} tabIndex={-1}>
      <div className="capture-input-row">
        <button className="capture-icon-button" type="button" onClick={() => void leave(onBack)} aria-label="Back" title="Back (Escape)">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l-5 5 5 5" /></svg>
        </button>
        {draft ? (
          <textarea
            className="task-view-title"
            ref={titleRef}
            rows={1}
            maxLength={500}
            aria-label="Task title"
            data-completed={draft.task.completed || undefined}
            value={draft.title}
            onChange={(event) => {
              const title = event.currentTarget.value.replace(/\n/g, " ");
              update((current) => current && { ...current, title });
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.blur();
            }}
            onBlur={() => { if (draftRef.current && titleChanged(draftRef.current)) void saveText(); }}
          />
        ) : <h1 className="task-view-title">{error ? "Task" : "Loading task…"}</h1>}
        {!windowed && (
          <button className="capture-icon-button" type="button" onClick={() => void leave(onDismiss)} aria-label="Close">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg>
          </button>
        )}
      </div>

      {draft && task && (menu ? (
        <PropertySheet
          key={menu}
          menu={menu}
          task={task}
          suggestions={suggestions}
          people={people}
          onClose={closeMenu}
          onOpen={openMenu}
          onEdit={edit}
          onLink={addLink}
          onOpenInWeb={() => void leave(() => onOpenInWeb(taskId))}
        />
      ) : (
        <div className="task-body">
          <div className="task-view-description">
            <Suspense fallback={null}>
              <MarkdownEditor
                key={draft.revision}
                handle={editorRef}
                label="Task description"
                autoFocus={false}
                resolveImage={pictures.resolve}
                pictures={pictures.version}
                value={draft.body}
                readOnly={!editable}
                onChange={(body) => update((current) => current && { ...current, body })}
                onSave={() => void saveText()}
              />
            </Suspense>
          </div>
          {!editable && <p className="search-hint">This description can only be edited in OpenTodo.</p>}
          <PropertyList task={task} change={changed} suggestions={suggestions} people={people} timer={timer} onTimer={toggleTimer} onOpen={openMenu} />
          <SubtaskList
            key={`${taskId}:${task.completed}`}
            taskId={taskId}
            inputRef={subtaskInput}
            onOpen={onOpenSubtask && ((id) => void leave(() => onOpenSubtask(id)))}
            onChanged={onChanged}
            onProblem={setError}
          />
          <ReminderList key={`${taskId}:${task.due}:${task.deadline}`} taskId={taskId} due={task.due} deadline={task.deadline} onProblem={setError} />
          <CommentList key={`comments:${taskId}`} taskId={taskId} people={people} onProblem={setError} />
          <HistoryList key={`history:${taskId}`} id={taskId} />
          <ActivityList key={`activity:${taskId}`} scope="task" id={taskId} />
          <TimeLog key={`time:${taskId}`} taskId={taskId} onProblem={setError} />
          {linked.length > 0 && (
            <section className="task-notes" aria-label="Notes that link to this task">
              <h3>Linked notes</h3>
              {linked.map((note) => (
                <button
                  type="button"
                  className="toolbar-item"
                  key={note.id}
                  onClick={() => (onOpenNote ? onOpenNote(note.id) : void invoke("open_note_in_pwa", { noteId: note.id }).catch((reason) => setError(String(reason))))}
                >
                  <svg viewBox="0 0 20 20" aria-hidden="true"><path d={NOTE_ICON} /></svg>
                  <span>{note.title || "Untitled"}</span>
                </button>
              ))}
            </section>
          )}
        </div>
      ))}

      {attachments.length > 0 && (
        <div className="task-attachments">
          <AttachmentChips attachments={attachments} locked={pending > 0} onRemove={(attachment) => remove(attachment.id)} />
        </div>
      )}

      {(error || message || unsaved) && (
        <p className={`search-hint task-status${error ? " capture-inline-error" : ""}`} role="status">
          {error || message || `Unsaved changes. ${MOD_KEY}+Enter saves; the window stays open until then.`}
          {saveFailed && unsaved && <button type="button" className="note-footer-button" onClick={() => void load()}>Discard and reload</button>}
        </p>
      )}

      <footer className="capture-footer">
        <button className="note-footer-button" type="button" disabled={!task || pending > 0} onClick={toggleCompleted}>
          {task?.completed ? "Reopen" : "Complete"} <kbd>{MOD_KEY}D</kbd>
        </button>
        <button className="note-footer-button" type="button" onClick={() => void leave(() => onOpenInWeb(taskId))}>
          Open in OpenTodo <kbd>{MOD_KEY}O</kbd>
        </button>
        {onDeleted && (
          <button className="note-footer-button" type="button" disabled={!task || pending > 0} onClick={trash}>
            Delete <kbd>{MOD_KEY}⌫</kbd>
          </button>
        )}
        <span className="capture-spacer" />
        <AttachmentControls disabled={!task} pinned={pinned} onTogglePin={onTogglePin} onFiles={addFiles} />
        <button type="button" className="note-footer-button" onClick={() => setHelp(true)}>Keys <kbd>?</kbd></button>
      </footer>
      {help && <ShortcutSheet sections={taskShortcuts(MOD_KEY, Boolean(onDeleted))} onClose={() => setHelp(false)} />}
    </div>
  );
}
