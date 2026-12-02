import { useCallback, useEffect, useRef, useState } from "react";
import { InboxScreen } from "./InboxScreen";
import { Icon, type IconName } from "./Icon";
import { createInboxTask, getSyncStatus, listInboxTasks, moveInboxTaskToTrash, restoreInboxTask, retryBlockedSync, setInboxTaskCompleted, synchronizeNow, updateInboxTask, type InboxTask, type SyncStatus } from "../data/tasks";

interface NavigationItem {
  label: string;
  icon: IconName;
  shortcut?: string;
}

const primaryNavigation: NavigationItem[] = [
  { label: "Inbox", icon: "inbox", shortcut: "g i" },
  { label: "Today", icon: "today", shortcut: "g t" },
  { label: "Upcoming", icon: "upcoming", shortcut: "g u" },
  { label: "Next", icon: "next", shortcut: "g ⇧N" },
  { label: "Waiting", icon: "waiting", shortcut: "g ⇧W" },
  { label: "Calendar", icon: "calendar", shortcut: "g w" },
  { label: "Anytime", icon: "anytime", shortcut: "g n" },
  { label: "Someday", icon: "someday", shortcut: "g o" },
  { label: "Focus", icon: "focus", shortcut: "g ⇧F" },
];

function NavButton({ item, selected, onClick }: { item: NavigationItem; selected: boolean; onClick: () => void }) {
  return (
    <button className={`nav-item${selected ? " is-selected" : ""}`} type="button" onClick={onClick}>
      <Icon name={item.icon} size={19} />
      <span>{item.label}</span>
      {item.shortcut && <kbd>{item.shortcut}</kbd>}
    </button>
  );
}

