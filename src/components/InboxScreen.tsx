import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon, type IconName } from "./Icon";
import type { InboxTask } from "../data/tasks";

const captureActions: { label: string; icon: IconName }[] = [
  { label: "Pick a date", icon: "calendar" },
  { label: "Priority", icon: "priority" },
  { label: "Project", icon: "folder" },
  { label: "Label", icon: "label" },
];

export function InboxScreen({
  captureRequest,
  draft,
  tasks,
  showCompleted,
  showTrash,
  loadingTasks,
  creatingTask,
  busyTaskId,
  onDraftChange,
  onCreateTask,
  onToggleCompleted,
  onToggleTrash,
  onUpdateTask,
  onCompleteTask,
  onTrashTask,
  onRestoreTask,
  onUnavailable,
}: {
  captureRequest: number;
  draft: string;
  tasks: InboxTask[];
  showCompleted: boolean;
  showTrash: boolean;
  loadingTasks: boolean;
  creatingTask: boolean;
  busyTaskId: string | null;
  onDraftChange: (draft: string) => void;
  onCreateTask: (title: string) => void;
  onToggleCompleted: () => void;
  onToggleTrash: () => void;
  onUpdateTask: (taskId: string, title: string, description: string) => Promise<void>;
  onCompleteTask: (taskId: string, completed: boolean) => void;
  onTrashTask: (taskId: string) => void;
  onRestoreTask: (taskId: string) => void;
  onUnavailable: (label: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [detailTitle, setDetailTitle] = useState("");
  const [detailDescription, setDetailDescription] = useState("");
  const [savingDetails, setSavingDetails] = useState(false);

  const selectedTask = tasks.find((task) => task.id === openTaskId) ?? null;

  useEffect(() => {
    if (!selectedTask) {
      setOpenTaskId(null);
      setSelectedTaskId(null);
      return;
    }
    setDetailTitle(selectedTask.title);
    setDetailDescription(selectedTask.description);
  }, [selectedTask?.id]);

  useEffect(() => {
    if (captureRequest > 0) inputRef.current?.focus();
  }, [captureRequest]);

  useEffect(() => {
    function handleTaskKeys(event: KeyboardEvent) {
      const target = event.target;
      const isEditing = target instanceof HTMLElement
        && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (event.isComposing || event.repeat || isEditing || event.metaKey || event.ctrlKey || event.altKey) return;
      const selectedIndex = tasks.findIndex((task) => task.id === selectedTaskId);
      if (event.key === "Escape" && openTaskId) {
        event.preventDefault();
        setOpenTaskId(null);
        return;
      }
      if (event.key === "Enter" && selectedTaskId) {
        event.preventDefault();
        setOpenTaskId(selectedTaskId);
        return;
      }
      if (event.key.toLowerCase() === "r" && showTrash && selectedIndex >= 0) {
        event.preventDefault();
        onRestoreTask(tasks[selectedIndex].id);
        return;
      }
      if (event.key === "j" || event.key === "ArrowDown" || event.key === "k" || event.key === "ArrowUp") {
        if (tasks.length === 0) return;
        event.preventDefault();
        const direction = event.key === "j" || event.key === "ArrowDown" ? 1 : -1;
        const nextIndex = selectedIndex < 0
          ? (direction > 0 ? 0 : tasks.length - 1)
          : Math.min(tasks.length - 1, Math.max(0, selectedIndex + direction));
        setSelectedTaskId(tasks[nextIndex].id);
        return;
      }
      if (!showTrash && (event.key === "c" || event.key === "x") && selectedIndex >= 0) {
        event.preventDefault();
        onCompleteTask(tasks[selectedIndex].id, !showCompleted);
      }
    }
    window.addEventListener("keydown", handleTaskKeys);
    return () => window.removeEventListener("keydown", handleTaskKeys);
  }, [onCompleteTask, onRestoreTask, openTaskId, selectedTaskId, showCompleted, showTrash, tasks]);

  function submitDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.trim() && !creatingTask) onCreateTask(draft);
  }

  return (
    <section className="inbox-screen" aria-labelledby="inbox-title">
      <header className="view-header inbox-header">
        <button className="icon-button header-sidebar-toggle" type="button" aria-label="Toggle sidebar" onClick={() => document.body.classList.toggle("sidebar-hidden")}>
          <Icon name="sidebar" />
        </button>
        <h1 id="inbox-title">{showTrash ? "Trash" : "Inbox"}</h1>
        <p className="inbox-context">Capture first. Organize when you are ready.</p>
        <div className="header-actions">
          <button className={`completed-toggle${showCompleted ? " is-active" : ""}`} type="button" onClick={onToggleCompleted} aria-pressed={showCompleted}>
            {showCompleted ? "Active tasks" : "Completed"}
          </button>
          <button className={`completed-toggle${showTrash ? " is-active" : ""}`} type="button" onClick={onToggleTrash} aria-pressed={showTrash}>
            {showTrash ? "Inbox" : "Trash"}
          </button>
          <button className="icon-button" type="button" aria-label="Filter inbox" onClick={() => onUnavailable("Inbox filters")}><Icon name="filter" /></button>
          <button className="icon-button" type="button" aria-label="Inbox options" onClick={() => onUnavailable("Inbox options")}><Icon name="more" /></button>
        </div>
      </header>

      {!showCompleted && !showTrash && <form className="quick-add" onSubmit={submitDraft}>
        <span className="quick-add-plus"><Icon name="add" size={22} /></span>
        <input ref={inputRef} value={draft} onChange={(event) => onDraftChange(event.currentTarget.value)} placeholder="Add a task to your Inbox…" aria-label="Add a task to your Inbox" />
        <div className="quick-add-actions">
          {captureActions.map((action) => (
            <button key={action.label} className="icon-button" type="button" aria-label={action.label} onClick={() => onUnavailable(action.label)}>
              <Icon name={action.icon} size={19} />
            </button>
          ))}
          <button className="task-submit" type="submit" disabled={creatingTask || !draft.trim()}>{creatingTask ? "Saving…" : "Add"}</button>
          <kbd>Q</kbd>
        </div>
      </form>}

      <div className={`inbox-content${tasks.length ? " has-tasks" : ""}${selectedTask ? " has-detail" : ""}`}>
        <div className="task-list-column">
          {loadingTasks ? <p className="loading-tasks" role="status">Loading tasks from this device…</p> : tasks.length ? (
            <ul className="task-list" aria-label={showTrash ? "Trashed Inbox tasks" : showCompleted ? "Completed Inbox tasks" : "Inbox tasks"}>
              {tasks.map((task) => (
                <li className={`task-row${selectedTaskId === task.id ? " is-selected" : ""}${showCompleted || showTrash ? " is-completed" : ""}`} key={task.id}>
                  <button className={`task-check${showTrash ? " is-restore" : showCompleted ? " is-checked" : ""}`} type="button" aria-label={`${showTrash ? "Restore" : showCompleted ? "Reopen" : "Complete"} ${task.title}`} disabled={busyTaskId === task.id} onClick={() => showTrash ? onRestoreTask(task.id) : onCompleteTask(task.id, !showCompleted)}>
                    {showTrash ? <Icon name="restore" size={13} /> : showCompleted && <Icon name="check" size={12} />}
                  </button>
                  <button className="task-title" type="button" aria-current={selectedTaskId === task.id ? "true" : undefined} onClick={() => { setSelectedTaskId(task.id); setOpenTaskId(task.id); }}>{task.title}</button>
                  {task.pendingSync && <span className="task-sync-state">Pending sync</span>}
                </li>
              ))}
            </ul>
          ) : <div className="empty-inbox" aria-live="polite">
          <div className="empty-art" aria-hidden="true">
            <svg viewBox="0 0 150 112" fill="none">
              <path d="M22 94h106M31 89l16-6h56l16 6M47 83l8-21h40l8 21" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M75 9c-24 0-43 19-43 43 0 11 4 21 11 29M75 9c24 0 43 19 43 43 0 11-4 21-11 29" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <path d="M77 46 112 22 96 61l-7-13-12-2Z" fill="currentColor" />
              <path d="m77 46 19 2 16-26-35 24Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              <path d="M75 48c-1 8-5 14-10 19" stroke="currentColor" strokeWidth="1.8" strokeDasharray="3 5" strokeLinecap="round" />
            </svg>
          </div>
          <span className="empty-eyebrow">{showTrash ? "Nothing to restore" : showCompleted ? "Nothing to review" : "A clear place to start"}</span>
          <h2>{showTrash ? "The Trash is empty." : showCompleted ? "No completed Inbox tasks yet." : "Your inbox is ready for what’s next."}</h2>
          <p>{showTrash ? "Deleted Inbox tasks will appear here until they are restored or purged by the server." : showCompleted ? "Completed Inbox tasks will appear here." : "New tasks are saved on this device and synchronize automatically when the server is available."}</p>
          </div>}
        </div>
        {selectedTask && <aside className="task-detail" aria-labelledby="task-detail-title">
          <div className="task-detail-header">
            <div><span className="detail-eyebrow">{showCompleted ? "Completed task" : "Inbox task"}</span><h2 id="task-detail-title">Task details</h2></div>
            <button className="icon-button" type="button" aria-label="Close task details" onClick={() => setOpenTaskId(null)}><Icon name="close" size={17} /></button>
          </div>
          <form onSubmit={async (event) => {
            event.preventDefault();
            setSavingDetails(true);
            try {
              await onUpdateTask(selectedTask.id, detailTitle, detailDescription);
            } finally {
              setSavingDetails(false);
            }
          }}>
            <label className="detail-field"><span>Title</span><input value={detailTitle} maxLength={10000} disabled={showTrash} onChange={(event) => setDetailTitle(event.currentTarget.value)} /></label>
            <label className="detail-field"><span>Description</span><textarea value={detailDescription} rows={7} disabled={showTrash || selectedTask.hasRichNotes} onChange={(event) => setDetailDescription(event.currentTarget.value)} placeholder="Add a description…" /></label>
            {selectedTask.hasRichNotes && <p className="detail-sync-note">This task uses rich notes. Editing them is not supported yet; the existing content is preserved.</p>}
            <div className="detail-actions">
              {!showTrash && <button className="detail-primary" type="submit" disabled={savingDetails || !detailTitle.trim()}>{savingDetails ? "Saving…" : "Save changes"}</button>}
              {showTrash ? <button className="detail-primary" type="button" disabled={busyTaskId === selectedTask.id} onClick={() => onRestoreTask(selectedTask.id)}>Restore task</button> : <button className="detail-secondary" type="button" disabled={busyTaskId === selectedTask.id} onClick={() => onCompleteTask(selectedTask.id, !showCompleted)}>{showCompleted ? "Reopen task" : "Complete task"}</button>}
              {!showTrash && <button className="detail-secondary" type="button" disabled={busyTaskId === selectedTask.id} onClick={() => onTrashTask(selectedTask.id)}>Move to Trash</button>}
            </div>
          </form>
          {selectedTask.pendingSync && <p className="detail-sync-note">Changes are saved locally and queued for synchronization.</p>}
        </aside>}
      </div>
    </section>
  );
}
