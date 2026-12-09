import { useEffect } from "react";
import { DesktopPreferences } from "./DesktopPreferences";
import { PageButtons } from "./PageBar";
import { ServerConnection } from "./ServerConnection";
import { GoCard, useGoChord } from "./ShortcutHelp";
import { isTyping, type Destination } from "./shortcuts";
import { WhatsNew } from "./WhatsNew";

export function SettingsPage({ account, connected, pinned, onTogglePin, onChangeAccount, onSignedOut, onConnected, onGo, onBack, onClose }: {
  /** Whether the account form is shown instead of the preferences. */
  account: boolean;
  connected: boolean;
  pinned: boolean;
  onTogglePin: () => void;
  onChangeAccount: () => void;
  onSignedOut: () => void;
  onConnected: () => void;
  onGo: (to: Destination) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const chord = useGoChord();
  const go = (to: Destination) => {
    chord.cancel();
    if (to !== "settings") onGo(to);
  };

  // A shortcut being recorded takes its keys before they reach here.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (chord.pending) chord.cancel();
        else onBack();
      } else if (!account && !isTyping(event.target)) chord.handle(event, go);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  return (
    <div className="settings-page">
      <header className="settings-bar" data-tauri-drag-region>
        <button type="button" className="settings-back" onClick={onBack}>‹ {account && connected ? "Settings" : "Quick Add"}</button>
        <strong data-tauri-drag-region>{account ? "Account" : "Settings"}</strong>
        <PageButtons pinned={pinned} onTogglePin={account ? undefined : onTogglePin} onClose={onClose} />
      </header>
      <div className="settings-body">
        {account ? <ServerConnection onConnected={onConnected} /> : <DesktopPreferences onChangeAccount={onChangeAccount} onSignedOut={onSignedOut} />}
      </div>
      {chord.pending && <GoCard onChoose={go} />}
      {!account && <WhatsNew />}
    </div>
  );
}
