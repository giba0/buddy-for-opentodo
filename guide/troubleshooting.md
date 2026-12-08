# Troubleshooting and questions

[User guide](README.md)

## It will not open

- **macOS** says Apple could not verify the app: it is not notarized, so this can appear again after an update. Use **System Settings → Privacy & Security → Open Anyway**, or remove the quarantine mark with `xattr`; [Installing](getting-started.md#why-macos-warns-and-how-to-open-the-app) explains both.
- **Windows** shows SmartScreen: **More info → Run anyway**.
- **Linux AppImage** does nothing: make it executable with `chmod +x`, and run it from a terminal to read the message.
- No window appears: the app lives in the menu bar or tray. Press the Quick Add shortcut.

## The shortcut does nothing

Another application probably owns it. Pick another in Settings. On Linux with **Wayland**, global shortcuts may not be available to applications at all: use the tray menu, or bind a system shortcut if your desktop allows it, and please [tell us](https://github.com/giba0/buddy-for-opentodo/issues/new/choose) which desktop you use.

## I cannot connect

| Symptom | Check |
| --- | --- |
| The server cannot be reached securely | The address starts with `https://` and the certificate is valid |
| The token is rejected (HTTP 401) | The token is complete and not revoked. A proxy or login page in front of your server can also cause this |
| Full access is required | Create a new token with full access |
| The account is encrypted | End-to-end encrypted accounts are not supported |
| The token cannot be saved | On Linux, make sure a keyring or secret service is running |

## macOS asks for my password again after an update

The builds are ad-hoc signed, so the Keychain sees each new version as a different application and asks once more before giving it the saved token. **Always Allow** lasts until the next version. A signing certificate would solve this; the project does not have one yet.

## Previews say there are too many requests

The server limits how often a line can be parsed. Wait a moment; the preview retries once by itself.

## The Planner is slow to load

The Planner reads your tasks, projects, labels, and calendar from your server, and a server far from you answers slowly. Buddy keeps its connection open and asks for compressed answers, so the first read after a pause of several minutes, or after sleep, is the slow one. Project and label names are kept in memory for up to five minutes; if one renamed elsewhere still shows its old name, press **Refresh**. To see where the time goes, start Buddy from a terminal with `BUDDY_TIMING=1` set. It prints, for each request, the kind of request, the HTTP version, the size, and the milliseconds; it prints no task text, query, or token. Include those lines, if you like, when you report a problem.

## The tray icon is missing

On GNOME you may need an extension for status icons. On Windows look behind the **^** arrow.

## Questions

**Does it work offline?** No. Capturing needs your server. The OpenTodo PWA has its own offline behaviour.

**Is it an official OpenTodo app?** No. It is an independent community project.

**Can I use it with several accounts?** One account at a time.

**Is there a calendar?** Yes: `g d`, `g w`, and `g m` open the day, week, and month in the [Planner](planner.md#calendar). Editing events stays in OpenTodo.

**Is there a mobile version?** Not in this project yet.

## Report a problem

Press **Report a problem** under **Settings → Help and feedback**, or choose **Report a Problem…** in the tray menu. Your browser opens a GitHub report with the app version and your system already filled in; nothing else is sent, and nothing is sent until you submit it. You can also [open an issue](https://github.com/giba0/buddy-for-opentodo/issues/new/choose) yourself, with your operating system and version, the app version, your desktop environment and X11 or Wayland on Linux, and the steps. **Remove tokens, server addresses, and personal task text** from logs and screenshots.
