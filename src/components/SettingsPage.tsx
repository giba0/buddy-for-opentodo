import { useEffect } from "react";
import { DesktopPreferences } from "./DesktopPreferences";
import { PageButtons } from "./PageBar";
import { ServerConnection } from "./ServerConnection";

export function SettingsPage({ account, connected, pinned, onTogglePin, onChangeAccount, onConnected, onBack, onClose }: {
  /** Whether the account form is shown instead of the preferences. */
  account: boolean;
  connected: boolean;
  pinned: boolean;
  onTogglePin: () => void;
  onChangeAccount: () => void;
  onConnected: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  // A shortcut being recorded takes Escape before it reaches here.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      onBack();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onBack]);

  return (
    <div className="settings-page">
      <header className="settings-bar" data-tauri-drag-region>
        <button type="button" className="settings-back" onClick={onBack}>‹ {account && connected ? "Settings" : "Quick Add"}</button>
        <strong data-tauri-drag-region>{account ? "Account" : "Settings"}</strong>
        <PageButtons pinned={pinned} onTogglePin={account ? undefined : onTogglePin} onClose={onClose} />
      </header>
      <div className="settings-body">
        {account ? <ServerConnection onConnected={onConnected} /> : <DesktopPreferences onChangeAccount={onChangeAccount} />}
      </div>
    </div>
  );
}
