import { useEffect, useRef, useState, type PointerEvent } from "react";
import { pulled, type Point } from "./dragModel";
import { edgeScroll } from "./dropTarget";

/** A task being dragged, and the section under the pointer: its id, or "none". */
export type SectionDrag = { id: string; over: string | null; near: Near | null };

/** The task under the pointer, and whether the pointer is in its lower half. */
export type Near = { id: string; after: boolean };

/** Stops the click a drag ends with, wherever it lands; gone after a moment if none comes. */
function eatNextClick() {
  const eat = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
    done();
  };
  const done = () => {
    window.removeEventListener("click", eat, true);
    window.clearTimeout(timer);
  };
  const timer = window.setTimeout(done, 100);
  window.addEventListener("click", eat, true);
}

/**
 * Pointer-event drag of an item onto an element holding `data-section`, or next to one holding `data-<attr>`
 * (`row` for tasks). The write is the caller's. Escape cancels.
 */
export function useSectionDrag(onDrop: (id: string, section: string | null, near: Near | null) => void, attr = "row") {
  const [drag, setDrag] = useState<SectionDrag | null>(null);
  const press = useRef<{ id: string; at: Point; pointer: number } | null>(null);
  // A drag ends in a click on the same button; that click must not open the task.
  const swallow = useRef(false);
  const active = useRef(false);

  const sectionAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-section]")?.dataset.section ?? null;

  const nearAt = (x: number, y: number): Near | null => {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>(`[data-${attr}]`);
    const id = row?.getAttribute(`data-${attr}`);
    if (!row || !id) return null;
    const { top, height } = row.getBoundingClientRect();
    return { id, after: y > top + height / 2 };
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
      if (event.button !== 0 || !event.isPrimary) return;
      press.current = { id, at: { x: event.clientX, y: event.clientY }, pointer: event.pointerId };
      swallow.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held || held.pointer !== event.pointerId) return;
      if (!active.current && !pulled(held.at, { x: event.clientX, y: event.clientY })) return;
      active.current = true;
      edgeScroll(event.currentTarget.closest<HTMLElement>(".planner-main"), event.clientY);
      setDrag({ id: held.id, over: sectionAt(event.clientX, event.clientY), near: nearAt(event.clientX, event.clientY) });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held || held.pointer !== event.pointerId) return;
      const moved = active.current;
      const section = moved ? sectionAt(event.clientX, event.clientY) : null;
      const near = moved ? nearAt(event.clientX, event.clientY) : null;
      swallow.current = moved;
      // The drop may re-render the row and drop this handler before the click arrives, so the click is caught on the window.
      if (moved) eatNextClick();
      finish();
      if (section || near) onDrop(held.id, section, near);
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
