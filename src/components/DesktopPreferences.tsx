import { ApiTokens } from "./ApiTokens";
import { invoke } from "@tauri-apps/api/core";
import { forgetAccountChoices } from "./signOut";
import { useEffect, useState } from "react";
import { Choice } from "./Choice";
import { showWhatsNew } from "./WhatsNew";
import { readNoteView, writeNoteView, type NoteView } from "./noteSettings";
import { DAY_HOURS, readDayHours, readFirstDay, writeDayHours, writeFirstDay, type FirstDay } from "./calendarSettings";
import { type UpdateStatus, useUpdateStatus } from "./useUpdateStatus";

type ShortcutTarget = "quick-add" | "new-note" | "daily-note" | "show-main";
type ShortcutMap = Record<ShortcutTarget, string>;
type LinkTarget = { prefersApp: boolean; appFound: boolean };
type AccountStatus = {
  serverOrigin: string;
  scope: string;
  encrypted: boolean;
};

const KEY_SYMBOLS: Record<string, string> = {
  Period: ".", Comma: ",", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'",
  BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Backquote: "`",
};

export function displayShortcut(shortcut: string): string {
  const order: Record<string, number> = { super: 0, ctrl: 1, control: 1, alt: 2, option: 2, shift: 3 };
  return shortcut
    .split("+")
    .sort((left, right) => (order[left.trim().toLowerCase()] ?? 9) - (order[right.trim().toLowerCase()] ?? 9))
    .map((part) => {
      const key = part.trim();
      if (key.toLowerCase() === "super") return "⌘";
      if (key.toLowerCase() === "ctrl" || key.toLowerCase() === "control") return "⌃";
      if (key.toLowerCase() === "shift") return "⇧";
      if (key.toLowerCase() === "alt" || key.toLowerCase() === "option") return "⌥";
      if (key.toLowerCase() === "space") return "Space";
      return KEY_SYMBOLS[key] ?? key.replace(/^Key/, "").replace(/^Digit/, "");
    })
    .join(" ");
}

function acceleratorFromEvent(event: KeyboardEvent): string | null {
  if (["Meta", "Control", "Alt", "Shift"].includes(event.key) || !event.code) return null;
  const modifiers: string[] = [];
  if (event.metaKey) modifiers.push("Super");
  if (event.ctrlKey) modifiers.push("Ctrl");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");
  if (!modifiers.some((modifier) => modifier !== "Shift")) return null;
  return [...modifiers, event.code].join("+");
}

const shortcutCommands: Record<ShortcutTarget, string> = {
  "quick-add": "set_capture_shortcut",
"new-note": "set_note_shortcut",
"daily-note": "set_daily_shortcut",
  "show-main": "set_show_main_shortcut",
};

