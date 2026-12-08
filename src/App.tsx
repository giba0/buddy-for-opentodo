import { PlannerWindow } from "./components/PlannerWindow";
import { QuickAddPalette } from "./components/QuickAddPalette";
import { ReminderCard } from "./components/ReminderCard";
import { TrayPanel } from "./components/TrayPanel";

export function App() {
  if ((window as Window & { __BUDDY_CAPTURE__?: boolean }).__BUDDY_CAPTURE__) {
    return <QuickAddPalette />;
  }

  if ((window as Window & { __BUDDY_PLANNER__?: boolean }).__BUDDY_PLANNER__) {
    return <PlannerWindow />;
  }

  if ((window as Window & { __BUDDY_TRAY__?: boolean }).__BUDDY_TRAY__) {
    return <TrayPanel />;
  }

  if ((window as Window & { __BUDDY_REMINDER__?: boolean }).__BUDDY_REMINDER__) {
    return <ReminderCard />;
  }

  return null;
}
