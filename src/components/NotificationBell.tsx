import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { instantText } from "./timeFormat";
import { useDismiss } from "./useDismiss";

type Item = { id: string; text: string; detail: string | null; taskId: string | null; at: number | null; read: boolean };
type Notifications = { unread: number; items: Item[] };

const BELL = "M10 3.500a4.500 4.500 0 0 0-4.500 4.500v2.500L4 13h12l-1.500-2.500V8A4.500 4.500 0 0 0 10 3.500ZM8.500 15.500a1.500 1.500 0 0 0 3 0";
/** Coming back to the window does not ask again before this long after the last read. */
const FOCUS_REFRESH_MS = 60_000;

function when(ms: number | null): string {
  if (ms === null) return "";
  const day = new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${day}, ${instantText(ms)}`;
}

/** The account's notifications: a bell with the unread count, and a list of them. */
export function NotificationBell({ onOpenTask }: { onOpenTask: (taskId: string) => void }) {
  const [found, setFound] = useState<Notifications | null>(null);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState("");
  const readAt = useRef(0);
  const close = () => setOpen(false);
  const root = useDismiss<HTMLDivElement>(open, close);

  const load = useCallback(async () => {
    readAt.current = Date.now();
    try {
      setFound(await invoke<Notifications>("list_notifications"));
      setProblem("");
    } catch (reason) {
      setProblem(typeof reason === "string" ? reason : "Could not read the notifications.");
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => {
      if (Date.now() - readAt.current > FOCUS_REFRESH_MS) void load();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load]);

  const markRead = async (item: Item) => {
    if (item.read) return;
    setFound((current) => current && {
      unread: Math.max(0, current.unread - 1),
      items: current.items.map((other) => (other.id === item.id ? { ...other, read: true } : other)),
    });
    try {
      await invoke("mark_notification_read", { notificationId: item.id });
    } catch (reason) {
      setProblem(typeof reason === "string" ? reason : "Could not mark it as read.");
      void load();
    }
  };

  const choose = (item: Item) => {
    void markRead(item);
    if (item.taskId) {
      close();
      onOpenTask(item.taskId);
    }
  };

  const unread = found?.unread ?? 0;
  return (
    <div className="notification-bell" ref={root}>
      <button
        type="button"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        title="Notifications"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => {
          if (open) close();
          else { setOpen(true); void load(); }
        }}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d={BELL} /></svg>
        {unread > 0 && <b>{unread > 99 ? "99+" : unread}</b>}
      </button>
      {open && (
        <div className="notification-panel" role="dialog" aria-label="Notifications">
          <h3>Notifications</h3>
          {problem && <p className="history-note" role="alert">{problem}</p>}
          {found && found.items.length === 0 && !problem && <p className="history-note">Nothing new.</p>}
          {found?.items.map((item) => (
            <button type="button" key={item.id} className="notification-item" data-unread={!item.read || undefined} onClick={() => choose(item)}>
              <span>{item.text}</span>
              {item.detail && <small>{item.detail}</small>}
              <small>{when(item.at)}{item.taskId ? "" : " · Open OpenTodo to answer"}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