export function DesktopShell() {
  const [activeView, setActiveView] = useState("Inbox");
  const [notice, setNotice] = useState("");
  const [moreExpanded, setMoreExpanded] = useState(false);
  const [captureRequest, setCaptureRequest] = useState(0);
  const [taskDraft, setTaskDraft] = useState("");
  const [showCompleted, setShowCompleted] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [inboxTasks, setInboxTasks] = useState<InboxTask[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(true);
  const [creatingTask, setCreatingTask] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const syncInFlight = useRef(false);

  const requestCapture = useCallback(() => {
    setActiveView("Inbox");
    setNotice("");
    setCaptureRequest((current) => current + 1);
  }, []);

  useEffect(() => {
    function handleQuickCapture(event: KeyboardEvent) {
      const target = event.target;
      const isEditing = target instanceof HTMLElement
        && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (event.isComposing || event.repeat || isEditing || event.key.toLowerCase() !== "q"
        || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;

      event.preventDefault();
      requestCapture();
    }

    window.addEventListener("keydown", handleQuickCapture);
    return () => window.removeEventListener("keydown", handleQuickCapture);
  }, [requestCapture]);

  const refreshInbox = useCallback(async () => {
    const tasks = await listInboxTasks(showCompleted, showTrash);
    setInboxTasks(tasks);
    setLoadingTasks(false);
  }, [showCompleted, showTrash]);

  const runSync = useCallback(async () => {
    if (syncInFlight.current) return;
    syncInFlight.current = true;
    try {
      const status = await synchronizeNow();
      setSyncStatus(status);
      await refreshInbox();
    } catch (error) {
      const message = typeof error === "string" ? error : "Synchronization could not finish. Pending changes remain on this device.";
      setSyncStatus((current) => ({
        state: "error",
        pendingCount: current?.pendingCount ?? 0,
        blockedCount: current?.blockedCount ?? 0,
        cursor: current?.cursor ?? 0,
        lastSyncedAt: current?.lastSyncedAt ?? null,
        message,
      }));
      void refreshInbox().catch(() => undefined);
    } finally {
      syncInFlight.current = false;
    }
  }, [refreshInbox]);

  useEffect(() => {
    let active = true;
    const loadStatus = async () => {
      try {
        const status = await getSyncStatus();
        if (active) setSyncStatus(status);
      } catch {
        if (active) setNotice("Could not read synchronization status.");
      }
      try {
        await refreshInbox();
      } catch {
        if (active) setNotice("Could not load locally stored tasks.");
        if (active) setLoadingTasks(false);
      }
    };
    void loadStatus();
    const timer = window.setInterval(() => { void loadStatus(); }, 5_000);
    const handleResume = () => { void runSync(); };
    window.addEventListener("online", handleResume);
    window.addEventListener("focus", handleResume);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("online", handleResume);
      window.removeEventListener("focus", handleResume);
    };
  }, [refreshInbox, runSync]);

  function showUnavailable(label: string) {
    setNotice(`${label} is not available yet.`);
  }

  async function createTask(title: string) {
    if (creatingTask) return;
    setCreatingTask(true);
    try {
      if (showCompleted || showTrash) {
        setShowCompleted(false);
        setShowTrash(false);
      }
      const task = await createInboxTask(title);
      setInboxTasks((current) => [...current, task].sort((left, right) => left.position - right.position));
      setTaskDraft("");
      setNotice("");
    } catch (error) {
      setNotice(typeof error === "string" ? error : "Could not save the task locally.");
    } finally {
      setCreatingTask(false);
    }
  }

  async function saveTask(taskId: string, title: string, description: string) {
    setBusyTaskId(taskId);
    try {
      const task = await updateInboxTask(taskId, title, description);
      setInboxTasks((current) => current.map((item) => item.id === task.id ? task : item));
      setNotice("");
    } catch (error) {
      setNotice(typeof error === "string" ? error : "Could not save the task changes.");
    } finally {
      setBusyTaskId(null);
    }
  }

  async function completeTask(taskId: string, completed: boolean) {
    if (busyTaskId) return;
    setBusyTaskId(taskId);
    try {
      await setInboxTaskCompleted(taskId, completed);
      await refreshInbox();
      setNotice("");
    } catch (error) {
      setNotice(typeof error === "string" ? error : "Could not update the task status.");
    } finally {
      setBusyTaskId(null);
    }
  }

  async function trashTask(taskId: string) {
    if (busyTaskId) return;
    setBusyTaskId(taskId);
    try {
      await moveInboxTaskToTrash(taskId);
      await refreshInbox();
      setNotice("Task moved to Trash. You can restore it from the Trash view.");
    } catch (error) {
      setNotice(typeof error === "string" ? error : "Could not move the task to the Trash.");
    } finally {
      setBusyTaskId(null);
    }
  }

  async function restoreTask(taskId: string) {
    if (busyTaskId) return;
    setBusyTaskId(taskId);
    try {
      await restoreInboxTask(taskId);
      await refreshInbox();
      setNotice("Task restored to the Inbox.");
    } catch (error) {
      setNotice(typeof error === "string" ? error : "Could not restore the task.");
    } finally {
      setBusyTaskId(null);
    }
  }

  function toggleCompletedView() {
    setLoadingTasks(true);
    setShowTrash(false);
    setShowCompleted((current) => !current);
  }

  function toggleTrashView() {
    setLoadingTasks(true);
    setShowCompleted(false);
    setShowTrash((current) => !current);
  }

  async function handleSyncButton() {
    if ((syncStatus?.blockedCount ?? 0) > 0) {
      try {
        await retryBlockedSync();
      } catch {
        setNotice("Could not retry the refused changes.");
        return;
      }
    }
    void runSync();
  }

  const syncLabel = syncStatus?.state === "syncing" ? "Syncing…"
    : syncStatus?.state === "offline" ? "Offline"
      : syncStatus?.state === "unauthenticated" ? "Reconnect required"
        : syncStatus?.state === "locked" ? "Encryption not supported"
          : syncStatus?.state === "restricted" ? "Write access required"
            : syncStatus?.state === "needsAttention" ? `${syncStatus.blockedCount} changes need attention`
              : syncStatus?.pendingCount ? `${syncStatus.pendingCount} changes pending`
                : syncStatus?.state === "synced" ? "All changes synced" : "Checking sync…";

  return (
    <div className="desktop-shell">
      <aside className="app-sidebar" aria-label="Main navigation">
        <div className="sidebar-brand">
          <span className="workspace-mark"><Icon name="workspace" size={18} /></span>
          <span className="workspace-name">OpenTodo</span>
          <span className="desktop-badge">DESKTOP</span>
        </div>

        <div className="workspace-switcher">
          <span className="workspace-avatar">W</span>
          <span className="workspace-name">Workspace</span>
          <Icon name="chevron" size={16} />
          <button className="icon-button search-button" type="button" aria-label="Search" onClick={() => showUnavailable("Search")}><Icon name="search" size={19} /></button>
        </div>

        <div className="sidebar-actions">
          <button className="add-task-nav" type="button" onClick={requestCapture}>
            <span className="add-task-icon"><Icon name="add" size={18} /></span>
            <span>New task</span><kbd>Q</kbd>
          </button>
          <button className="notes-nav" type="button" onClick={() => showUnavailable("Notes")}><Icon name="messages" size={18} /><span>Notes</span></button>
        </div>

        <nav className="sidebar-scroll" aria-label="Views">
          <div className="nav-group">
            {primaryNavigation.map((item) => (
              <NavButton key={item.label} item={item} selected={activeView === item.label} onClick={() => { setActiveView(item.label); setNotice(""); }} />
            ))}
          </div>

          <button className="section-heading more-heading" type="button" onClick={() => setMoreExpanded((value) => !value)} aria-expanded={moreExpanded}>
            <span>More views</span><Icon name="chevron" size={15} />
          </button>
          {moreExpanded && <p className="sidebar-note">More views are being prepared for the desktop workspace.</p>}

          <div className="sidebar-section">
            <div className="section-heading static-heading">Organize</div>
            <button className="nav-item muted-nav" type="button" onClick={() => showUnavailable("Projects")}><Icon name="folder" size={18} /><span>Projects</span><span className="pending-mark" /></button>
            <button className="nav-item muted-nav" type="button" onClick={() => showUnavailable("Labels")}><Icon name="label" size={18} /><span>Labels</span><span className="pending-mark" /></button>
          </div>

          <div className="sidebar-section">
            <div className="section-heading static-heading">Planning</div>
            <button className="nav-item muted-nav" type="button" onClick={() => showUnavailable("Schedule")}><Icon name="schedule" size={18} /><span>Schedule</span><span className="pending-mark" /></button>
          </div>
        </nav>

        <footer className="sidebar-footer">
          <div className="footer-tools">
            <span className="avatar" aria-label="Account">?</span>
            <div className="account-label"><strong>Account verified</strong><span>{syncLabel}</span></div>
            <button className="icon-button" type="button" aria-label="Synchronize now" onClick={() => void handleSyncButton()}><Icon name="sync" size={17} /></button>
            <button className="icon-button" type="button" aria-label="Notifications" onClick={() => showUnavailable("Notifications")}><Icon name="notifications" size={18} /></button>
          </div>
        </footer>
      </aside>

      <main className="main-panel">
        {activeView === "Inbox" ? <InboxScreen captureRequest={captureRequest} draft={taskDraft} tasks={inboxTasks} showCompleted={showCompleted} showTrash={showTrash} loadingTasks={loadingTasks} creatingTask={creatingTask} busyTaskId={busyTaskId} onDraftChange={setTaskDraft} onCreateTask={createTask} onToggleCompleted={toggleCompletedView} onToggleTrash={toggleTrashView} onUpdateTask={saveTask} onCompleteTask={(taskId, completed) => { void completeTask(taskId, completed); }} onTrashTask={(taskId) => { void trashTask(taskId); }} onRestoreTask={(taskId) => { void restoreTask(taskId); }} onUnavailable={showUnavailable} /> : (
          <section className="placeholder-view">
            <div className="view-header">
              <button className="icon-button header-sidebar-toggle" type="button" aria-label="Toggle sidebar" onClick={() => document.body.classList.toggle("sidebar-hidden")}><Icon name="sidebar" /></button>
              <h1>{activeView}</h1>
              <div className="header-spacer" />
              <button className="command-button" type="button" onClick={() => showUnavailable("Command menu")}><Icon name="search" size={17} /><span>Search or jump to…</span><kbd>⌘ K</kbd></button>
              <button className="icon-button" type="button" aria-label="New task" onClick={requestCapture}><Icon name="add" /></button>
            </div>
            <p>This view is not available yet.</p>
          </section>
        )}
        {notice && <div className="status-toast" role="status" aria-live="polite">{notice}</div>}
        {syncStatus?.message && <div className="sync-toast" role="status" aria-live="polite">{syncStatus.message}</div>}
      </main>
    </div>
  );
}
