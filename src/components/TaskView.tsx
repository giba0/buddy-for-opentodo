import { invoke } from "@tauri-apps/api/core";
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AttachmentChips, AttachmentControls } from "./AttachmentControls";
import type { CaptureSuggestions } from "./captureSuggestions";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { MOD_KEY } from "./platform";
import { EDIT_ROWS, PropertyList, PropertySheet, ROW_NAMES, type TaskChange, type TaskMenu } from "./TaskProperties";
import { bodyChanged, openDraft, receiveTask, savedBody, titleChanged, type TaskDetail, type TaskDraft, type TaskEdit } from "./taskModel";
import { useAttachments, type Attachment } from "./useAttachments";

const MAX_EDITABLE_CHARS = 20_000;

type TaskViewProps = {
  taskId: string;
  suggestions: CaptureSuggestions | null;
  pinned: boolean;
  onTogglePin: () => void;
  /** Reports unsaved text, which must survive Quick Add being summoned again. */
  onUnsaved: (unsaved: boolean) => void;
  onBack: () => void;
  onChanged: () => void;
  onOpenInWeb: (taskId: string) => void;
  onDismiss: () => void;
};

function problem(reason: unknown, fallback: string): string {
  return typeof reason === "string" ? reason : fallback;
}

export function TaskView({ taskId, suggestions, pinned, onTogglePin, onUnsaved, onBack, onChanged, onOpenInWeb, onDismiss }: TaskViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<MarkdownEditorHandle>(null);
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const draftRef = useRef(draft);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const [menu, setMenu] = useState<TaskMenu | null>(null);
  const [timer, setTimer] = useState<boolean | null>(null);
  const timerRef = useRef(timer);
  timerRef.current = timer;
  const [pending, setPending] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [changed, setChanged] = useState<TaskChange | null>(null);
  // Offers to discard unsaved text only once saving it has failed.
  const [saveFailed, setSaveFailed] = useState(false);

  const update = useCallback((change: (current: TaskDraft | null) => TaskDraft | null) => {
    draftRef.current = change(draftRef.current);
    setDraft(draftRef.current);
  }, []);

  const load = useCallback(async () => {
    setError("");
    setSaveFailed(false);
    try {
      const task = await invoke<TaskDetail>("get_task", { taskId });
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

  const edit = useCallback((change: TaskEdit) => void enqueue(async () => {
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
  }, "Could not save the task."), [enqueue, send, update]);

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

  const toggleCompleted = useCallback(() => void enqueue(async () => {
    const task = draftRef.current?.task;
    if (!task) return;
    const change = await invoke<{ applied: boolean; task: TaskDetail }>("set_task_completed", {
      taskId,
      completed: !task.completed,
      expectedDue: task.due,
    });
    update((current) => current && receiveTask(current, change.task));
    onChanged();
    if (!change.applied) setMessage("This task had changed elsewhere. Nothing was written; here is how it is now.");
    else if (change.task.completed) setMessage("Task completed.");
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

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (event.isComposing) return;
      if (event.key === "Escape") {
        if (menu) setMenu(null);
        else void leave(onBack);
      } else if (command && event.key === "Enter") void saveText();
      else if (command && key === "d") toggleCompleted();
      else if (command && key === "t") toggleTimer();
      else if (command && key === "o") void leave(() => onOpenInWeb(taskId));
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [leave, menu, onBack, onOpenInWeb, saveText, taskId, toggleCompleted, toggleTimer]);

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
        <button className="capture-icon-button" type="button" onClick={() => void leave(onDismiss)} aria-label="Close Quick Add">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg>
        </button>
      </div>

      {draft && task && (menu ? (
        <PropertySheet
          key={menu}
          menu={menu}
          task={task}
          suggestions={suggestions}
          onClose={() => { setMenu(null); rootRef.current?.focus(); }}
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
                resolveImage={() => undefined}
                value={draft.body}
                readOnly={!editable}
                onChange={(body) => update((current) => current && { ...current, body })}
                onSave={() => void saveText()}
              />
            </Suspense>
          </div>
          {!editable && <p className="search-hint">This description can only be edited in OpenTodo.</p>}
          <PropertyList task={task} change={changed} suggestions={suggestions} timer={timer} onTimer={toggleTimer} onOpen={openMenu} />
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
        <span className="capture-spacer" />
        <AttachmentControls disabled={!task} pinned={pinned} onTogglePin={onTogglePin} onFiles={addFiles} />
        <span className="capture-key-help"><kbd>Esc</kbd></span>
      </footer>
    </div>
  );
}
