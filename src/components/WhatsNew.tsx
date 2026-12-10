import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

const SLIDES = [
  { clip: "capture", title: "A note or a task, one shortcut each", text: "Press Command Option Space, type a title, and Shift Enter for the text. Drop or paste files to attach them. Command Option X turns it into a task, and back. Both shortcuts are yours to choose in Settings." },
  { clip: "daily", title: "One note for your whole day", text: "Press Command Option J all day long. Each line joins today's note with its time, and you see the day grow below it. Files you paste or drop are attached." },
  { clip: "task", title: "Everything about a task, in one screen", text: "Subtasks with their progress, comments, reminders, and the time you spent, without opening the browser. Press Enter on any task." },
  { clip: "mention", title: "Mention a teammate", text: "Type @ in a comment and pick a member of a shared project. OpenTodo tells them, and comments now show who wrote them." },
  { clip: "assign", title: "Hand a task over", text: "Press Shift A to give a task in a shared project to one of its members, or to nobody." },
  { clip: "repeat", title: "Repeat a task", text: "Press r to choose how a task repeats, or write it in your own words. OpenTodo turns the words into its own rule." },
  { clip: "reorder", title: "Your own order", text: "Drag tasks, sections, and labels, or press Alt with an arrow. Today and Upcoming can follow your manual order too." },
  { clip: "dictate", title: "Say it, and it is a task", text: "Press the microphone or Command Shift D in Quick Add, speak for up to a minute, and your server writes it down." },
  { clip: "append", title: "Add a line to a note", text: "Type >a in Quick Add, pick a note or a task, and write a line at its end without opening it." },
  { clip: "files", title: "Drop files on a note", text: "Drag files from your desktop onto a note or a task to attach them, as you already could in Quick Add." },
  { clip: "search", title: "Search everything", text: "Press Command K in the Planner to find tasks, notes, projects, and labels in one place." },
  { clip: "links", title: "Link your notes", text: "Type [[ in a note to link a task, another note, or a project, and see which notes link to a task." },
  { clip: "slash", title: "Write faster", text: "Type / for tables, callouts, and more, or use the formatting bar and Command B, I, and K." },
  { clip: "bell", title: "Notifications in the Planner", text: "The bell shows what OpenTodo tells you: tasks assigned to you and mentions. Click one to open its task." },
  { clip: "activity", title: "Who did what", text: "The clock beside a project's title lists what people did in it, comments included. A task has its own Activity." },
  { clip: "trash", title: "A Trash you can open", text: "Deleted tasks and notes wait in the Trash. Restore one, delete it for good, or empty it. Press g then x." },
  { clip: "tokens", title: "Know what has access", text: "Settings lists your API tokens and when each was last used, so you can revoke the ones you no longer need." },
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
