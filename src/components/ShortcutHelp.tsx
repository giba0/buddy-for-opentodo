import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { chordStep, GO_TO, nextBox, type Destination, type Direction, type ShortcutSection } from "./shortcuts";

/** Tracks "g" and the key after it. */
export function useGoChord() {
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const set = useCallback((next: boolean) => {
    pendingRef.current = next;
    setPending(next);
  }, []);
  /** Returns true when the key belonged to the chord. */
  const handle = useCallback((event: KeyboardEvent, go: (to: Destination) => void): boolean => {
    const step = chordStep(pendingRef.current, event);
    set(step.pending);
    if (!step.used) return false;
    event.preventDefault();
    if (step.to) go(step.to);
    return true;
  }, [set]);
  const cancel = useCallback(() => set(false), [set]);

  useEffect(() => {
    window.addEventListener("blur", cancel);
    window.addEventListener("mousedown", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("mousedown", cancel);
    };
  }, [cancel]);

  return { pending, handle, cancel };
}

/** Appears when the second key takes a moment, listing what can follow. */
export function GoCard({ onChoose }: { onChoose: (to: Destination) => void }) {
  return (
    <div className="go-card" role="status">
      <strong><kbd>g</kbd> then</strong>
      {GO_TO.map((item) => (
        <button type="button" key={item.key} onMouseDown={(event) => event.stopPropagation()} onClick={() => onChoose(item.to)}>
          <kbd>{item.label ?? item.key}</kbd>
          <span>{item.name}</span>
        </button>
      ))}
    </div>
  );
}

export function ShortcutSheet({ sections, onClose }: { sections: ShortcutSection[]; onClose: () => void }) {
  return (
    <div className="shortcut-shade" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="shortcut-sheet" role="dialog" aria-label="Keyboard shortcuts">
        {sections.map((section) => (
          <section key={section.name}>
            <h2>{section.name}</h2>
            <dl>
              {section.keys.map(([keys, does]) => (
                <div key={keys + does}>
                  <dt><kbd>{keys}</kbd></dt>
                  <dd>{does}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Moves focus among the controls of a picker with the arrow keys. */
export function arrowFocus(event: ReactKeyboardEvent<HTMLElement>) {
  if (!event.key.startsWith("Arrow") || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target as HTMLInputElement;
  const sideways = event.key === "ArrowLeft" || event.key === "ArrowRight";
  // A text field keeps its caret keys, and a time field all of them.
  if (target.tagName === "INPUT" && (sideways || target.type === "time")) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("input, button:not(:disabled)")];
  const next = nextBox(items.map((item) => item.getBoundingClientRect()), items.indexOf(target), event.key as Direction);
  event.preventDefault();
  items[next]?.focus();
  items[next]?.scrollIntoView({ block: "nearest" });
}
