import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon, type IconName } from "./Icon";

const captureActions: { label: string; icon: IconName }[] = [
  { label: "Pick a date", icon: "calendar" },
  { label: "Priority", icon: "priority" },
  { label: "Project", icon: "folder" },
  { label: "Label", icon: "label" },
];

export function InboxScreen({ onUnavailable }: { onUnavailable: (label: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      const target = event.target;
      const isEditing = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (event.key.toLowerCase() === "q" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !isEditing) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  function submitDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.trim()) onUnavailable("Task creation");
  }

  return (
    <section className="inbox-screen" aria-labelledby="inbox-title">
      <header className="view-header inbox-header">
        <button className="icon-button header-sidebar-toggle" type="button" aria-label="Toggle sidebar" onClick={() => document.body.classList.toggle("sidebar-hidden")}>
          <Icon name="sidebar" />
        </button>
        <h1 id="inbox-title">Inbox</h1>
        <p className="inbox-context">Capture first. Organize when you are ready.</p>
        <div className="header-actions">
          <button className="icon-button" type="button" aria-label="Filter inbox" onClick={() => onUnavailable("Inbox filters")}><Icon name="filter" /></button>
          <button className="icon-button" type="button" aria-label="Inbox options" onClick={() => onUnavailable("Inbox options")}><Icon name="more" /></button>
        </div>
      </header>

      <form className="quick-add" onSubmit={submitDraft}>
        <span className="quick-add-plus"><Icon name="add" size={22} /></span>
        <input ref={inputRef} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} placeholder="Add a task to your Inbox…" aria-label="Add a task to your Inbox" />
        <div className="quick-add-actions">
          {captureActions.map((action) => (
            <button key={action.label} className="icon-button" type="button" aria-label={action.label} onClick={() => onUnavailable(action.label)}>
              <Icon name={action.icon} size={19} />
            </button>
          ))}
          <kbd>Q</kbd>
        </div>
      </form>

      <div className="inbox-content">
        <div className="empty-inbox" aria-live="polite">
          <div className="empty-art" aria-hidden="true">
            <svg viewBox="0 0 150 112" fill="none">
              <path d="M22 94h106M31 89l16-6h56l16 6M47 83l8-21h40l8 21" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M75 9c-24 0-43 19-43 43 0 11 4 21 11 29M75 9c24 0 43 19 43 43 0 11-4 21-11 29" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <path d="M77 46 112 22 96 61l-7-13-12-2Z" fill="currentColor" />
              <path d="m77 46 19 2 16-26-35 24Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              <path d="M75 48c-1 8-5 14-10 19" stroke="currentColor" strokeWidth="1.8" strokeDasharray="3 5" strokeLinecap="round" />
            </svg>
          </div>
          <span className="empty-eyebrow">A clear place to start</span>
          <h2>Your inbox is ready for what’s next.</h2>
          <p>Your server is connected. Tasks will show here when local storage and synchronization are available.</p>
        </div>
      </div>
    </section>
  );
}
