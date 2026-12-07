import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { pulled, type Point } from "./dragModel";
import { edgeScroll } from "./dropTarget";

/** `first` and `last` are the ends of a task over days; `resize` is the bottom edge of a block. */
export type Grab = "move" | "resize" | "first" | "last";

type Held<Subject> = { grab: Grab; subject: Subject; at: Point; lift: number; pointer: number; element: HTMLElement };

/**
 * Pointer-event drag of a block, chip, bar, or its edge. It holds no calendar rules: `start` gives the
 * `Move` to preview (or null when the item may not change, saying why itself), `follow` turns the pointer
 * into the next `Move` (null outside any day), and `commit` writes it. Escape cancels.
 *
 * The pointer is followed on the window, not on the element: the preview of a task over several days
 * redraws its pieces, so the element that was pressed may be gone before the button is released.
 */
export function useBlockDrag<Move, Subject>(callbacks: {
  scroller: () => HTMLElement | null;
  start: (grab: Grab, subject: Subject, element: HTMLElement, at: Point) => Move | null;
  follow: (grab: Grab, move: Move, point: Point, lift: number, element: HTMLElement) => Move | null;
  /** Shows the move being dragged. */
  preview: (move: Move) => void;
  commit: (move: Move) => void;
  cancel: () => void;
}) {
  // The callbacks close over the current render; the window listeners must see the latest ones.
  const latest = useRef(callbacks);
  latest.current = callbacks;
  const [dragging, setDragging] = useState(false);
  const press = useRef<Held<Subject> | null>(null);
  const current = useRef<{ move: Move; valid: boolean } | null>(null);
  const detach = useRef<(() => void) | null>(null);

  const finish = () => {
    detach.current?.();
    detach.current = null;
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
      latest.current.cancel();
    };
    window.addEventListener("keydown", escape, true);
    document.body.dataset.dragging = "true";
    return () => {
      window.removeEventListener("keydown", escape, true);
      delete document.body.dataset.dragging;
    };
  }, [dragging]);

  useEffect(() => () => detach.current?.(), []);

  const onMove = (event: PointerEvent) => {
    const held = press.current;
    if (!held || held.pointer !== event.pointerId) return;
    const point = { x: event.clientX, y: event.clientY };
    if (!current.current) {
      if (!pulled(held.at, point)) return;
      const begun = latest.current.start(held.grab, held.subject, held.element, held.at);
      if (begun === null) {
        finish();
        return;
      }
      current.current = { move: begun, valid: true };
      setDragging(true);
    }
    edgeScroll(latest.current.scroller(), point.y);
    const next = latest.current.follow(held.grab, current.current.move, point, held.lift, held.element);
    current.current = { move: next ?? current.current.move, valid: next !== null };
    if (next) latest.current.preview(next);
  };

  const onUp = (event: PointerEvent) => {
    const held = press.current;
    if (!held || held.pointer !== event.pointerId) return;
    const done = current.current;
    finish();
    if (!done) return;
    // The click that ends a drag must not select or open anything, wherever the button was released.
    const stop = (click: Event) => {
      click.stopPropagation();
      click.preventDefault();
    };
    window.addEventListener("click", stop, true);
    setTimeout(() => window.removeEventListener("click", stop, true), 0);
    if (done.valid) latest.current.commit(done.move);
    else latest.current.cancel();
  };

  const onAbort = () => {
    const had = current.current !== null;
    finish();
    if (had) latest.current.cancel();
  };

  const handlers = (grab: Grab, subject: Subject) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary) return;
      // A handle inside a block is its own grab; the block must not start another.
      event.stopPropagation();
      detach.current?.();
      const element = event.currentTarget;
      press.current = {
        grab,
        subject,
        at: { x: event.clientX, y: event.clientY },
        lift: grab === "move" ? Math.max(0, event.clientY - element.getBoundingClientRect().top) : 0,
        pointer: event.pointerId,
        element,
      };
      current.current = null;
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // The window listeners below still follow the pointer.
      }
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onAbort);
      detach.current = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onAbort);
      };
    },
  });

  return { dragging, handlers };
}
