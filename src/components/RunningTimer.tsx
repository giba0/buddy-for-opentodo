import { useEffect, useState } from "react";
import { clock } from "./timerText";

export type Running = { taskId: string; title: string; startedAt: number; plannedEndAt: number | null };

/** The time on a running entry, ticking: elapsed, or left in a planned session. */
export function useTimerClock(timer: Running): { text: string; left: boolean } {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);
  const left = timer.plannedEndAt !== null && timer.plannedEndAt > now;
  return { text: clock(left ? timer.plannedEndAt! - now : now - timer.startedAt), left };
}

/** One quiet line under the Quick Add input. */
export function RunningLine({ timer, onStop }: { timer: Running; onStop: () => void }) {
  const time = useTimerClock(timer);
  return (
    <div className="capture-timer">
      <i aria-hidden="true" />
      <b>{time.text}{time.left && " left"}</b>
      <span>{timer.title}</span>
      <button type="button" onClick={onStop}>Stop <kbd>&gt;s</kbd></button>
    </div>
  );
}
