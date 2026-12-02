import { useCallback, useEffect, useState } from "react";
import { InboxScreen } from "./InboxScreen";
import { Icon, type IconName } from "./Icon";
import { createInboxTask, listInboxTasks, type InboxTask } from "../data/tasks";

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
  const [inboxTasks, setInboxTasks] = useState<InboxTask[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(true);
  const [creatingTask, setCreatingTask] = useState(false);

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

  useEffect(() => {
    let active = true;
    void listInboxTasks()
      .then((tasks) => { if (active) setInboxTasks(tasks); })
      .catch(() => { if (active) setNotice("Could not load locally stored tasks."); })
      .finally(() => { if (active) setLoadingTasks(false); });
    return () => { active = false; };
  }, []);

  function showUnavailable(label: string) {
    setNotice(`${label} is not available yet. Task storage and synchronization are under development.`);
  }

  async function createTask(title: string) {
    if (creatingTask) return;
    setCreatingTask(true);
    try {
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
          {moreExpanded && <p className="sidebar-note">More views are available after task sync is implemented.</p>}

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
            <div className="account-label"><strong>Account verified</strong><span>Task sync in development</span></div>
            <button className="icon-button" type="button" aria-label="Notifications" onClick={() => showUnavailable("Notifications")}><Icon name="notifications" size={18} /></button>
          </div>
        </footer>
      </aside>

      <main className="main-panel">
        {activeView === "Inbox" ? <InboxScreen captureRequest={captureRequest} draft={taskDraft} tasks={inboxTasks} loadingTasks={loadingTasks} creatingTask={creatingTask} onDraftChange={setTaskDraft} onCreateTask={createTask} onUnavailable={showUnavailable} /> : (
          <section className="placeholder-view">
            <div className="view-header">
              <button className="icon-button header-sidebar-toggle" type="button" aria-label="Toggle sidebar" onClick={() => document.body.classList.toggle("sidebar-hidden")}><Icon name="sidebar" /></button>
              <h1>{activeView}</h1>
              <div className="header-spacer" />
              <button className="command-button" type="button" onClick={() => showUnavailable("Command menu")}><Icon name="search" size={17} /><span>Search or jump to…</span><kbd>⌘ K</kbd></button>
              <button className="icon-button" type="button" aria-label="New task" onClick={requestCapture}><Icon name="add" /></button>
            </div>
            <p>This view will be available when local task storage and synchronization are implemented.</p>
          </section>
        )}
        {notice && <div className="status-toast" role="status" aria-live="polite">{notice}</div>}
      </main>
    </div>
  );
}
