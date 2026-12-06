import { useEffect, useRef, useState, type PointerEvent } from "react";
import { pulled, type Point } from "./dragModel";
import { edgeScroll } from "./dropTarget";

export type Grab = "move" | "resize";

/**
 * Pointer-event drag of a block, chip, or its bottom edge. It holds no calendar rules: `start` gives the
 * `Move` to preview (or null when the item may not change, saying why itself), `follow` turns the pointer
 * into the next `Move` (null outside any day), and `commit` writes it. Escape cancels.
 */
export function useBlockDrag<Move, Subject>({ scroller, start, follow, preview, commit, cancel }: {
  scroller: () => HTMLElement | null;
  start: (grab: Grab, subject: Subject, element: HTMLElement) => Move | null;
  follow: (grab: Grab, move: Move, point: Point, lift: number, element: HTMLElement) => Move | null;
  /** Shows the move being dragged. */
  preview: (move: Move) => void;
  commit: (move: Move) => void;
  cancel: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const press = useRef<{ grab: Grab; subject: Subject; at: Point; lift: number; pointer: number; element: HTMLElement } | null>(null);
  const current = useRef<{ move: Move; valid: boolean } | null>(null);
  const swallow = useRef(false);

  const finish = () => {
    press.current = null;
    current.current = null;
    setDragging(false);
  };

  useEffect(() => {
    if (!dragging) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish();
      cancel();
    };
    window.addEventListener("keydown", escape, true);
    document.body.dataset.dragging = "true";
    return () => {
      window.removeEventListener("keydown", escape, true);
      delete document.body.dataset.dragging;
    };
  }, [dragging]);

  const handlers = (grab: Grab, subject: Subject) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary) return;
      // A handle inside a block is its own grab; the block must not start another.
      event.stopPropagation();
      const element = event.currentTarget;
      press.current = {
        grab,
        subject,
        at: { x: event.clientX, y: event.clientY },
        lift: grab === "move" ? Math.max(0, event.clientY - element.getBoundingClientRect().top) : 0,
        pointer: event.pointerId,
        element,
      };
      swallow.current = false;
      element.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held || held.pointer !== event.pointerId || held.grab !== grab) return;
      const point = { x: event.clientX, y: event.clientY };
      if (!current.current) {
        if (!pulled(held.at, point)) return;
        swallow.current = true;
        const begun = start(grab, held.subject, held.element);
        if (begun === null) {
          press.current = null;
          return;
        }
        current.current = { move: begun, valid: true };
        setDragging(true);
      }
      edgeScroll(scroller(), point.y);
      const next = follow(grab, current.current.move, point, held.lift, held.element);
      current.current = { move: next ?? current.current.move, valid: next !== null };
      if (next) preview(next);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held || held.pointer !== event.pointerId || held.grab !== grab) return;
      const done = current.current;
      finish();
      if (!done) return;
      if (done.valid) commit(done.move);
      else cancel();
    },
    onPointerCancel: () => {
      if (!current.current) return finish();
      finish();
      cancel();
    },
    onClickCapture: (event: { stopPropagation: () => void; preventDefault: () => void }) => {
      if (!swallow.current) return;
      swallow.current = false;
      event.stopPropagation();
      event.preventDefault();
    },
  });

  return { dragging, handlers };
}
