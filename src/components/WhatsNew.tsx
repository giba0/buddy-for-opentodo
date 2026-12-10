import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

const SLIDES = [
  { clip: "task", title: "Everything about a task, in one screen", text: "Subtasks with their progress, comments, reminders, and the time you spent, without opening the browser. Press Enter on any task." },
  { clip: "mention", title: "Mention a teammate", text: "Type @ in a comment and pick a member of a shared project. OpenTodo tells them, and comments now show who wrote them." },
  { clip: "repeat", title: "Repeat, assign, and set a start date", text: "Press r to repeat a task, in a few clicks or in your own words. Shift A gives it to someone, and Shift S says when it becomes relevant." },
  { clip: "reorder", title: "Your own order", text: "Drag tasks, sections, and labels, or press Alt with an arrow. A line shows where it lands, and Undo puts it back." },
  { clip: "trash", title: "A Trash you can open", text: "Deleted tasks and notes wait in the Trash. Restore one with r, delete it for good, or empty it after a question. Press g then x." },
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
