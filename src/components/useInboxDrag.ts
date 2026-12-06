import { useEffect, useRef, useState, type PointerEvent } from "react";
import { dropDay, pulled, type Drop, type Point } from "./dragModel";
import { edgeScroll, placeAt as placeUnder } from "./dropTarget";

/** An Inbox task being dragged, and the place under the pointer. */
export type InboxDrag = { id: string; place: Drop | null };

/**
 * Pointer-event drag of an Inbox task onto a day. It only reads which element holds a `data-plan-day`;
 * one that also holds `data-plan-grid` is an hourly column, where the height gives the quarter hour.
 * The write is the caller's. Escape cancels.
 */
export function useInboxDrag({ today, hour, scroller, allowed, onDrop }: {
  today: string;
  /** Pixels per hour of the hourly columns. */
  hour: number;
  /** The box that scrolls when the pointer nears its edge. */
  scroller?: () => HTMLElement | null;
  /** Whether the task may be dragged now (not already being written). */
  allowed: (id: string) => boolean;
  onDrop: (id: string, place: Drop) => void;
}) {
  const [drag, setDrag] = useState<InboxDrag | null>(null);
  const press = useRef<{ id: string; at: Point; pointer: number } | null>(null);
  // A drag ends in a click on the same button; that click must not select.
  const swallow = useRef(false);
  // Read by events that can arrive before the next render.
  const active = useRef(false);

  const placeAt = (x: number, y: number): Drop | null => {
    const place = placeUnder(x, y, hour);
    return place && dropDay(place.day, today) ? place : null;
  };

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
      edgeScroll(scroller?.() ?? null, event.clientY);
      setDrag({ id: held.id, place: placeAt(event.clientX, event.clientY) });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held || held.pointer !== event.pointerId) return;
      const place = active.current ? placeAt(event.clientX, event.clientY) : null;
      swallow.current = active.current;
      finish();
      if (place) onDrop(held.id, place);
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
