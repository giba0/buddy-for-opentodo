import { ServerConnection } from "./components/ServerConnection";
import { DesktopPreferences } from "./components/DesktopPreferences";
import { QuickAddPalette } from "./components/QuickAddPalette";

export function App() {
  if ((window as Window & { __OPEN_TODO_DESKTOP_SETTINGS__?: boolean }).__OPEN_TODO_DESKTOP_SETTINGS__) {
    return <DesktopPreferences />;
  }
  if ((window as Window & { __OPEN_TODO_DESKTOP_CAPTURE__?: boolean }).__OPEN_TODO_DESKTOP_CAPTURE__) {
    return <QuickAddPalette />;
  }

  return <ServerConnection />;
}
