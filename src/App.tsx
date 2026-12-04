import { ServerConnection } from "./components/ServerConnection";
import { DesktopPreferences } from "./components/DesktopPreferences";
import { QuickAddPalette } from "./components/QuickAddPalette";
import { ReminderCard } from "./components/ReminderCard";
import { TrayPanel } from "./components/TrayPanel";

export function App() {
  if ((window as Window & { __OPEN_TODO_DESKTOP_SETTINGS__?: boolean }).__OPEN_TODO_DESKTOP_SETTINGS__) {
    return <DesktopPreferences />;
  }
  if ((window as Window & { __OPEN_TODO_DESKTOP_CAPTURE__?: boolean }).__OPEN_TODO_DESKTOP_CAPTURE__) {
    return <QuickAddPalette />;
  }

  if ((window as Window & { __OPEN_TODO_DESKTOP_TRAY__?: boolean }).__OPEN_TODO_DESKTOP_TRAY__) {
    return <TrayPanel />;
  }

  if ((window as Window & { __OPEN_TODO_DESKTOP_REMINDER__?: boolean }).__OPEN_TODO_DESKTOP_REMINDER__) {
    return <ReminderCard />;
  }

  return <ServerConnection />;
}
