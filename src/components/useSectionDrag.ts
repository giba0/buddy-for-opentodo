import { useEffect, useRef, useState, type PointerEvent } from "react";
import { pulled, type Point } from "./dragModel";
import { edgeScroll } from "./dropTarget";

/** A task being dragged, and the section under the pointer: its id, or "none". */
export type SectionDrag = { id: string; over: string | null };

/** Pointer-event drag of a task onto an element holding `data-section`. The write is the caller's. Escape cancels. */
export function useSectionDrag(onDrop: (id: string, section: string) => void) {
  const [drag, setDrag] = useState<SectionDrag | null>(null);
  const press = useRef<{ id: string; at: Point; pointer: number } | null>(null);
  // A drag ends in a click on the same button; that click must not open the task.
  const swallow = useRef(false);
  const active = useRef(false);

  const sectionAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-section]")?.dataset.section ?? null;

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
      setDrag({ id: held.id, over: sectionAt(event.clientX, event.clientY) });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held || held.pointer !== event.pointerId) return;
      const section = active.current ? sectionAt(event.clientX, event.clientY) : null;
      swallow.current = active.current;
      finish();
      if (section) onDrop(held.id, section);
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
