import { ServerConnection } from "./components/ServerConnection";
import { DesktopPreferences } from "./components/DesktopPreferences";

export function App() {
  if ((window as Window & { __OPEN_TODO_DESKTOP_SETTINGS__?: boolean }).__OPEN_TODO_DESKTOP_SETTINGS__) {
    return <DesktopPreferences />;
  }

  return <ServerConnection />;
}
