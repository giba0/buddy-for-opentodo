import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { trashAge, trashKindName, type TrashBoard, type TrashItem } from "./trashModel";

export type TrashHandle = {
  /** Whether the key was used. */
  handle: (event: KeyboardEvent) => boolean;
  /** Closes a question that is open; false when none was. */
  cancel: () => boolean;
};

type Ask = { kind: "one"; item: TrashItem } | { kind: "all" };

type Props = {
  /** Changes whenever the Planner reads again. */
  stamp: unknown;
  actions: ReactNode;
  alert: ReactNode;
  onChanged: () => void;
  onMessage: (text: string, failed?: boolean) => void;
};

const keyOf = (item: TrashItem) => `${item.kind}:${item.id}`;

export const Trash = forwardRef<TrashHandle, Props>(function Trash({ stamp, actions, alert, onChanged, onMessage }, ref) {
  const [board, setBoard] = useState<TrashBoard | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [asking, setAsking] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);

  const read = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const next = await invoke<TrashBoard>("trash_list");
      if (mine !== sequence.current) return;
      setBoard(next);
      setError("");
    } catch (reason) {
      if (mine === sequence.current) setError(String(reason));
    }
  }, []);
  useEffect(() => void read(), [read, stamp]);

  const items = board?.items ?? [];
  const current = items.find((item) => keyOf(item) === selected) ?? items[0] ?? null;

  const run = async (work: () => Promise<string>, failed: string) => {
    if (busy) return;
    setBusy(true);
    try {
      onMessage(await work());
    } catch (reason) {
      onMessage(String(reason) || failed, true);
    }
    setAsking(null);
    await read();
    setBusy(false);
    onChanged();
  };

  const restore = (item: TrashItem) => void run(async () => {
    await invoke("trash_restore", { kind: item.kind, id: item.id });
    return `Restored “${item.title}”.`;
  }, "Could not restore it.");

  const purge = (item: TrashItem) => void run(async () => {
    await invoke("trash_purge", { kind: item.kind, id: item.id });
    return `Deleted “${item.title}” for good.`;
  }, "Could not delete it.");

  const empty = () => void run(async () => {
    const { count } = await invoke<{ count: number }>("trash_empty");
    return count === 0 ? "The Trash was already empty." : `Deleted ${count} ${count === 1 ? "item" : "items"} for good.`;
  }, "Could not empty the Trash.");

  useImperativeHandle(ref, () => ({
    cancel: () => {
      if (!asking) return false;
      setAsking(null);
      return true;
    },
    handle: (event) => {
      if (asking || !current) return false;
      const down = event.key === "ArrowDown" || event.key === "j";
      if (down || event.key === "ArrowUp" || event.key === "k") {
        const next = items[Math.max(0, Math.min(items.indexOf(current) + (down ? 1 : -1), items.length - 1))]!;
        setSelected(keyOf(next));
        document.getElementById(`trash-${keyOf(next)}`)?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "r" || (event.key === "Enter" && !(event.target instanceof HTMLButtonElement))) restore(current);
      else if (event.key === "Delete" || event.key === "Backspace" || event.key === "#") setAsking({ kind: "one", item: current });
      else return false;
      return true;
    },
  }));

  return (
    <main className="planner-main">
      <div className="planner-content">
        <header className="planner-header" data-tauri-drag-region>
          <div data-tauri-drag-region>
            <h1 data-tauri-drag-region>Trash</h1>
            <p data-tauri-drag-region>{board ? `${items.length}${board.more > 0 ? "+" : ""} ${items.length === 1 ? "item" : "items"}` : ""}</p>
          </div>
          {items.length > 0 && (asking?.kind === "all" ? (
            <span className="plan-confirm">
              Delete all for good? This cannot be undone.
              <button type="button" className="plan-confirm-yes" disabled={busy} onClick={empty}>Empty the Trash</button>
              <button type="button" onClick={() => setAsking(null)}>Cancel</button>
            </span>
          ) : (
            <button type="button" className="plan-group-action" disabled={busy} onClick={() => setAsking({ kind: "all" })}>Empty the Trash</button>
          ))}
          {actions}
        </header>
        {alert}
        {error && <p className="planner-error" role="alert">{error} <button type="button" onClick={() => void read()}>Try again</button></p>}
        {!board ? (!error && <p className="planner-loading">Loading the Trash…</p>)
          : items.length === 0 ? (
            <div className="tray-empty planner-empty">
              <strong>The Trash is empty</strong>
              <p>Tasks and notes you delete wait here, so you can put them back.</p>
            </div>
          ) : (
            <ul className="trash-list">
              {items.map((item) => (
                <li key={keyOf(item)} id={`trash-${keyOf(item)}`} className="trash-row" data-selected={item === current || undefined} onMouseMove={() => { if (selected !== keyOf(item)) setSelected(keyOf(item)); }}>
                  <div className="trash-title">
                    <span>{item.title}</span>
                    <small>{trashKindName(item.kind)} · deleted {trashAge(item.deletedAt, Date.now())}</small>
                  </div>
                  {asking?.kind === "one" && keyOf(asking.item) === keyOf(item) ? (
                    <span className="plan-confirm">
                      Delete for good?
                      <button type="button" className="plan-confirm-yes" disabled={busy} onClick={() => purge(item)}>Delete</button>
                      <button type="button" onClick={() => setAsking(null)}>Cancel</button>
                    </span>
                  ) : (
                    <span className="trash-actions">
                      <button type="button" className="plan-group-action" disabled={busy} title="Put it back (r)" onClick={() => restore(item)}>Restore</button>
                      <button type="button" className="plan-group-action" disabled={busy} title="Delete for good (Delete)" onClick={() => setAsking({ kind: "one", item })}>Delete…</button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        {board && board.more > 0 && <p className="planner-loading">{board.more} more in OpenTodo.</p>}
      </div>
    </main>
  );
});
