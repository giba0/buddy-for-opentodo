import { useEffect, useRef, useState, type PointerEvent } from "react";
import { dropDay, pulled, type Point } from "./dragModel";

/** An Inbox task being dragged, and the day under the pointer. */
export type InboxDrag = { id: string; day: string | null };

/**
 * Pointer-event drag of an Inbox task onto a day of the Plan. It only reads which element holds a
 * `data-plan-day`; the write is the caller's, the same one the keyboard makes. Escape cancels.
 */
export function useInboxDrag({ today, allowed, onDrop }: {
  today: string;
  /** Whether the task may be dragged now (not already being written). */
  allowed: (id: string) => boolean;
  onDrop: (id: string, day: string) => void;
}) {
  const [drag, setDrag] = useState<InboxDrag | null>(null);
  const press = useRef<{ id: string; at: Point; pointer: number } | null>(null);
  // A drag ends in a click on the same button; that click must not select.
  const swallow = useRef(false);
  // Read by events that can arrive before the next render.
  const active = useRef(false);

  const dayAt = (x: number, y: number) =>
    dropDay(document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-plan-day]")?.dataset.planDay, today);

  const finish = () => {
    press.current = null;
    active.current = false;
    setDrag(null);
  };

  useEffect(() => {
    if (!drag) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish();
    };
    window.addEventListener("keydown", escape, true);
    document.body.dataset.dragging = "true";
    return () => {
      window.removeEventListener("keydown", escape, true);
      delete document.body.dataset.dragging;
    };
  }, [drag !== null]);

  const handlers = (id: string) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary || !allowed(id)) return;
      press.current = { id, at: { x: event.clientX, y: event.clientY }, pointer: event.pointerId };
      swallow.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held || held.pointer !== event.pointerId) return;
      if (!active.current && !pulled(held.at, { x: event.clientX, y: event.clientY })) return;
      active.current = true;
      setDrag({ id: held.id, day: dayAt(event.clientX, event.clientY) });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held || held.pointer !== event.pointerId) return;
      const day = active.current ? dayAt(event.clientX, event.clientY) : null;
      swallow.current = active.current;
      finish();
      if (day) onDrop(held.id, day);
    },
    onPointerCancel: finish,
    onClickCapture: (event: { stopPropagation: () => void; preventDefault: () => void }) => {
      if (!swallow.current) return;
      swallow.current = false;
      event.stopPropagation();
      event.preventDefault();
    },
  });

  return { drag, handlers };
}
