import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

const SLIDES = [
  { clip: "notes", title: "Notes, right where you plan", text: "Read and write your OpenTodo notes in Edit, Split, or Preview, with tables, highlights, and callouts. Press g then e." },
  { clip: "days", title: "Your days beside them", text: "A calendar of daily notes with the week's tasks and events. Complete a task without leaving what you are writing." },
  { clip: "drawing", title: "Sketch inside a note", text: "Excalidraw drawings are saved as pictures attached to the note, and open again for editing." },
  { clip: "window", title: "The Planner in its own window", text: "Choose Window in Settings to minimise it, maximise it, and keep it open beside your work." },
];
const OPEN = "buddy-for-opentodo-whats-new";

/** Asks the screen already on view to show the news again. */
export const showWhatsNew = () => window.dispatchEvent(new Event(OPEN));

/** Shows the news once after an update, and again when asked for. */
export function WhatsNew() {
  const [index, setIndex] = useState<number | null>(null);
  const next = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setIndex(null);
    void invoke("whats_new_seen").catch(() => undefined);
  }, []);

  useEffect(() => {
    void invoke<boolean>("whats_new_due").then((due) => { if (due) setIndex(0); }).catch(() => undefined);
    const open = () => setIndex(0);
    window.addEventListener(OPEN, open);
    return () => window.removeEventListener(OPEN, open);
  }, []);

  const shown = index !== null;
  useEffect(() => {
    if (!shown) return;
    next.current?.focus();
    // The screen behind keeps still while this one is up.
    const keys = (event: KeyboardEvent) => {
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        const step = event.key === "ArrowRight" ? 1 : -1;
        setIndex((at) => at === null ? at : Math.max(0, Math.min(SLIDES.length - 1, at + step)));
      }
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, [shown, close]);

  if (index === null) return null;
  const slide = SLIDES[index]!;
  const last = index === SLIDES.length - 1;
  const media = `${import.meta.env.BASE_URL}whats-new/${slide.clip}`;
  return (
    <div className="whats-new" role="dialog" aria-modal="true" aria-labelledby="whats-new-title">
      <div className="whats-new-card">
        <picture key={slide.clip}>
          <source srcSet={`${media}.jpg`} media="(prefers-reduced-motion: reduce)" />
          <img src={`${media}.gif`} alt="" width={840} height={570} />
        </picture>
        <div className="whats-new-words" aria-live="polite">
          <p>What's new</p>
          <h2 id="whats-new-title">{slide.title}</h2>
          <p>{slide.text}</p>
        </div>
        <footer>
          <button type="button" className="whats-new-skip" onClick={close}>Skip</button>
          <div className="whats-new-dots" role="group" aria-label="Pages">
            {SLIDES.map((item, at) => (
              <button type="button" key={item.clip} aria-label={item.title} aria-current={at === index ? "step" : undefined} onClick={() => setIndex(at)} />
            ))}
          </div>
          <button type="button" ref={next} className="whats-new-next" onClick={() => last ? close() : setIndex(index + 1)}>{last ? "Done" : "Next"}</button>
        </footer>
      </div>
    </div>
  );
}