export function DesktopPreferences({ onChangeAccount, onSignedOut }: { onChangeAccount: () => void; onSignedOut: () => void }) {
  const modifierHint = navigator.platform.includes("Mac") ? "Command, Control, or Option" : "Control or Alt";
  const [shortcuts, setShortcuts] = useState<ShortcutMap>({ "quick-add": "Loading…", "new-note": "Loading…", "daily-note": "Loading…", "show-main": "Loading…" });
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [recording, setRecording] = useState<ShortcutTarget | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** What the server's health answer said; null while it is being asked. */
  const [server, setServer] = useState<{ status: string | null; version: string | null; milliseconds: number } | "unreachable" | null>(null);
  const checkServer = () => {
    setServer(null);
    invoke<{ status: string | null; version: string | null; milliseconds: number }>("server_status")
      .then(setServer)
      .catch(() => setServer("unreachable"));
  };
  const connected = account !== null;
  useEffect(() => {
    if (connected) checkServer();
  }, [connected]);

  const signOut = () => {
    setSaving(true);
    void invoke("sign_out")
      .then(() => {
        forgetAccountChoices(localStorage);
        onSignedOut();
      })
      .catch((error) => setMessage(typeof error === "string" ? error : "Could not sign out."))
      .finally(() => setSaving(false));
  };
  // Null until the saved choice is known.
  const [showCompleted, setShowCompleted] = useState<boolean | null>(null);

  useEffect(() => {
    void Promise.all([
      invoke<string>("get_capture_shortcut"),
      invoke<string>("get_show_main_shortcut"),
      invoke<string>("get_note_shortcut"),
      invoke<string>("get_daily_shortcut"),
      invoke<AccountStatus | null>("get_account_status"),
    ])
      .then(([quickAdd, showMain, newNote, dailyNote, currentAccount]) => {
        setShortcuts({ "quick-add": quickAdd, "new-note": newNote, "daily-note": dailyNote, "show-main": showMain });
        setAccount(currentAccount);
      })
      .catch(() => setMessage("Could not load the saved desktop settings."));
  }, []);

  // Minutes between updates of the tray tasks; zero hides them.
  const [trayRefresh, setTrayRefresh] = useState<number | null>(null);

  const [timerInTray, setTimerInTray] = useState<boolean | null>(null);

  const [remindersOn, setRemindersOn] = useState<boolean | null>(null);

  useEffect(() => {
    void invoke<boolean>("get_reminders_enabled")
      .then(setRemindersOn)
      .catch(() => setMessage("Could not load the reminder setting."));
  }, []);

  function changeReminders(show: boolean) {
    void invoke<boolean>("set_reminders_enabled", { show })
      .then((saved) => {
        setRemindersOn(saved);
        setMessage("Reminder setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the reminder setting."));
  }

  useEffect(() => {
    void invoke<boolean>("get_timer_in_tray")
      .then(setTimerInTray)
      .catch(() => setMessage("Could not load the timer setting."));
  }, []);

  function changeTimerInTray(show: boolean) {
    void invoke<boolean>("set_timer_in_tray", { show })
      .then((saved) => {
        setTimerInTray(saved);
        setMessage("Timer setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the timer setting."));
  }

  useEffect(() => {
    void invoke<number>("get_tray_refresh")
      .then(setTrayRefresh)
      .catch(() => setMessage("Could not load the tray setting."));
  }, []);

  function changeTrayRefresh(minutes: number) {
    void invoke<number>("set_tray_refresh", { minutes })
      .then((saved) => {
        setTrayRefresh(saved);
        setMessage("Tray setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the tray setting."));
  }

  useEffect(() => {
    void invoke<boolean>("get_search_completed")
      .then(setShowCompleted)
      .catch(() => setMessage("Could not load the search setting."));
  }, []);

  function changeShowCompleted(show: boolean) {
    void invoke<boolean>("set_search_completed", { show })
      .then((saved) => {
        setShowCompleted(saved);
        setMessage("Search setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the search setting."));
  }

  const [linkTarget, setLinkTarget] = useState<LinkTarget | null>(null);

  useEffect(() => {
    void invoke<LinkTarget>("get_link_target")
      .then(setLinkTarget)
      .catch(() => setMessage("Could not load the link setting."));
  }, []);

  function changeLinkTarget(prefersApp: boolean) {
    void invoke<LinkTarget>("set_link_target", { prefersApp })
      .then((saved) => {
        setLinkTarget(saved);
        setMessage("Link setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the link setting."));
  }

  const [plannerWindow, setPlannerWindow] = useState<boolean | null>(null);

  useEffect(() => {
    void invoke<boolean>("get_planner_window")
      .then(setPlannerWindow)
      .catch(() => setMessage("Could not load the Planner setting."));
  }, []);

  function changePlannerWindow(enabled: boolean) {
    void invoke<boolean>("set_planner_window", { enabled })
      .then((saved) => {
        setPlannerWindow(saved);
        setMessage("Planner setting saved.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not save the Planner setting."));
  }

  const [firstDay, setFirstDay] = useState(readFirstDay);
  const [noteView, setNoteView] = useState(readNoteView);
  const changeNoteView = (view: NoteView) => {
    writeNoteView(view);
    setNoteView(view);
  };
  const [dayHours, setDayHours] = useState(readDayHours);

  function changeFirstDay(day: FirstDay) {
    writeFirstDay(day);
    setFirstDay(day);
    setMessage("Calendar setting saved.");
  }

  function changeDayHours(hours: number) {
    writeDayHours(hours);
    setDayHours(hours);
    setMessage("Calendar setting saved.");
  }

  const [update, setUpdate] = useUpdateStatus();
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);

  function installUpdate() {
    setInstalling(true);
    setMessage("Downloading and installing. Buddy restarts when it is done…");
    // On success the app restarts, so there is no answer to wait for.
    void invoke("install_update").catch((error: unknown) => {
      setInstalling(false);
      setMessage(typeof error === "string" ? error : "The update could not be installed. Use the download page.");
    });
  }

  function openHelp(topic: "problem" | "idea" | "guide" | "support") {
    void invoke("open_help", { topic }).catch(() => setMessage("Could not open the browser."));
  }

  function askForUpdate(command: "set_update_check" | "check_for_update", args?: { enabled: boolean }) {
    setChecking(true);
    setMessage("Checking for a new version…");
    void invoke<UpdateStatus>(command, args)
      .then((status) => {
        setUpdate(status);
        if (!status.enabled) setMessage("Version checks are off.");
        else setMessage(status.available ? `Buddy ${status.available} is available.` : "No newer version found.");
      })
      .catch((error: unknown) => setMessage(typeof error === "string" ? error : "Could not check for a new version."))
      .finally(() => setChecking(false));
  }

  useEffect(() => {
    if (!recording || saving) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(null);
        setMessage("Shortcut change cancelled.");
        return;
      }
      const accelerator = acceleratorFromEvent(event);
      if (!accelerator) {
        setMessage(`Use at least one of ${modifierHint} with a key.`);
        return;
      }
      setSaving(true);
      setMessage("Checking shortcut availability…");
      void invoke<string>(shortcutCommands[recording], { shortcut: accelerator })
        .then((saved) => {
          setShortcuts((current) => ({ ...current, [recording]: saved }));
          setRecording(null);
          setMessage("Global shortcut updated.");
        })
        .catch((error: unknown) => {
          setMessage(typeof error === "string" ? error : "Could not register this shortcut.");
        })
        .finally(() => setSaving(false));
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [recording, saving, modifierHint]);

  const renderShortcut = (target: ShortcutTarget, title: string, description: string) => (
    <section className="shortcut-setting" aria-labelledby={`${target}-shortcut-title`}>
      <div>
        <h2 id={`${target}-shortcut-title`}>{title}</h2>
        <p>{description}</p>
      </div>
      <div className="shortcut-control">
        <kbd>{recording === target ? "Press a shortcut…" : displayShortcut(shortcuts[target])}</kbd>
        <button
          type="button"
          onClick={() => {
            setRecording(target);
            setMessage("Press your new shortcut. Press Escape to cancel.");
          }}
          disabled={saving || shortcuts[target] === "Loading…"}
          aria-pressed={recording === target}
        >
          {saving && recording === target ? "Saving…" : recording === target ? "Listening…" : "Change shortcut"}
        </button>
      </div>
    </section>
  );

  return (
    <main className="preferences-shell">
      <section className="preferences-card" aria-labelledby="preferences-title">
        <header className="preferences-header">
          <div>
            <p className="preferences-eyebrow">BUDDY FOR OPENTODO</p>
            <h1 id="preferences-title">Settings</h1>
          </div>
        </header>

        <section className="account-setting" aria-labelledby="account-title">
          <div>
            <h2 id="account-title">OpenTodo account</h2>
            <p>{account ? account.serverOrigin : "No account is connected."}</p>
            {account && <span className="account-scope">API access: {account.scope}</span>}
            {account && (
              <p className="account-server" role="status">
                {server === null ? "Checking the server…"
                  : server === "unreachable" ? "The server did not answer."
                    : `Server ${server.status === "ok" || server.status === null ? "answers" : `says: ${server.status}`}${server.version ? ` · OpenTodo ${server.version.replace(/^v/, "")}` : ""} · ${server.milliseconds} ms`}
                {" "}
                <button type="button" className="account-check" onClick={checkServer}>Check again</button>
              </p>
            )}
            {leaving && <p role="alert">Remove this account and its token from this computer? The token stays valid until you revoke it in OpenTodo.</p>}
          </div>
          {leaving ? (
            <div className="settings-actions">
              <button type="button" className="settings-danger" disabled={saving} onClick={signOut}>Sign out</button>
              <button type="button" disabled={saving} onClick={() => setLeaving(false)}>Cancel</button>
            </div>
          ) : (
            <div className="settings-actions">
              <button type="button" onClick={() => void invoke("open_configured_pwa")}>Open OpenTodo</button>
              <button type="button" onClick={onChangeAccount}>{account ? "Change account" : "Connect account"}</button>
              {account && <button type="button" onClick={() => setLeaving(true)}>Sign out…</button>}
            </div>
          )}
        </section>

        {account && <ApiTokens />}

        {renderShortcut("quick-add", "New task shortcut", "Open the floating task capture palette from any app. The OpenTodo server parses the task as you type.")}
        {renderShortcut("new-note", "New note shortcut", "Open a new note from any app. The first line is the title; paste or drop files to attach them.")}
        {renderShortcut("daily-note", "Daily note shortcut", "Add a line to today's note from any app. Each press adds an entry with its time to a note named Daily · date, so the day ends in one place.")}
        {renderShortcut("show-main", "Open OpenTodo shortcut", "Open your OpenTodo from any app.")}

        <section className="shortcut-setting" aria-labelledby="link-setting-title">
          <div>
            <h2 id="link-setting-title">Open OpenTodo in</h2>
            <p>{linkTarget === null ? "Looking for an installed app…" : linkTarget.appFound ? "An installed app for your server was found." : "No installed app for your server was found, so the browser is used."}</p>
          </div>
          <Choice
            labelledBy="link-setting-title"
            value={linkTarget?.prefersApp === false ? "browser" : "app"}
            options={[["app", "Installed app, if any"], ["browser", "Default browser"]]}
            disabled={linkTarget === null}
            onChange={(value) => changeLinkTarget(value === "app")}
          />
        </section>

        <section className="shortcut-setting" aria-labelledby="planner-setting-title">
          <div>
            <h2 id="planner-setting-title">Open the Planner as</h2>
            <p>{plannerWindow ? "A window you can minimise, maximise, and leave open beside other programs." : "A floating panel that closes when you move on."}</p>
          </div>
          <Choice
            labelledBy="planner-setting-title"
            value={plannerWindow ? "window" : "panel"}
            options={[["panel", "Floating panel"], ["window", "Window"]]}
            disabled={plannerWindow === null}
            onChange={(value) => changePlannerWindow(value === "window")}
          />
        </section>

        <section className="shortcut-setting" aria-labelledby="note-view-setting-title">
          <div>
            <h2 id="note-view-setting-title">Notes open in</h2>
            <p>How a note is shown when you open it on this computer.</p>
          </div>
          <Choice labelledBy="note-view-setting-title" value={noteView} options={[["last", "As last used"], ["edit", "Edit"], ["split", "Split"], ["preview", "Preview"]]} onChange={changeNoteView} />
        </section>

        <section className="shortcut-setting" aria-labelledby="week-setting-title">
          <div>
            <h2 id="week-setting-title">Week starts on</h2>
            <p>The first day of the Week calendar on this computer.</p>
          </div>
          <Choice labelledBy="week-setting-title" value={firstDay} options={[[1, "Monday"], [0, "Sunday"]]} onChange={changeFirstDay} />
        </section>

        <section className="shortcut-setting" aria-labelledby="day-setting-title">
          <div>
            <h2 id="day-setting-title">Length of a day</h2>
            <p>The calendar shows planned time against it.</p>
          </div>
          <Choice labelledBy="day-setting-title" value={dayHours} options={DAY_HOURS.map((hours) => [hours, `${hours} hours`] as const)} onChange={changeDayHours} />
        </section>

        <section className="shortcut-setting" aria-labelledby="tray-setting-title">
          <div>
            <h2 id="tray-setting-title">Tasks in the tray menu</h2>
            <p>Shows overdue and today's tasks. Choose how often they are updated.</p>
          </div>
          <Choice
            labelledBy="tray-setting-title"
            value={trayRefresh ?? 5}
            options={[[0, "Do not show"], [1, "Update every minute"], [5, "Update every 5 minutes"], [15, "Update every 15 minutes"], [30, "Update every 30 minutes"]]}
            disabled={trayRefresh === null}
            onChange={changeTrayRefresh}
          />
        </section>

        <section className="shortcut-setting" aria-labelledby="reminder-setting-title">
          <div>
            <h2 id="reminder-setting-title">Reminders</h2>
            <p>Shows a card when a reminder comes due while Buddy is running. If OpenTodo in your browser also notifies you, you will hear of it twice.</p>
          </div>
          <label className="settings-check">
            <input
              type="checkbox"
              checked={remindersOn ?? true}
              disabled={remindersOn === null}
              onChange={(event) => changeReminders(event.currentTarget.checked)}
            />
            Show reminders on this computer
          </label>
        </section>

        <section className="shortcut-setting" aria-labelledby="timer-setting-title">
          <div>
            <h2 id="timer-setting-title">Running timer</h2>
            <p>Shows the timed task beside the tray icon. Windows shows it in the icon's tooltip.</p>
          </div>
          <label className="settings-check">
            <input
              type="checkbox"
              checked={timerInTray ?? true}
              disabled={timerInTray === null}
              onChange={(event) => changeTimerInTray(event.currentTarget.checked)}
            />
            Show beside the icon
          </label>
        </section>

        <section className="shortcut-setting" aria-labelledby="search-setting-title">
          <div>
            <h2 id="search-setting-title">Search</h2>
            <p>Task search shows open tasks. Completed ones can be included.</p>
          </div>
          <label className="settings-check">
            <input
              type="checkbox"
              checked={showCompleted ?? false}
              disabled={showCompleted === null}
              onChange={(event) => changeShowCompleted(event.currentTarget.checked)}
            />
            Show completed tasks
          </label>
        </section>

        <section className="shortcut-setting" aria-labelledby="update-setting-title">
          <div>
            <h2 id="update-setting-title">New versions</h2>
            <p>You have Buddy {update?.current ?? "…"}. Once a day Buddy asks GitHub whether a newer release exists, without sending your token, server, or tasks.</p>
          </div>
          <div className="update-control">
            <label className="settings-check">
              <input
                type="checkbox"
                checked={update?.enabled ?? true}
                disabled={!update || checking}
                onChange={(event) => askForUpdate("set_update_check", { enabled: event.currentTarget.checked })}
              />
              Check for new versions
            </label>
            <div className="settings-actions">
              {update?.available ? (
                <>
                  {update.canInstall && (
                    <button type="button" disabled={installing} onClick={installUpdate}>{installing ? "Installing…" : `Install ${update.available} and restart`}</button>
                  )}
                  <button type="button" disabled={installing} onClick={() => void invoke("open_update_page").catch(() => setMessage("Could not open the download page."))}>{update.canInstall ? "Download page" : `Download ${update.available}`}</button>
                </>
              ) : (
                <button type="button" disabled={!update?.enabled || checking} onClick={() => askForUpdate("check_for_update")}>Check now</button>
              )}
            </div>
          </div>
        </section>

        <section className="shortcut-setting" aria-labelledby="help-setting-title">
          <div>
            <h2 id="help-setting-title">Help and feedback</h2>
            <p>Opens GitHub in your browser. A report starts with the Buddy version and your system filled in; you see everything before sending it.</p>
          </div>
          <div className="settings-actions help-actions">
            <button type="button" onClick={() => openHelp("problem")}>Report a problem</button>
            <button type="button" onClick={() => openHelp("idea")}>Suggest a feature</button>
            <button type="button" onClick={() => openHelp("guide")}>User guide</button>
            <button type="button" onClick={showWhatsNew}>What's new</button>
          </div>
        </section>

        <section className="shortcut-setting" aria-labelledby="support-setting-title">
          <div>
            <h2 id="support-setting-title">Support Buddy</h2>
            <p>Buddy is free and open source. If it helps your day, you can buy me a coffee. This supports Buddy's author, not OpenTodo.</p>
          </div>
          <div className="settings-actions">
            <button type="button" onClick={() => openHelp("support")}>Buy me a coffee</button>
          </div>
        </section>

        <p className="preferences-status" role="status" aria-live="polite">{message}</p>
        <footer className="preferences-footer">Shortcuts must include {modifierHint}. Conflicting system shortcuts cannot be registered. Buddy needs an internet connection to preview and add tasks.</footer>
      </section>
    </main>
  );
}
