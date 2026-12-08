import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { anyUnsaved, watchDrafts } from "./noteDrafts";
import { Planner } from "./Planner";
import type { PlannerEntry } from "./shortcuts";
import { WhatsNew } from "./WhatsNew";

type Handoff = "add" | "search" | "settings";

const hand = (to: Handoff, context?: string) => void invoke("planner_handoff", { to, context: context ?? null }).catch(() => undefined);

/** The Planner as an ordinary window; adding, finding, and settings use the floating one. */
export function PlannerWindow() {
  // Null until the view asked for is known, so the first read is the right one.
  const [first, setFirst] = useState<PlannerEntry | null>(null);
  const [request, setRequest] = useState<{ view: PlannerEntry } | null>(null);
  const [closing, setClosing] = useState(false);
  // An open drawing or task text, and note text left behind by a failed save.
  const onScreen = useRef(false);
  const told = useRef(false);
  const tell = useCallback(() => {
    const unsaved = onScreen.current || anyUnsaved();
    if (unsaved === told.current) return;
    told.current = unsaved;
    void invoke("set_planner_unsaved", { unsaved }).catch(() => undefined);
    if (!unsaved) setClosing(false);
  }, []);
  const reportUnsaved = useCallback((unsaved: boolean) => {
    onScreen.current = unsaved;
    tell();
  }, [tell]);
  useEffect(() => watchDrafts(tell), [tell]);

  useEffect(() => {
    const take = () => invoke<PlannerEntry | null>("take_planner_view").catch(() => null);
    void take().then((view) => setFirst(view ?? "today"));
    const show = () => void take().then((view) => { if (view) setRequest({ view }); });
    const ask = () => setClosing(true);
    const drag = (event: Event) => document.documentElement.classList.toggle("drag-active", (event as CustomEvent<boolean>).detail);
    window.addEventListener("buddy-for-opentodo-view", show);
    window.addEventListener("buddy-for-opentodo-confirm-close", ask);
    window.addEventListener("buddy-for-opentodo-drag", drag);
    return () => {
      window.removeEventListener("buddy-for-opentodo-view", show);
      window.removeEventListener("buddy-for-opentodo-confirm-close", ask);
      window.removeEventListener("buddy-for-opentodo-drag", drag);
    };
  }, []);

  if (!first) return null;
  return (
    <main className="planner-window">
      <section className="floating-page" aria-label="Buddy for OpenTodo">
        <Planner
          windowed
          initialView={first}
          request={request}
          pinned={false}
          onTogglePin={() => undefined}
          onUnsaved={reportUnsaved}
          onQuickAdd={(context) => hand("add", context)}
          onFind={() => hand("search")}
          onSettings={() => hand("settings")}
          onClose={() => undefined}
        />
      </section>
      <WhatsNew />
      {closing && (
        <div className="close-question" role="alertdialog" aria-modal="true" aria-labelledby="close-question-title">
          <div>
            <h2 id="close-question-title">Close without saving?</h2>
            <p>A drawing or some text has not been saved yet.</p>
            <button type="button" autoFocus onClick={() => setClosing(false)}>Keep open</button>
            <button type="button" className="close-discard" onClick={() => void invoke("close_planner_window")}>Discard and close</button>
          </div>
        </div>
      )}
    </main>
  );
}
